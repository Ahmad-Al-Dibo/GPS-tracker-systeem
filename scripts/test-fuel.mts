// Brandstof-/verbruikstracking (feature 4.4) — tests:
//  A. Tankbeurt-CRUD + verbruiksstatistiek (l/100km, kosten, gem. literprijs)
//  B. Rapporttype "fuel"
//  C. Automatische brandstofmonitor: snelle daling → melding (idempotent),
//     uit als brandstof-IO-ID niet geconfigureerd is
import { prisma } from "@/lib/db";
import { checkFuelDrop } from "@/lib/fuel-monitor";
import { fuelStats, fuelSeries, detectFuelDrop } from "@/lib/fuel";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const TAG = `fu-${Date.now()}`;

function check(cond: boolean, msg: string) {
  if (cond) console.log(`OK: ${msg}`);
  else {
    console.error(`FAIL: ${msg}`);
    process.exitCode = 1;
  }
}

async function main() {
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: "admin@gps.local", password: "Admin123!" }),
  });
  check(login.status === 200, "login");
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const H = { Cookie: cookie, "Content-Type": "application/json" };

  const req = async (path: string, method: string, payload?: unknown) => {
    const r = await fetch(`${BASE}${path}`, {
      method,
      headers: H,
      ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  // ── Fixtures ──
  const vRes = await req("/api/vehicles", "POST", {
    name: `${TAG}-voertuig`,
    startingKm: 100000,
  });
  const vehicle = vRes.body as { id?: string };
  check(vRes.status === 201 && !!vehicle.id, `voertuig aangemaakt (${vRes.status})`);
  if (!vehicle.id) return;
  const V = vehicle.id;

  // ══ A. CRUD + statistiek ══
  const at1 = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const at2 = new Date(Date.now() - 1 * 86_400_000).toISOString();
  const e1 = await req(`/api/vehicles/${V}/fuel`, "POST", {
    liters: 45,
    price: 85.5,
    km: 100000,
    at: at1,
    note: "Shell A12",
  });
  check(e1.status === 201, `eerste tankbeurt (${e1.status})`);
  const e2 = await req(`/api/vehicles/${V}/fuel`, "POST", {
    liters: 50,
    price: 95,
    km: 100500,
    at: at2,
  });
  check(e2.status === 201, `tweede tankbeurt (${e2.status})`);

  const bad1 = await req(`/api/vehicles/${V}/fuel`, "POST", {
    liters: -5,
    km: 100000,
    at: at1,
  });
  check(bad1.status === 400, "negatieve liters → 400");
  const bad2 = await req(`/api/vehicles/${V}/fuel`, "POST", {
    liters: 40,
    at: at1,
  });
  check(bad2.status === 400, "geen km-stand → 400");
  const bad3 = await req(`/api/vehicles/${V}/fuel`, "POST", {
    liters: 40,
    km: 100000,
    at: "gisteren",
  });
  check(bad3.status === 400, "ongeldige datum → 400");

  const list = await req(`/api/vehicles/${V}/fuel`, "GET");
  check(list.status === 200 && (list.body.entries ?? []).length === 2, "2 tankbeurten in lijst");
  const stats = list.body.stats;
  // Afstand = 500 km; verbruik = liters vanaf de2e beurt = 50 l → 10.0 l/100km
  check(
    stats.distanceKm === 500,
    `afstand 500 km (nu: ${stats.distanceKm})`
  );
  check(
    stats.litersPer100Km === 10,
    `verbruik 10.0 l/100km (nu: ${stats.litersPer100Km})`
  );
  check(stats.totalLiters === 95, `totaal 95 l (nu: ${stats.totalLiters})`);
  check(
    Math.abs(stats.totalPrice - 180.5) < 0.01,
    `totaal €180,50 (nu: ${stats.totalPrice})`
  );
  check(
    Math.abs(stats.avgPricePerLiter - 1.9) < 0.001,
    `gem. literprijs €1,90 (nu: ${stats.avgPricePerLiter})`
  );

  // PATCH + DELETE
  const p = await req(`/api/vehicles/${V}/fuel/${(e2.body as { id: string }).id}`, "PATCH", {
    liters: 55,
  });
  check(p.status === 200 && p.body.liters === 55, `PATCH liters (${p.status})`);
  const list2 = await req(`/api/vehicles/${V}/fuel`, "GET");
  check(
    list2.body.stats.litersPer100Km === 11,
    `verbruik herrekend naar 11.0 l/100km (nu: ${list2.body.stats.litersPer100Km})`
  );
  const del = await req(`/api/vehicles/${V}/fuel/${(e1.body as { id: string }).id}`, "DELETE");
  check(del.status === 200, `DELETE tankbeurt (${del.status})`);
  const list3 = await req(`/api/vehicles/${V}/fuel`, "GET");
  check(
    (list3.body.entries ?? []).length === 1 && list3.body.stats.litersPer100Km === null,
    "na delete:1 beurt, geen verbruiksberekening mogelijk"
  );

  const ghost = await req(
    "/api/vehicles/00000000-0000-4000-8000-000000000000/fuel",
    "POST",
    { liters: 10, km: 1, at: at1 }
  );
  check(ghost.status === 404, "tankbeurt voor onbekend voertuig → 404");
  const noAuth = await fetch(`${BASE}/api/vehicles/${V}/fuel`);
  check(noAuth.status === 401, "zonder sessie → 401");

  // ══ B. Rapporttype "fuel" ══
  const rep = await fetch(`${BASE}/api/reports?type=fuel&format=json`, { headers: H });
  const repBody = await rep.json().catch(() => ({}));
  check(rep.status === 200, `rapport fuel (${rep.status})`);
  check(
    (repBody.columns ?? []).includes("Liters") &&
      (repBody.columns ?? []).includes("KmStand"),
    "rapport heeft kolommen Liters + KmStand"
  );
  check(repBody.total >= 1, `rapport bevat tankbeurt-regels (${repBody.total})`);

  // ══ C. Brandstofmonitor ══
  // Pure logica eerst
  const series = fuelSeries(
    [
      { sampledAt: new Date(Date.now() - 10 * 60_000), ioData: [{ id: 2, value: 80 }] },
      { sampledAt: new Date(Date.now() - 5 * 60_000), ioData: [{ id: 2, value: 50 }] },
    ],
    2
  );
  check(series.length === 2, "fuelSeries extraheert IO-ID2");
  const drop = detectFuelDrop(series);
  check(drop != null, "detectFuelDrop vindt daling");
  check(
    drop?.dropPct === 37.5,
    `daling 37,5% (nu: ${drop?.dropPct})`
  );
  const noDrop = detectFuelDrop([
    { at: new Date(Date.now() - 10 * 60_000), value: 80 },
    { at: new Date(Date.now() - 5 * 60_000), value: 79 },
  ]);
  check(noDrop == null, "kleine daling (1,25%) geen alarm");

  // Geconfigureerd: monitor maakt melding
  await fetch(`${BASE}/api/settings`, {
    method: "PATCH",
    headers: H,
    body: JSON.stringify({ fuelIoId: 2 }),
  });

  await prisma.ingestPoint.createMany({
    data: [
      {
        sourceId: V,
        latitude: 52.25,
        longitude: 6.92,
        sampledAt: new Date(Date.now() - 10 * 60_000),
        receivedAt: new Date(Date.now() - 10 * 60_000),
        ioData: [{ id: 2, value: 80 }] as never,
      },
      {
        sourceId: V,
        latitude: 52.25,
        longitude: 6.92,
        sampledAt: new Date(Date.now() - 5 * 60_000),
        receivedAt: new Date(Date.now() - 5 * 60_000),
        ioData: [{ id: 2, value: 50 }] as never,
      },
    ],
  });

  const vehicleRow = await prisma.ingestSource.findUnique({ where: { id: V } });
  const m1 = await checkFuelDrop(vehicleRow!);
  check(m1.checked && m1.detected, "monitor detecteert snelle daling");

  const notifs = await prisma.notification.findMany({
    where: { dedupeKey: `fuel-drop:${V}` },
  });
  check(notifs.length === 1, `precies één melding (nu: ${notifs.length})`);
  check(
    notifs[0]?.severity === "warning" &&
      (notifs[0]?.title ?? "").includes("brandstofdaling"),
    `melding met juiste titel/ernst (${notifs[0]?.title})`
  );

  // Idempotent: opnieuw → geen tweede melding
  const m2 = await checkFuelDrop(vehicleRow!);
  const notifs2 = await prisma.notification.count({
    where: { dedupeKey: `fuel-drop:${V}` },
  });
  check(!m2.detected && notifs2 === 1, "2e check geeft geen dubbele melding");

  // Niet geconfigureerd → geen check
  await fetch(`${BASE}/api/settings`, {
    method: "PATCH",
    headers: H,
    body: JSON.stringify({ fuelIoId: null }),
  });
  const m3 = await checkFuelDrop(vehicleRow!);
  check(!m3.checked, "brandstof-IO niet geconfigureerd → monitor uit");

  // ══ Opruimen ══
  await prisma.notification.deleteMany({ where: { dedupeKey: `fuel-drop:${V}` } });
  await prisma.ingestPoint.deleteMany({ where: { sourceId: V } });
  await prisma.fuelEntry.deleteMany({ where: { vehicleId: V } });
  await fetch(`${BASE}/api/vehicles/${V}?permanent=true`, {
    method: "DELETE",
    headers: H,
  }).catch(() => undefined);
  await prisma.ingestSource.delete({ where: { id: V } }).catch(() => undefined);

  console.log(
    process.exitCode ? "\nBRANDSTOF-TEST: MISLUKT" : "\nBRANDSTOF-TEST: ALLE CHECKS GESLAAGD"
  );
}

main().catch((err) => {
  console.error("FAIL: onverwachte fout", err);
  process.exitCode = 1;
});
