// POST /api/ingest/teltonika — ontvangt gedecodeerde Teltonika AVL-records van de
// TCP-ingestie-server en slaat ze duurzaam op (pas daarna ACK volgens Teltonika-protocol).
// Auth: gedeelde ingest-key (X-Ingest-Key header) — geen user-sessie, dit is machine-tot-machine.
// Idempotentie: Teltonika-records hebben geen record-ID; herverzending na een
// gefaalde ACK is byte-identiek. Daarom dedupe op SHA-256 content-hash
// (canonische recordvelden) met unieke constraint (deviceId, recordHash).
import { NextRequest, NextResponse } from "next/server";
import { createHash, timingSafeEqual } from "node:crypto";
import { prisma } from "@/lib/db";
import { logger, correlationId, logRequest } from "@/lib/logger";
import { z } from "zod";
import { findOrCreateHardwareTracker } from "@/lib/tracker-identity";
import { createRateLimiter } from "@/lib/rate-limit";

// Bescherming tegen onbeperkt auto-registreren via de publieke TCP-poort:
// max 20 nieuwe IMEIs per uur (bestaande apparaten zijn niet beperkt).
const AUTO_REG_KEY = "auto-hw-new-imei";
const AUTO_REG_MAX_PER_HOUR = 20;
const autoRegLimiter = createRateLimiter(60 * 60_000);

const avlRecordSchema = z.object({
  timestamp: z.string(), // ISO of epoch-ms
  // Corrupte coördinaten (bv. ±214.7 uit een kapot int32-veld) worden NIET
  // afgewezen (dat zou het hele frame laten falen → ACK-0-resend-loop), maar
  // gemarkeerd als "geen fix" via 0/0 — de bestaande hasFix-logica vangt dat.
  latitude: z.number().finite().transform((v) => (v < -90 || v > 90 ? 0 : v)),
  longitude: z.number().finite().transform((v) => (v < -180 || v > 180 ? 0 : v)),
  // Ruwe protocolwaarden (uint16 e.d.); we clammen zodat een corrupt record
  // nooit het hele frame kan breken (speed/3.6 kan tot ~18204 m/s worden).
  speedMps: z
    .number()
    .finite()
    .transform((v) => Math.min(Math.max(v, 0), 2000))
    .nullable()
    .optional(),
  altitude: z.number().finite().nullable().optional(),
  heading: z.number().finite().min(0).max(65535).nullable().optional(),
  satellites: z.number().int().min(0).max(255).nullable().optional(),
  priority: z.number().int().min(0).max(255).nullable().optional(),
  io: z
    .array(z.object({ id: z.number().int(), value: z.unknown() }))
    .max(256)
    .nullable()
    .optional(),
});

const teltonikaIngestSchema = z.object({
  // IMEI-lengte afgestemd op de TCP-listener (6–20 cijfers); een kortere IMEI
  // afwijzen zou de listener een permanent onverwerkbaar frame laten sturen.
  imei: z.string().trim().min(6).max(20),
  codec: z.string().nullable().optional(),
  // MAX_PAYLOAD_BYTES (262144) in teltonika/server.mjs kan ~9000 minimale
  // records bevatten; 500 liet grote batches met een 400 falen (ACK-0-loop).
  records: z.array(avlRecordSchema).min(1).max(10000),
});

