// POST /api/ingest — GPS-ontvangst, twee credentials:
//  1. X-Tracker-Key (mobiele app, Phase 2): identiteit = trackerKey-hash →
//     automatisch gevonden/geresette tracker (geen naam nodig).
//  2. X-API-Key (browser-delen/legacy): identiteit = `name`-upsert (behouden
//     voor backward compatibility).
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import { ingestLocationSchema } from "@/lib/validation";
import { validateApiKey } from "@/lib/api-keys";
import { processIngest } from "@/lib/rules/events";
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

async function trackerIngest(req: NextRequest, trackerKey: string) {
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

    // Regel-evaluatie (fire-and-forget) — zelfde pad als legacy/hardware.
    if (!source.deletedAt) {
      // B3-consistentie: ook hier de NET opgeslagen waarden meegaven (speed).
      const refreshed = {
        ...source,
        latitude: d.latitude,
        longitude: d.longitude,
        speedMps: d.speedMps ?? source.speedMps,
        sampledAt,
        receivedAt,
      };
      processIngest(refreshed).catch((err) => {
        console.error("Rule evaluation failed:", err);
      });

      // Real-time: meld de nieuwe positie aan verbonden browsers (SSE).
      const { publishVehiclePosition } = await import("@/lib/realtime");
      const { computeSignalStatus, signalStatusLabel } = await import("@/lib/tracking-state");
      const trackingState = computeSignalStatus({ lastDataAt: receivedAt, hasFix: true });
      publishVehiclePosition({
        type: "vehicle-position",
        vehicleId: source.id,
        latitude: d.latitude,
        longitude: d.longitude,
        speedKmh: d.speedMps != null ? Math.round(d.speedMps * 3.6 * 10) / 10 : null,
        moving: trackingState === "recent" && (d.speedMps ?? 0) >= 1,
        status: trackingState,
        statusLabel: signalStatusLabel(trackingState),
        sampledAt: sampledAt.toISOString(),
        receivedAt: receivedAt.toISOString(),
        heading: d.heading ?? source.lastHeading ?? null,
        ownerUserId: source.ownerUserId,
      });

      // Geofence-overgangen → notificatie (fire-and-forget); `source` is vóór
      // de update opgehaald = vorige positie.
      const { checkGeofenceTransitions } = await import("@/lib/geofence-notify");
      void checkGeofenceTransitions({
        vehicleName: source.displayName ?? source.name,
        ownerUserId: source.ownerUserId,
        prev:
          source.latitude != null && source.longitude != null
            ? { latitude: source.latitude, longitude: source.longitude }
            : null,
        next: { latitude: d.latitude, longitude: d.longitude },
      }).catch(() => {});
    }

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
  if (rawCredential) {
    const credHash = createHash("sha256").update(rawCredential).digest("hex").slice(0, 16);
    const limiterKey = `ingest:${credHash}`;
    if (ingestLimiter.isLimited(limiterKey, MAX_INGEST_PER_HOUR)) {
      return NextResponse.json(
        { accepted: false, error: "Te veel zendingen; probeer later opnieuw" },
        { status: 429 }
      );
    }
    ingestLimiter.record(limiterKey);
  }

  if (trackerKey) {
    return trackerIngest(req, trackerKey);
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

    // Rule-evaluatie + event-detectie (fire-and-forget; blokkeert ingest niet)
    // Soft delete: voor verwijderde voertuigen geen regel-events/meldingen —
    // posities worden wel bijgehouden zodat de GPS-geschiedenis bewaard blijft.
    if (!source.deletedAt) {
      processIngest(source).catch((err) => {
        console.error("Rule evaluation failed:", err);
      });

      // Real-time: meld de nieuwe positie aan verbonden browsers (SSE).
      const { publishVehiclePosition } = await import("@/lib/realtime");
      const { computeSignalStatus, signalStatusLabel } = await import("@/lib/tracking-state");
      const trackingState = computeSignalStatus({ lastDataAt: receivedAt, hasFix: true });
      publishVehiclePosition({
        type: "vehicle-position",
        vehicleId: source.id,
        latitude: d.latitude,
        longitude: d.longitude,
        speedKmh: d.speedMps != null ? Math.round(d.speedMps * 3.6 * 10) / 10 : null,
        moving: trackingState === "recent" && (d.speedMps ?? 0) >= 1,
        status: trackingState,
        statusLabel: signalStatusLabel(trackingState),
        sampledAt: sampledAt.toISOString(),
        receivedAt: receivedAt.toISOString(),
        heading: d.heading ?? source.lastHeading ?? null,
        ownerUserId: source.ownerUserId,
      });

      // Geofence-overgangen → notificatie (fire-and-forget); vorige positie
      // komt uit de upsert-eenheid `existing` (vóór de update).
      const { checkGeofenceTransitions } = await import("@/lib/geofence-notify");
      void checkGeofenceTransitions({
        vehicleName: source.displayName ?? source.name,
        ownerUserId: source.ownerUserId,
        prev:
          existing && existing.latitude != null && existing.longitude != null
            ? { latitude: existing.latitude, longitude: existing.longitude }
            : null,
        next: { latitude: d.latitude, longitude: d.longitude },
      }).catch(() => {});
    }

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
