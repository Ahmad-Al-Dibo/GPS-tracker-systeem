// POST /api/ingest — GPS-ontvangst, twee credentials:
//  1. X-Tracker-Key (mobiele app, Phase 2): identiteit = trackerKey-hash →
//     automatisch gevonden/geresette tracker (geen naam nodig).
//  2. X-API-Key (browser-delen/legacy): identiteit = `name`-upsert (behouden
//     voor backward compatibility).
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createHash } from "node:crypto";
import type { IngestSource } from "@prisma/client";
import { prisma } from "@/lib/db";
import {
  ingestLocationSchema,
  ingestBatchSchema,
} from "@/lib/validation";
import { validateApiKey } from "@/lib/api-keys";
import { publishIngestSideEffects } from "@/lib/ingest-effects";
import { createRateLimiter } from "@/lib/rate-limit";
import {
  hashTrackerKey,
  trackerMetadataSchema,
  deviceMetadataUpdate,
} from "@/lib/tracker-identity";

// Rate-limit per credentieel (trackerKey of API-key): max zendingen per uur.
// Ruim bemeten voor echte apparaten (zelfs 1 record/10 s = 360/uur), maar
// niet onbeperkt (CODE-REVIEW #4).
const ingestLimiter = createRateLimiter(60 * 60_000);
const MAX_INGEST_PER_HOUR = 1200;

/** Payload van de mobiele app (X-Tracker-Key-pad). */
const trackerIngestSchema = z.object({
  // Cross-check: als meegestuurd moet het overeenkomen met de externalId
  // waar de trackerKey bij hoort (identiteit = key, niet dit veld).
  installId: z.string().uuid().optional(),
  latitude: z.number().finite().min(-90).max(90),
  longitude: z.number().finite().min(-180).max(180),
  timestamp: z.union([z.string(), z.number()]).optional(),
  speedMps: z.number().finite().min(0).max(200).nullable().optional(),
  altitude: z.number().finite().min(-1000).max(30000).nullable().optional(),
  heading: z.number().finite().min(0).max(360).nullable().optional(),
  accuracyMeters: z.number().finite().min(0).max(100_000).nullable().optional(),
  batteryLevel: z.number().int().min(0).max(100).nullable().optional(),
  // Alleen meegestuurd als de app iets gewijzigd heeft (zie app-contract).
  metadata: trackerMetadataSchema.optional(),
});

/**
 * Bulk-ingest (feature 4.8): verwerkt de offline-queue van de app in één
 * zending. Garanties:
 *  - chronologische volgorde (gesorteerd op sampledAt) zodat de km-stand
 *    en afstandsregistratie oplopen in de juiste richting;
 *  - idempotentie per punt via content-hash (sourceId|lat|lon|sampledAt) —
 *    een verloren ACK en opnieuw sturen geeft geen dubbele rijen;
 *  - sampledAt-garantie: ouder punten overschrijden de actuele positie en
 *    km-stand niet (conditional update, B-03);
 *  - side-effects (regels/SSE/geofence) alleen voor het meest recente punt —
 *    een flush van historische data mag geen meldingen-storm veroorzaken;
 *  - rate-limit: bulk telt mee (gewogen geregistreerd).
 */
