// Ritdetectie (feature 4.3) — tests:
//  A. Staatsmachine: beweging opent een rit, stilstand houdt hem open,
//     stilstand-timer sluit hem (endedAt = laatste bewegingsmoment)
//  B. Idempotentie: een tweede run zonder nieuwe punten verandert niets
//  C. Grote tijdssprong opent ná sluiten een nieuwe rit
//  D. API-lijst per voertuig + rapporttype "trips"
import { prisma } from "@/lib/db";
import { runTripCheck } from "@/lib/jobs/trip-check";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const TAG = `trip-${Date.now()}`;

function check(cond: boolean, msg: string) {
  if (cond) console.log(`OK: ${msg}`);
  else {
    console.error(`FAIL: ${msg}`);
    process.exitCode = 1;
  }
}

/** ~0,001° breedtegraad ≈ 111 m — ruim boven MIN_MOVEMENT_M (5 m). */
const STEP = 0.001;

async function main() {
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: "admin@gps.local", password: "Admin123!" }),
  });
  check(login.status === 200, "login");
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const H = { Cookie: cookie, "Content-Type": "application/json" };

  // ── Fixtures ──
  const vRes = await fetch(`${BASE}/api/vehicles`, {
    method: "POST",
    headers: H,
    body: JSON.stringify({ name: `${TAG}-voertuig` }),
  });
  const vehicle = await vRes.json().catch(() => ({}));
  check(vRes.status === 201 && !!vehicle.id, `voertuig aangemaakt (${vRes.status})`);
  if (!vehicle.id) return;
  const V = vehicle.id as string;

  const t0 = Date.now() - 600_000; //10 min geleden
  const mkPoint = async (i: number, lat: number, atMs: number) =>
    prisma.ingestPoint.create({
      data: {
        sourceId: V,
        latitude: lat,
        longitude: 6.9,
        speedMps: i > 0 ? 10 : 0,
        sampledAt: new Date(atMs),
        receivedAt: new Date(atMs),
      },
    });

  try {
    // ── A. Rit met5 bewegende punten +2 stilstand-punten ──
    // Punten1-5: elk60s, elk0.001° verder (beweging).
    for (let i = 0; i < 5; i++) {
      await mkPoint(i, 52.0 + i * STEP, t0 + i * 60_000);
    }
    // Punten6-7: stilstand op dezelfde plek.
    await mkPoint(5, 52.004, t0 + 5 * 60_000);
    await mkPoint(6, 52.004, t0 + 6 * 60_000);

    const r1 = await runTripCheck(new Date(t0 + 6 * 60_000));
    // Let op: runTripCheck loopt over het hele wagenpark — achtergebleven
    // onverwerkte punten van eerdere tests tellen mee. Onze eigen7 moeten
    // er minstens allemaal doorheen zijn.
    check(r1.pointsProcessed >= 7, `minstens7 punten verwerkt (nu: ${r1.pointsProcessed})`);
    check(r1.tripsOpened === 1, `één rit geopend (nu: ${r1.tripsOpened})`);

    let trips = await prisma.trip.findMany({ where: { vehicleId: V } });
    check(trips.length === 1, `één rit in de DB (nu: ${trips.length})`);
    const trip = trips[0];
    check(trip.endedAt == null, "rit is nog open (rijdt nog)");
    // Beweging begon bij punt2 → startedAt = punt1; afstand =4×111 m.
    check(
      trip.startedAt.getTime() === t0,
      `startedAt = eerste punt (${trip.startedAt.toISOString()})`
    );
    check(
      trip.distanceM > 400 && trip.distanceM < 500,
      `afstand ≈444 m (nu: ${Math.round(trip.distanceM)} m)`
    );
    check(trip.startLat === 52.0, `startpositie = eerste punt (lat ${trip.startLat})`);
    check(
      trip.maxSpeedKmh != null && trip.maxSpeedKmh > 25,
      `max-snelheid uit waarschuwde snelheid (nu: ${trip.maxSpeedKmh} km/u)`
    );
    check(trip.lastMovingAt != null, "lastMovingAt gezet");
    // Stilstand-punten: rit is niet gesloten (nog geen300s voorbij).
    check(trip.endedAt == null, "rit na stilstand nog open");

    const src1 = await prisma.ingestSource.findUnique({
      where: { id: V },
      select: { lastTripAt: true },
    });
    check(
      src1?.lastTripAt?.getTime() === t0 + 6 * 60_000,
      `lastTripAt = laatste punt (${src1?.lastTripAt?.toISOString()})`
    );

    // ── B. Idempotentie: opnieuw zonder nieuwe punten ──
    const r2 = await runTripCheck(new Date(t0 + 7 * 60_000));
    check(
      r2.pointsProcessed === 0 && r2.tripsOpened === 0 && r2.tripsClosed === 0,
      `2e run verwerkt niets (punten: ${r2.pointsProcessed}, open: ${r2.tripsOpened}, sluit: ${r2.tripsClosed})`
    );
    trips = await prisma.trip.findMany({ where: { vehicleId: V } });
    check(trips.length === 1, "nog steeds één rit");

    // ── C. Stilstand-timer sluit de rit ──
    const closeNow = new Date(t0 + 6 * 60_000 + 310_000); //310s na laatste punt
    const r3 = await runTripCheck(closeNow);
    check(r3.tripsClosed >= 1, `stilstand-timer sluit de rit (${r3.tripsClosed})`);
    trips = await prisma.trip.findMany({ where: { vehicleId: V }, orderBy: { startedAt: "asc" } });
    check(trips[0].endedAt != null, "rit gesloten");
    check(
      trips[0].endedAt?.getTime() === t0 + 4 * 60_000,
      `endedAt = laatste bewegingsmoment (nu: ${trips[0].endedAt?.toISOString()})`
    );
    check(
      trips[0].durationS === 240,
      `durationS =240s (nu: ${trips[0].durationS})`
    );

    // ── D. Nieuwe rit na lange sprong ──
    await mkPoint(7, 52.005, t0 + 6 * 60_000 + 600_000); //600s later, opnieuw bewegend
    await mkPoint(8, 52.006, t0 + 6 * 60_000 + 660_000);
    const r4 = await runTripCheck(new Date(t0 + 6 * 60_000 + 660_000));
    check(r4.tripsOpened === 1, `nieuwe rit na sprong (${r4.tripsOpened})`);
    trips = await prisma.trip.findMany({ where: { vehicleId: V }, orderBy: { startedAt: "asc" } });
    check(trips.length === 2, `twee ritten totaal (nu: ${trips.length})`);
    check(trips[1].endedAt == null, "tweede rit is open");

    // ── E. API-lijst ──
    const list = await fetch(`${BASE}/api/vehicles/${V}/trips`, { headers: H });
    const listBody = await list.json().catch(() => ({}));
    check(list.status === 200, `GET /trips (${list.status})`);
    check(
      (listBody.trips ?? []).length === 2,
      `lijst toont2 ritten (nu: ${(listBody.trips ?? []).length})`
    );
    check(
      (listBody.trips ?? [])[0]?.status === "rijdt nog",
      "meest recente rit eerst met status"
    );

    // ── F. Rapporttype ──
    const rep = await fetch(`${BASE}/api/reports?type=trips&format=json`, { headers: H });
    const repBody = await rep.json().catch(() => ({}));
    check(rep.status === 200, `rapport trips (${rep.status})`);
    check(
      (repBody.columns ?? []).includes("AfstandKm") &&
        (repBody.columns ?? []).includes("Status"),
      "rapport heeft kolommen AfstandKm + Status"
    );
    const rows = (repBody.rows ?? []) as Record<string, unknown>[];
    check(
      rows.some((r) => r.Voertuig === `${TAG}-voertuig`),
      "rit-rij in het rapport"
    );

    console.log(
      process.exitCode ? "\nRITTEN-TEST: MISLUKT" : "\nRITTEN-TEST: ALLE CHECKS GESLAAGD"
    );
  } finally {
    // ── Opruimen ──
    await prisma.trip.deleteMany({ where: { vehicleId: V } });
    await prisma.ingestPoint.deleteMany({ where: { sourceId: V } });
    await fetch(`${BASE}/api/vehicles/${V}?permanent=true`, {
      method: "DELETE",
      headers: H,
    }).catch(() => undefined);
    await prisma.ingestSource.delete({ where: { id: V } }).catch(() => undefined);
  }
}

main().catch((err) => {
  console.error("FAIL: onverwachte fout", err);
  process.exitCode = 1;
});