/** Canonische content-hash voor dedupe bij device-herverzending. */
function recordHash(r: z.infer<typeof avlRecordSchema>): string {
  const canonical = JSON.stringify([
    r.timestamp,
    r.latitude,
    r.longitude,
    r.speedMps ?? null,
    r.altitude ?? null,
    r.heading ?? null,
    r.satellites ?? null,
    r.priority ?? null,
    r.io ?? null,
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}

/** Constant-time key-vergelijking: SHA-256-digests (vaste lengte) zodat
 * timingSafeEqual altijd veilig is en de key-lengte niet lekt. */
function ingestKeyMatches(provided: string, expected: string): boolean {
  const a = createHash("sha256").update(provided).digest();
  const b = createHash("sha256").update(expected).digest();
  return timingSafeEqual(a, b);
}

export async function POST(req: NextRequest) {
  const reqId = correlationId(req);
  logRequest(req, reqId, { route: "ingest/teltonika" });
  // Machine-tot-machine auth via gedeelde sleutel
  const ingestKey = req.headers.get("x-ingest-key") ?? req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
  const expected = process.env.TELTONIKA_INGEST_KEY;
  if (!expected) {
    return NextResponse.json(
      { accepted: 0, error: "TELTONIKA_INGEST_KEY niet geconfigureerd op de server" },
      { status: 500 }
    );
  }
  if (!ingestKey || !ingestKeyMatches(ingestKey, expected)) {
    return NextResponse.json({ accepted: 0, error: "Ongeldige ingest-key" }, { status: 401 });
  }

  const body = await req.json().catch(() => null);
  const parsed = teltonikaIngestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { accepted: 0, error: "Ongeldige payload", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const { imei, records } = parsed.data;
  const codec = parsed.data.codec ?? null;

  // ── Auto-registratie (Phase 2) ──
  // Onbekende IMEI → direct aanmaken als GpsDevice (active) + IngestSource
  // (hardware, unverified) met koppeling; data stroomt meteen. Alleen
  // verwijderde/ingetrokken apparaten worden geweigerd. De rate-limit voorkomt
  // dat een aanvaller onbeperkt trackers aanmaakt via de publieke TCP-poort.
  const registration = await findOrCreateHardwareTracker({
    imei,
    allowCreate: !autoRegLimiter.isLimited(AUTO_REG_KEY, AUTO_REG_MAX_PER_HOUR),
  });
  if (registration.reject === "deleted") {
    return NextResponse.json({ accepted: 0, error: "Device verwijderd" }, { status: 403 });
  }
  if (registration.reject === "revoked") {
    return NextResponse.json({ accepted: 0, error: "Device ingetrokken" }, { status: 403 });
  }
  if (registration.reject === "rate-limited") {
    return NextResponse.json(
      { accepted: 0, error: "Te veel nieuwe apparaten; probeer later opnieuw" },
      { status: 429 }
    );
  }
  if (registration.created) autoRegLimiter.record(AUTO_REG_KEY);

  const device = registration.deviceId
    ? await prisma.gpsDevice.findUnique({ where: { id: registration.deviceId } })
    : null;
  if (!device) {
    return NextResponse.json({ accepted: 0, error: "Device registratie mislukt" }, { status: 500 });
  }

  // Tracker-record (unified IngestSource); null = gekoppelde bron in prullenbak
  // → quarantine-pad hieronder (bewust ACK-en zonder opslaan).
  const vehicle = registration.sourceId
    ? await prisma.ingestSource.findUnique({ where: { id: registration.sourceId } })
    : null;

  const receivedAt = new Date();
  let lastFixAt = device.lastFixAt;
  let lastLat = device.lastLat;
  let lastLon = device.lastLon;
  let lastSpeed = device.lastSpeedMps;
  let accepted = 0;
  let duplicates = 0;
  let noFix = 0;
  let stored = 0;
  let lastRecord: Record<string, unknown> | null = null;
  // Geen voertuig om posities in op te slaan (apparaat nog niet gekoppeld, of
  // gekoppelde bron in de prullenbak). We ACK'en de wél verwerkte records
  // (apparaatrecord wordt bijgewerkt) zodat het device niet eindeloos gaat
  // herverzenden, en slaan de data bewust op het apparaatrecord op — GEEN
  // fictief voertuig aanmaken.
  let unlinked = false;

  if (!vehicle) {
    unlinked = true;
    logger.info("ingest without vehicle link: stored on device record only", {
      reqId,
      imei,
      deviceId: device.id,
      records: records.length,
    });
  }

  for (const r of records) {
    // Timestamp normaliseren: ongeldige of absurde waarden (corrupte records)
    // vallen terug op ontvangsttijd — nooit het hele frame laten falen.
    const t = Date.parse(r.timestamp);
    const sane = !Number.isNaN(t) && t > 946684800000 && t < 4102444800000; // 2000..2100
    const sampledAt = sane ? new Date(t) : receivedAt;
    // FMC920 zonder GNSS-fix stuurt lat/lon = 0/0. Dat is GEEN positie en mag
    // nooit als "laatst bekende locatie" (of 0,0-marker op de kaart) dienen.
    const hasFix = !(r.latitude === 0 && r.longitude === 0);

    // Laatst ontvangen record wordt ALTIJD bijgewerkt — ook zonder voertuig —
    // zodat de beheerder een nieuw ontdekt apparaat kan beoordelen.
    lastRecord = {
      receivedAt: receivedAt.toISOString(),
      timestamp: sampledAt.toISOString(),
      latitude: r.latitude,
      longitude: r.longitude,
      speedMps: r.speedMps ?? null,
      altitude: r.altitude ?? null,
      heading: r.heading ?? null,
      satellites: r.satellites ?? null,
      priority: r.priority ?? null,
      hasFix,
      codec,
    };
    accepted++; // duurzaam verwerkt: apparaatrecord bijgewerkt

    if (hasFix && (!lastFixAt || sampledAt > lastFixAt)) {
      lastFixAt = sampledAt;
      lastLat = r.latitude;
      lastLon = r.longitude;
      lastSpeed = r.speedMps ?? lastSpeed;
    }

    // Zonder voertuig is er geen sourceId om een positie in op te slaan.
    if (!vehicle) continue;
    // Zonder fix geen positie opslaan (zie hierboven).
    if (!hasFix) {
      noFix++;
      continue;
    }

    try {
      await prisma.ingestPoint.create({
        data: {
          sourceId: vehicle.id,
          deviceId: device.id,
          latitude: r.latitude,
          longitude: r.longitude,
          speedMps: r.speedMps != null ? Math.min(Math.max(r.speedMps, 0), 200) : null,
          accuracyMeters: null,
          altitude: r.altitude != null ? Math.max(-1000, Math.min(r.altitude, 30000)) : null,
          heading: r.heading != null ? ((Math.round(r.heading) % 360) + 360) % 360 : null,
          satellites: r.satellites != null ? Math.min(r.satellites, 40) : null,
          priority: r.priority ?? null,
          ioData: r.io && r.io.length > 0 ? (r.io as never) : undefined,
          recordHash: recordHash(r),
          sampledAt,
          receivedAt,
        },
      });
      stored++;
    } catch (err) {
      // P2002 = unieke constraint (deviceId, recordHash): dit record staat al
      // duurzaam in de DB (herverzending na gefaalde ACK). Telt mee voor de ACK
      // zodat het device stopt met herverzenden.
      if ((err as { code?: string })?.code === "P2002") {
        duplicates++;
      }
      // Andere opslagfout: record niet opgeslagen, telt dus NIET mee voor de
      // ACK (geen Accept voor een niet-gepersisteerd record).
      else {
        accepted--;
        continue;
      }
    }
  }

  // Device live-status updaten. lastRecordCount atomair incrementen:
  // een read-modify-write (device.lastRecordCount + accepted) racet bij
  // gelijktijdige frames en telt records dubbel. De positievelden krijgen
  // een conditional update: alleen bijwerken als dit record NIEUWER is dan
  // wat er staat (anders kan een trager frame een oudere positie
  // terugzetten — CODE-REVIEW #8).
  if (lastFixAt) {
    await prisma.gpsDevice.updateMany({
      where: {
        id: device.id,
        OR: [{ lastFixAt: null }, { lastFixAt: { lt: lastFixAt } }],
      },
      data: { lastFixAt, lastLat, lastLon, lastSpeedMps: lastSpeed },
    });
  }
  await prisma.gpsDevice.update({
    where: { id: device.id },
    data: {
      lastSeenAt: receivedAt,
      ...(lastRecord ? { lastRecord: lastRecord as never } : {}),
      ...(accepted > 0 ? { lastRecordCount: { increment: accepted } } : {}),
    },
  });

  // Records ZONDER geldige fix (FMC920 stuurt 0/0 als er geen GNSS-lock is)
  // mogen de voertuigpositie nooit overschrijven.
  const fixRecords = records.filter((r) => !(r.latitude === 0 && r.longitude === 0));

  // Voertuig-positie + afstand updaten (US-15/US-16) en regels evalueren
  if (vehicle && accepted > 0 && fixRecords.length > 0) {
    // Kies het record met de meest recente GELDIGE timestamp.
    // Fallback: als ALLE timestamps corrupt zijn (bekend FMC920-probleem bij
    // sommige firmware-versies), neem het laatst ontvangen record alsnog —
    // anders wordt de voertuig-positie nooit bijgewerkt.
    const withValidTs = fixRecords
      .map((r) => ({ ...r, t: Date.parse(r.timestamp) }))
      .filter((r) => !Number.isNaN(r.t) && r.t > 946684800000 && r.t < 4102444800000)
      .sort((a, b) => b.t - a.t);

    const newest = withValidTs[0] ?? fixRecords[fixRecords.length - 1];
    const hasValidTs =
      newest.t !== undefined &&
      !Number.isNaN(newest.t) &&
      newest.t > 946684800000 &&
      newest.t < 4102444800000;
    const sampledAt = hasValidTs ? new Date(newest.t) : receivedAt;
    // Eén normalisatie voor opslag, voertuig-update én SSE-publish (B20-fix):
    // de schema-clamp [0,2000] m/s was te ruim (7200 km/u mogelijk) en de
    // SSE-heading werd rauw meegestuurd (tot 65535°).
    const speedMps =
      newest.speedMps != null ? Math.min(Math.max(newest.speedMps, 0), 200) : null;
    // Heading naar IngestSource.lastHeading — de auto-icon draait ermee.
    // Geen heading in het record => laat de oude waarde staan.
    const sourceHeading =
      newest.heading != null ? ((Math.round(newest.heading) % 360) + 360) % 360 : null;

    // Position-only update (geen afstand/lastCalc) — gebruikt bij
    // out-of-order frames en bij een gefaalde afstandsberekening.
    const positionOnly = () =>
      prisma.ingestSource.update({
        where: { id: vehicle.id },
        data: {
          latitude: newest.latitude,
          longitude: newest.longitude,
          speedMps,
          sampledAt,
          receivedAt,
          ...(sourceHeading != null ? { lastHeading: sourceHeading } : {}),
        },
      });

    try {
      const { calculateDistanceDelta } = await import("@/lib/distance");
      const delta = calculateDistanceDelta(
        vehicle.lastCalcLat,
        vehicle.lastCalcLon,
        vehicle.lastCalcAt,
        newest.latitude,
        newest.longitude,
        sampledAt
      );
      // B25-fix: conditional update — alleen bijwerken als dit frame NIEUWER is
      // dan de laatste afstandsregistratie. Zo'n frame betekent dat een
      // gelijktijdige batch al verwerkt is (row-lock + WHERE-herbeoordeling);
      // zonder deze guard zou de tweede batch kilometers dubbel of verkeerd
      // tellen (read-modify-write op lastCalc*).
      const applied = await prisma.ingestSource.updateMany({
        where: {
          id: vehicle.id,
          OR: [{ lastCalcAt: null }, { lastCalcAt: { lt: sampledAt } }],
        },
        data: {
          latitude: newest.latitude,
          longitude: newest.longitude,
          speedMps,
          sampledAt,
          receivedAt,
          ...(sourceHeading != null ? { lastHeading: sourceHeading } : {}),
          lastCalcLat: newest.latitude,
          lastCalcLon: newest.longitude,
          lastCalcAt: sampledAt,
          // Atomair: een read-modify-write van totalDistanceKm racet bij
          // gelijktijdige frames en telt kilometers dubbel (CODE-REVIEW #8).
          totalDistanceKm: { increment: delta.distanceM / 1000 },
          currentKm: { increment: delta.distanceM / 1000 },
        },
      });
      if (applied.count === 0) {
        await positionOnly();
      }
    } catch {
      await positionOnly();
    }

    if (!vehicle.deletedAt) {
      const { processIngest } = await import("@/lib/rules/events");
      // B3-fix: evalueer regels op de NET opgeslagen positie. `vehicle` is
      // vóór de ingestSource.update opgehaald; zonder verversing rekenen
      // snelheids-/age-regels met het vorige frame (het tracker-pad geeft
      // wél een refreshed-object mee).
      const refreshed = {
        ...vehicle,
        latitude: newest.latitude,
        longitude: newest.longitude,
        speedMps: speedMps ?? vehicle.speedMps,
        sampledAt,
        receivedAt,
      };
      processIngest(refreshed).catch((err) => {
        console.error("Rule evaluation failed:", err);
      });
    }

    // Real-time: meld de nieuwe positie aan verbonden browsers (SSE).
    // Afgeleide velden (status/moving) met dezelfde logica als /api/vehicles.
    if (!vehicle.deletedAt) {
      const { publishVehiclePosition } = await import("@/lib/realtime");
      const { computeSignalStatus, signalStatusLabel } = await import("@/lib/tracking-state");
      const trackingState = computeSignalStatus({ lastDataAt: receivedAt, hasFix: true });
      publishVehiclePosition({
        type: "vehicle-position",
        vehicleId: vehicle.id,
        latitude: newest.latitude,
        longitude: newest.longitude,
        speedKmh: speedMps != null ? Math.round(speedMps * 3.6 * 10) / 10 : null,
        moving: trackingState === "recent" && (speedMps ?? 0) >= 1,
        status: trackingState,
        statusLabel: signalStatusLabel(trackingState),
        sampledAt: sampledAt.toISOString(),
        receivedAt: receivedAt.toISOString(),
        heading: sourceHeading,
        ownerUserId: vehicle.ownerUserId,
      });
    }

    // Geofence-overgangen → notificatie met eigen meldingstekst (fire-and-forget).
    // `vehicle` is vóór de update opgehaald: latitude/longitude = vorige positie.
    if (!vehicle.deletedAt) {
      const { checkGeofenceTransitions } = await import("@/lib/geofence-notify");
      void checkGeofenceTransitions({
        vehicleName: vehicle.displayName ?? vehicle.name,
        ownerUserId: vehicle.ownerUserId,
        prev:
          vehicle.latitude != null && vehicle.longitude != null
            ? { latitude: vehicle.latitude, longitude: vehicle.longitude }
            : null,
        next: { latitude: newest.latitude, longitude: newest.longitude },
      }).catch(() => {});
    }
  }

  logger.info("ingest result", {
    reqId,
    imei,
    accepted,
    duplicates,
    stored,
    noFix,
    total: records.length,
    vehicleLinked: !!vehicle,
    unlinked,
  });
  return NextResponse.json(
    {
    accepted,
    duplicates,
    total: records.length,
    codec,
    vehicleLinked: !!vehicle,
    unlinked,
    // back-compat voor oudere scripts/monitoren
    quarantined: unlinked,
    deviceId: device.id,
    reqId,
    },
    { headers: { "X-Request-Id": reqId } }
  );
}