async function trackerBulkIngest(
  body: unknown,
  source: IngestSource,
  limiterKey: string
) {
  const parsed = ingestBatchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { accepted: false, error: "Ongeldige bulk-payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }
  const installId = (body as { installId?: string }).installId;
  if (installId && source.externalId && installId !== source.externalId) {
    return NextResponse.json(
      { accepted: false, error: "installId hoort niet bij deze trackerKey" },
      { status: 403 }
    );
  }

  const receivedAt = new Date();

  // Chronologisch + sampledAt-guard (geen toekomstige tijdstempels).
  const points = parsed.data.points
    .map((p) => {
      let sampledAt = receivedAt;
      if (p.timestamp != null) {
        const n = typeof p.timestamp === "number" ? p.timestamp : Date.parse(p.timestamp);
        if (!Number.isNaN(n) && n <= receivedAt.getTime() + 5 * 60_000) {
          sampledAt = new Date(n);
        }
      }
      const hash = createHash("sha256")
        .update(`${source.id}|${p.latitude}|${p.longitude}|${sampledAt.getTime()}`)
        .digest("hex");
      return { ...p, sampledAt, hash };
    })
    .sort((a, b) => a.sampledAt.getTime() - b.sampledAt.getTime());

  // Idempotentie per punt: content-hash al opgeslagen?
  const existing = await prisma.ingestPoint.findMany({
    where: { sourceId: source.id, recordHash: { in: points.map((p) => p.hash) } },
    select: { recordHash: true },
  });
  const seen = new Set(existing.map((e) => e.recordHash));
  const toCreate = points.filter((p) => !seen.has(p.hash));
  const duplicates = points.length - toCreate.length;

  if (toCreate.length > 0) {
    await prisma.ingestPoint.createMany({
      data: toCreate.map((p) => ({
        sourceId: source.id,
        latitude: p.latitude,
        longitude: p.longitude,
        speedMps: p.speedMps ?? null,
        accuracyMeters: p.accuracyMeters ?? null,
        altitude: p.altitude ?? null,
        heading: p.heading != null ? Math.round(p.heading) : null,
        sampledAt: p.sampledAt,
        receivedAt,
        recordHash: p.hash,
      })),
      skipDuplicates: true,
    });
  }

  // Afstand: pad vanaf de laatste afstandsregistratie langs de NIEUWE punten
  // (alleen punten ná lastCalcAt tellen mee — ouder materiaal mag de stand
  // niet beïnvloeden, B-03).
  const latest = points[points.length - 1];
  const forCalc = toCreate.filter(
    (p) => source.lastCalcAt == null || p.sampledAt.getTime() > source.lastCalcAt.getTime()
  );
  let totalM = 0;
  let prevLat = source.lastCalcLat;
  let prevLon = source.lastCalcLon;
  let prevAt = source.lastCalcAt;
  const { calculateDistanceDelta } = await import("@/lib/distance");
  for (const p of forCalc) {
    const delta = calculateDistanceDelta(
      prevLat,
      prevLon,
      prevAt,
      p.latitude,
      p.longitude,
      p.sampledAt
    );
    totalM += delta.distanceM;
    prevLat = p.latitude;
    prevLon = p.longitude;
    prevAt = p.sampledAt;
  }

  // Source-state: het meest recente punt wint (conditional update, B25/B03).
  const positionData = {
    latitude: latest.latitude,
    longitude: latest.longitude,
    speedMps: latest.speedMps ?? source.speedMps,
    accuracyMeters: latest.accuracyMeters ?? source.accuracyMeters,
    sampledAt: latest.sampledAt,
    receivedAt,
    ...(latest.altitude != null ? { lastAltitude: latest.altitude } : {}),
    ...(latest.heading != null ? { lastHeading: Math.round(latest.heading) } : {}),
    ...(latest.batteryLevel != null ? { lastBatteryLevel: latest.batteryLevel } : {}),
  };
  const applied = await prisma.ingestSource.updateMany({
    where: {
      id: source.id,
      OR: [{ lastCalcAt: null }, { lastCalcAt: { lt: latest.sampledAt } }],
    },
    data: {
      ...positionData,
      lastCalcLat: latest.latitude,
      lastCalcLon: latest.longitude,
      lastCalcAt: latest.sampledAt,
      totalDistanceKm: { increment: totalM / 1000 },
      currentKm: { increment: totalM / 1000 },
    },
  });
  // applied.count === 0 → de flush is volledig ouder dan de laatste stand:
  // de actuele positie en km-stand NIET overschrijven (sampledAt-garantie,
  // B-03). De punten zijn wel als GPS-geschiedenis bewaard.

  // Side-effects alleen voor het meest recente punt én alleen als de flush
  // actueel was (applied.count > 0) — een volledig verouderde flush mag geen
  // regels/meldingen/SSE over historische posities triggeren.
  if (applied.count > 0) {
    await publishIngestSideEffects({
      prev: source,
      next: {
        latitude: latest.latitude,
        longitude: latest.longitude,
        speedMps: latest.speedMps ?? null,
        sampledAt: latest.sampledAt,
        receivedAt,
        heading: latest.heading ?? null,
      },
    });
  }

  // Rate-limit meerekenen: bulk telt als points.length zendingen.
  for (let i = 1; i < points.length; i++) ingestLimiter.record(limiterKey);

  return NextResponse.json({
    accepted: points.length,
    stored: toCreate.length,
    duplicates,
    trackerId: source.id,
  });
}

async function trackerIngest(req: NextRequest, trackerKey: string, limiterKey: string) {
  const source = await prisma.ingestSource.findUnique({
    where: { deviceSecretHash: hashTrackerKey(trackerKey) },
  });
  // Zelfde melding voor onbekend/verwijderd: geen oracle over bestaande keys.
  if (!source || source.deletedAt) {
    return NextResponse.json(
      { accepted: false, error: "Ongeldige trackerKey" },
      { status: 401 }
    );
  }
  if (source.verificationStatus === "revoked") {
    return NextResponse.json(
      { accepted: false, error: "Tracker is ingetrokken door een beheerder" },
      { status: 403 }
    );
  }

  const body = await req.json().catch(() => null);

  // ── Bulk-pad (feature 4.8): offline-queue van de mobiele app ──
  if (body && typeof body === "object" && Array.isArray((body as { points?: unknown }).points)) {
    return trackerBulkIngest(body, source, limiterKey);
  }

  const parsed = trackerIngestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { accepted: false, error: "Ongeldige payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }
  const d = parsed.data;

  if (d.installId && source.externalId && d.installId !== source.externalId) {
    return NextResponse.json(
      { accepted: false, error: "installId hoort niet bij deze trackerKey" },
      { status: 403 }
    );
  }

  const receivedAt = new Date();
  let sampledAt = receivedAt;
  if (d.timestamp != null) {
    const n = typeof d.timestamp === "number" ? d.timestamp : Date.parse(d.timestamp);
    // Geen toekomstige tijdstempels (zelfde regel als het legacy-pad).
    if (!Number.isNaN(n) && n <= receivedAt.getTime() + 5 * 60_000) {
      sampledAt = new Date(n);
    }
  }

  try {
    await prisma.ingestPoint.create({
      data: {
        sourceId: source.id,
        latitude: d.latitude,
        longitude: d.longitude,
        speedMps: d.speedMps ?? null,
        accuracyMeters: d.accuracyMeters ?? null,
        altitude: d.altitude ?? null,
        heading: d.heading != null ? Math.round(d.heading) : null,
        sampledAt,
        receivedAt,
      },
    });

    // Tracker-profiel bijwerken; apparaat-metadata alleen bij gewijzigde
    // input (app stuurt dit niet bij elke zending) — naamregel beschermt
    // admin-hernoemingen.
    const metadataUpdate =
      d.metadata !== undefined
        ? deviceMetadataUpdate(source.deviceMetadata, d.metadata)
        : null;

    const { calculateDistanceDelta } = await import("@/lib/distance");
    const delta = calculateDistanceDelta(
      source.lastCalcLat,
      source.lastCalcLon,
      source.lastCalcAt,
      d.latitude,
      d.longitude,
      sampledAt
    );

    // B25-fix: conditional update — alleen afstand/lastCalc bijwerken als dit
    // frame NIEUWER is dan de laatste afstandsregistratie; een gelijktijdige
    // batch is dan al verwerkt en zou kilometers dubbel tellen.
    const positionData = {
      latitude: d.latitude,
      longitude: d.longitude,
      speedMps: d.speedMps ?? source.speedMps,
      accuracyMeters: d.accuracyMeters ?? source.accuracyMeters,
      sampledAt,
      receivedAt,
      ...(d.altitude != null ? { lastAltitude: d.altitude } : {}),
      ...(d.heading != null ? { lastHeading: d.heading } : {}),
      ...(d.batteryLevel != null ? { lastBatteryLevel: d.batteryLevel } : {}),
      ...(metadataUpdate
        ? {
            deviceMetadata: metadataUpdate.deviceMetadata,
            ...(metadataUpdate.displayName ? { displayName: metadataUpdate.displayName } : {}),
          }
        : {}),
    };
    const applied = await prisma.ingestSource.updateMany({
      where: {
        id: source.id,
        OR: [{ lastCalcAt: null }, { lastCalcAt: { lt: sampledAt } }],
      },
      data: {
        ...positionData,
        lastCalcLat: d.latitude,
        lastCalcLon: d.longitude,
        lastCalcAt: sampledAt,
        // Atomair increment (race-fix, CODE-REVIEW #8).
        totalDistanceKm: { increment: delta.distanceM / 1000 },
        currentKm: { increment: delta.distanceM / 1000 },
      },
    });
    if (applied.count === 0) {
      // Out-of-order/concurrent frame: positie en metadata wél bijwerken,
      // afstand overslaan.
      await prisma.ingestSource.update({ where: { id: source.id }, data: positionData });
    }

    // Gedeelde side-effects (D7): regels + SSE + geofence in één implementatie.
    await publishIngestSideEffects({
      prev: source,
      next: {
        latitude: d.latitude,
        longitude: d.longitude,
        speedMps: d.speedMps ?? null,
        sampledAt,
        receivedAt,
        heading: d.heading,
      },
    });

    return NextResponse.json({
      accepted: true,
      trackerId: source.id,
      metadataApplied: metadataUpdate !== null,
    });
  } catch (err) {
    console.error("Tracker ingest failed:", err);
    return NextResponse.json(
      { accepted: false, error: "Opslag mislukt" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  // ── Pad 1: mobiele app met eigen trackerKey (Phase 2) ──
  const trackerKey = req.headers.get("x-tracker-key");

  // Uniforme rate-limit per credentieel (beide paden): een geldige key kon
  // eerder onbeperkt records produceren (CODE-REVIEW #4).
  const rawCredential = trackerKey ?? req.headers.get("x-api-key") ??
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  let limiterKey = "";
  if (rawCredential) {
    const credHash = createHash("sha256").update(rawCredential).digest("hex").slice(0, 16);
    limiterKey = `ingest:${credHash}`;
    if (ingestLimiter.isLimited(limiterKey, MAX_INGEST_PER_HOUR)) {
      return NextResponse.json(
        { accepted: false, error: "Te veel zendingen; probeer later opnieuw" },
        { status: 429 }
      );
    }
    ingestLimiter.record(limiterKey);
  }

  if (trackerKey) {
    return trackerIngest(req, trackerKey, limiterKey);
  }

  // ── Pad 2: legacy X-API-Key + name-upsert (browser-delen e.d.) ──
  // Auth via X-API-Key header
  const apiKey =
    req.headers.get("x-api-key") ??
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");

  if (!apiKey) {
    return NextResponse.json(
      { accepted: false, error: "X-API-key ontbreekt" },
      { status: 401 }
    );
  }

  const keyRecord = await validateApiKey(apiKey);
  if (!keyRecord) {
    return NextResponse.json(
      { accepted: false, error: "Ongeldige of ingetrokken API-key" },
      { status: 401 }
    );
  }

  const userId = keyRecord.userId;

  const body = await req.json().catch(() => null);
  const parsed = ingestLocationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { accepted: false, error: "Ongeldige payload" },
      { status: 400 }
    );
  }

  const d = parsed.data;
  const receivedAt = new Date();

  let sampledAt: Date | null = null;
  if (d.sampledAt != null) {
    const n = typeof d.sampledAt === "number" ? d.sampledAt : Date.parse(d.sampledAt);
    if (!Number.isNaN(n) && n <= receivedAt.getTime() + 5 * 60_000) {
      sampledAt = new Date(n);
    }
  }
  if (!sampledAt) sampledAt = receivedAt;

  const eventId =
    d.event_id != null
      ? String(d.event_id)
      : d.event_id_alt != null
        ? d.event_id_alt
        : null;

  // Alles wat de DB raakt in één try: een DB-fout tijdens de idempotentie-
  // check of upsert moet dezelfde nette 500 geven (en geen onbehandelde
  // throw met stacktrace in de logs).
  try {
    // Idempotentie: zelfde event_id → geen nieuw punt (herverzending app).
    // B15-fix: GLOBAAL dedupen — de DB-constraint op eventId is globaal
    // (@unique), niet eigenaar-scoped; de oude eigenaar-scoped check miste
    // conflicten en de upsert liep dan op een P2002 → 500.
    if (eventId) {
      const existingEvent = await prisma.ingestSource.findFirst({
        where: { eventId },
      });
      if (existingEvent) {
        const eventOwned =
          existingEvent.ownerUserId === userId ||
          (existingEvent.ownerUserId == null && keyRecord.user.role === "admin");
        if (!eventOwned) {
          return NextResponse.json(
            { accepted: false, error: "event_id is al in gebruik door een andere bron" },
            { status: 409 }
          );
        }
        return NextResponse.json({
          accepted: true,
          duplicate: true,
          name: existingEvent.name,
        });
      }
    }

    // Multi-tenancy: een bron (naam) hoort bij één eigenaar. Een andere
    // key-eigenaar mag een bestaande bron NIET overnemen (takeover-fix).
    // Ook een ownerloze bron (ownerUserId = null, bv. na gebruikersverwijdering)
    // is NIET vrij te schrijven — alleen een admin-key mag die beheren,
    // consistent met api-helpers/ingest-sources (null-owner-fix).
    const existing = await prisma.ingestSource.findUnique({ where: { name: d.name } });
    if (existing) {
      const ownsSource = existing.ownerUserId === userId;
      const adminMayManageOrphan =
        keyRecord.user.role === "admin" && existing.ownerUserId == null;
      if (!ownsSource && !adminMayManageOrphan) {
        return NextResponse.json(
          { accepted: false, error: "Deze bronnaam is al in gebruik door een andere eigenaar" },
          { status: 403 }
        );
      }
    }

    const sourceData = {
      latitude: d.latitude,
      longitude: d.longitude,
      accuracyMeters: d.accuracyMeters ?? null,
      speedMps: d.speedMps ?? null,
      sampledAt,
      receivedAt,
      eventId,
    };

    // B14-fix: check-then-create racet — de upsert kon (INSERT ... ON CONFLICT)
    // de rij van een ANDERE eigenaar bijwerken (takeover) of met P2002 → 500
    // eindigen. Nu: expliciete create met P2002-afvangen + eigenaarscheck.
    let source;
    if (existing) {
      source = await prisma.ingestSource.update({
        where: { name: d.name },
        data: { ...sourceData, lastError: null },
      });
    } else {
      try {
        source = await prisma.ingestSource.create({
          data: { name: d.name, ownerUserId: userId, ...sourceData },
        });
      } catch (err) {
        if ((err as { code?: string })?.code !== "P2002") throw err;
        const winner = await prisma.ingestSource.findUnique({ where: { name: d.name } });
        if (!winner) {
          // Naam bestaat nog steeds niet → het conflict zat op eventId.
          return NextResponse.json(
            { accepted: false, error: "event_id is al in gebruik door een andere bron" },
            { status: 409 }
          );
        }
        const winnerOwned =
          winner.ownerUserId === userId ||
          (winner.ownerUserId == null && keyRecord.user.role === "admin");
        if (!winnerOwned) {
          return NextResponse.json(
            { accepted: false, error: "Deze bronnaam is al in gebruik door een andere eigenaar" },
            { status: 403 }
          );
        }
        source = await prisma.ingestSource.update({
          where: { name: d.name },
          data: { ...sourceData, lastError: null },
        });
      }
    }

    await prisma.ingestPoint.create({
      data: {
        sourceId: source.id,
        latitude: d.latitude,
        longitude: d.longitude,
        speedMps: d.speedMps ?? null,
        accuracyMeters: d.accuracyMeters ?? null,
        sampledAt,
        receivedAt,
      },
    });

    // Afstand berekenen en km-stand bijwerken (US-16)
    try {
      const { calculateDistanceDelta } = await import("@/lib/distance");
      const delta = calculateDistanceDelta(
        source.lastCalcLat,
        source.lastCalcLon,
        source.lastCalcAt,
        d.latitude,
        d.longitude,
        sampledAt
      );

      // B25-fix: conditional update — alleen bijwerken als dit frame nieuwer is
      // dan de laatste afstandsregistratie (gelijktijdige batches tellen niet
      // dubbel; bij een ouder frame wordt de afstand overgeslagen).
      await prisma.ingestSource.updateMany({
        where: {
          id: source.id,
          OR: [{ lastCalcAt: null }, { lastCalcAt: { lt: sampledAt } }],
        },
        data: {
          lastCalcLat: d.latitude,
          lastCalcLon: d.longitude,
          lastCalcAt: sampledAt,
          // Atomair increment (race-fix, CODE-REVIEW #8).
          totalDistanceKm: { increment: delta.distanceM / 1000 },
          currentKm: { increment: delta.distanceM / 1000 },
        },
      });
    } catch {
      // Afstandberekening mag ingest niet blokkeren
    }

    // Gedeelde side-effects (D7): regels + SSE + geofence in één implementatie.
    // `existing` is de rij vóór de upsert (prev-positie voor geofence-overgangen);
    // bij create is er geen vorige positie → prev valt terug op `source` (dan
    // is prev == next en meldt geofence-notify niets, zoals voorheen).
    await publishIngestSideEffects({
      prev: existing ?? source,
      next: {
        latitude: d.latitude,
        longitude: d.longitude,
        speedMps: d.speedMps ?? null,
        sampledAt,
        receivedAt,
        heading: d.heading,
      },
    });

    return NextResponse.json({
      accepted: true,
      sourceId: source.id,
      name: source.name,
    });
  } catch {
    return NextResponse.json(
      { accepted: false, error: "Opslag mislukt" },
      { status: 500 }
    );
  }
}
