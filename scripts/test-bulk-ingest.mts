// Bulk-ingest / offline-fallback (feature 4.8) — tests:
//  A. Bulk-zending via X-Tracker-Key: chronologisch opslaan, km-stand
//  B. Idempotentie per punt (content-hash): herverzending → duplicates
//  C. sampledAt-garantie: oudere punten overschrijven de actuele stand niet
//  D. Validatie (leeg/te groot/installId) en authenticatie
import { prisma } from "@/lib/db";
import { hashTrackerKey } from "@/lib/tracker-identity";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const TAG = `bulk-${Date.now()}`;
const TRACKER_KEY = `bk-${TAG}-secret`;

function check(cond: boolean, msg: string) {
  if (cond) console.log(`OK: ${msg}`);
  else {
    console.error(`FAIL: ${msg}`);
    process.exitCode = 1;
  }
}

async function main() {
  // ── Fixtures: voertuig met trackerKey ──
  const source = await prisma.ingestSource.create({
    data: {
      name: `${TAG}-voertuig`,
      startingKm: 100000,
      currentKm: 100000,
      deviceSecretHash: hashTrackerKey(TRACKER_KEY),
      externalId: `ext-${TAG}`,
      sourceType: "app",
    },
  });

  const push = async (body: unknown, key = TRACKER_KEY) => {
    const r = await fetch(`${BASE}/api/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Tracker-Key": key },
      body: JSON.stringify(body),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  const NOW = Date.now();
  // Vijf punten, elk ~0.001° noorderbreedte verder ≈111 m
  const mkPoints = (baseMs: number, lat0 = 52.0) =>
    Array.from({ length: 5 }, (_, i) => ({
      latitude: lat0 + i * 0.001,
      longitude: 6.9,
      speedMps: 10,
      timestamp: new Date(baseMs + i * 60_000).toISOString(),
    }));

  try {
    // ══ A. Bulk opslaan ══
    const r1 = await push({ points: mkPoints(NOW - 5 * 60_000) });
    check(r1.status === 200, `bulk-zending geaccepteerd (${r1.status})`);
    check(
      r1.body.accepted === 5 && r1.body.stored === 5 && r1.body.duplicates === 0,
      `5/5 punten opgeslagen (${JSON.stringify(r1.body)})`
    );

    const pointCount1 = await prisma.ingestPoint.count({ where: { sourceId: source.id } });
    check(pointCount1 === 5, `5 punten in de database (nu: ${pointCount1})`);

    const km1 = await prisma.ingestSource.findUnique({
      where: { id: source.id },
      select: { currentKm: true, totalDistanceKm: true, latitude: true },
    });
    // 4 stappen × ~111 m ≈ 0.44 km
    const gained = (km1?.currentKm ?? 0) - 100000;
    check(
      gained > 0.3 && gained < 0.7,
      `km-stand nam toe met het afstandspad (${gained.toFixed(3)} km)`
    );
    check(
      Math.abs((km1?.latitude ?? 0) - 52.004) < 0.0001,
      `positie = meest recente punt (lat: ${km1?.latitude})`
    );

    // ══ B. Idempotentie: hele bulk opnieuw (ACK verloren) ══
    const r2 = await push({ points: mkPoints(NOW - 5 * 60_000) });
    check(
      r2.body.accepted === 5 && r2.body.stored === 0 && r2.body.duplicates === 5,
      `herverzending → allemaal duplicates (${JSON.stringify(r2.body)})`
    );
    const km2 = await prisma.ingestSource.findUnique({
      where: { id: source.id },
      select: { currentKm: true, totalDistanceKm: true },
    });
    check(
      Math.abs((km2?.currentKm ?? 0) - (km1?.currentKm ?? 0)) < 0.0001,
      `km-stand NIET dubbel geteld na herverzending (${km2?.currentKm})`
    );
    const pointCount2 = await prisma.ingestPoint.count({ where: { sourceId: source.id } });
    check(pointCount2 === 5, `nog steeds5 punten (nu: ${pointCount2})`);

    // Deels overlappende flush: 3 oud +2 nieuw
    const partial = mkPoints(NOW - 5 * 60_000).slice(0, 3).concat(
      Array.from({ length: 2 }, (_, i) => ({
        latitude: 52.01 + i * 0.001,
        longitude: 6.9,
        speedMps: 12,
        timestamp: new Date(NOW + i * 60_000).toISOString(),
      }))
    );
    const r3 = await push({ points: partial });
    check(
      r3.body.accepted === 5 && r3.body.stored === 2 && r3.body.duplicates === 3,
      `deels overlappend →2 nieuw,3 duplicaten (${JSON.stringify(r3.body)})`
    );
    const pointCount3 = await prisma.ingestPoint.count({ where: { sourceId: source.id } });
    check(pointCount3 === 7, `7 punten na deels overlappende flush (nu: ${pointCount3})`);

    // ══ C. sampledAt-garantie: oudere flush overschrijft de stand niet ══
    const before = await prisma.ingestSource.findUnique({
      where: { id: source.id },
      select: { latitude: true, currentKm: true },
    });
    // Volledig oudere tijdstippen (nu-300..nu-260) met afwijkende coördinaten
    const oldPoints = Array.from({ length: 3 }, (_, i) => ({
      latitude: 51.0 + i * 0.001,
      longitude: 4.0,
      timestamp: new Date(NOW - 300_000 + i * 60_000).toISOString(),
    }));
    await push({ points: oldPoints });
    const after = await prisma.ingestSource.findUnique({
      where: { id: source.id },
      select: { latitude: true, currentKm: true },
    });
    check(
      Math.abs((after?.latitude ?? 0) - (before?.latitude ?? 0)) < 0.000001,
      `oudere punten overschrijven de actuele positie niet (lat bleef ${after?.latitude})`
    );
    check(
      (after?.currentKm ?? 0) >= (before?.currentKm ?? 0) &&
        (after?.currentKm ?? 0) - (before?.currentKm ?? 0) < 0.01,
      `oudere punten tellen niet mee voor de km-stand (${after?.currentKm})`
    );
    const oldCount = await prisma.ingestPoint.count({
      where: { sourceId: source.id, latitude: { gte: 51.0, lte: 51.002 } },
    });
    check(oldCount === 3, "oude punten wél bewaard als GPS-geschiedenis");

    // ══ D. Validatie + authenticatie ══
    const empty = await push({ points: [] });
    check(empty.status === 400, "lege points-array → 400");
    const tooBig = await push({
      points: Array.from({ length: 501 }, (_, i) => ({
        latitude: 52,
        longitude: 6.9,
        timestamp: new Date(NOW + i).toISOString(),
      })),
    });
    check(tooBig.status === 400, "meer dan500 punten → 400");
    const missing = await push({ points: [{ longitude: 6.9 }] });
    check(missing.status === 400, "punt zonder latitude → 400");

    const wrongInstall = await push({
      installId: "00000000-0000-4000-8000-000000000001",
      points: mkPoints(NOW),
    });
    check(wrongInstall.status === 403, "installId-mismatch → 403");

    const noKey = await fetch(`${BASE}/api/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ points: mkPoints(NOW) }),
    });
    check(noKey.status === 401, "zonder trackerKey → 401");
    const badKey = await push({ points: mkPoints(NOW) }, "verkeerde-key");
    check(badKey.status === 401, "ongeldige trackerKey → 401");

    // Single-pad blijft werken (geen regressie in dezelfde route)
    const single = await fetch(`${BASE}/api/ingest`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Tracker-Key": TRACKER_KEY,
      },
      body: JSON.stringify({ latitude: 52.5, longitude: 6.9 }),
    });
    const singleBody = await single.json().catch(() => ({}));
    check(
      single.status === 200 && singleBody.accepted === true,
      `single-pad naast bulk blijft werken (${single.status})`
    );

    console.log(
      process.exitCode
        ? "\nBULK-INGEST-TEST: MISLUKT"
        : "\nBULK-INGEST-TEST: ALLE CHECKS GESLAAGD"
    );
  } finally {
    // ── Opruimen ──
    await prisma.ingestPoint.deleteMany({ where: { sourceId: source.id } });
    await prisma.ingestSource.delete({ where: { id: source.id } }).catch(() => undefined);
  }
}

main().catch((err) => {
  console.error("FAIL: onverwachte fout", err);
  process.exitCode = 1;
});
