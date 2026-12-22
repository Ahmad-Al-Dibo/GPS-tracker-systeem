// Volledige systeemcheck (functionele smoke, 2026-12-18):
//  1. DB-verbinding      6. Koppeling auto↔persoon (beide kanten)
//  2. Inloggen/uitloggen 7. Tracker via de mobiele app (enrolment + GPS)
//  3. Voertuig + kenteken 8. Tracker via hardware (IMEI auto-registratie)
//  4. Kenteken → RDW     9. Uitloggen → sessie ongeldig
//  5. Persoon toevoegen 10. Opruimen
// Draait tegen een lopende server (localhost:3000). Rapport: PASS/FAIL/INFO.
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { loadEnv } from "./lib/env.mjs";

loadEnv();

const BASE = process.env.TEST_BASE_URL ?? "http://localhost:3000";
const S = Date.now();
const prisma = new PrismaClient();
const results = [];

function check(name, ok, detail = "") {
  results.push(`${ok ? "PASS" : "FAIL"}: ${name}${detail ? " — " + detail : ""}`);
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${detail ? " — " + detail : ""}`);
}
function info(name, detail = "") {
  results.push(`INFO: ${name}${detail ? " — " + detail : ""}`);
  console.log(`INFO: ${name}${detail ? " — " + detail : ""}`);
}

async function login(identifier, password) {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier, password }),
  });
  const cookie = (res.headers.getSetCookie?.() ?? []).map((c) => c.split(";")[0]).join("; ");
  return res.ok ? cookie : null;
}

async function api(cookie, path, opts = {}) {
  const res = await fetch(BASE + path, {
    ...opts,
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}), ...(opts.headers || {}) },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

const adminPw = process.env.ADMIN_PASSWORD ?? "Admin123!";
let cookie = null;
const created = { vehicleId: null, personId: null, link: false, apiKey: null, installId: null, imei: null, trackerKey: null };

try {
  // ── 1. Database-verbinding ────────────────────────────────────────────────
  console.log("\n=== 1. Database ===");
  try {
    const n = await prisma.$queryRaw`SELECT 1 as ok`;
    check("database bereikbaar (SELECT 1)", Array.isArray(n) && n.length === 1);
    const users = await prisma.user.count();
    const vehicles = await prisma.ingestSource.count({ where: { deletedAt: null } });
    check("tabel-usercounts leesbaar", users > 0, `gebruikers=${users}, voertuigen=${vehicles}`);
  } catch (e) {
    check("database bereikbaar (SELECT 1)", false, String(e).slice(0, 120));
  }

  // ── 2. Inloggen ──────────────────────────────────────────────────────────
  console.log("\n=== 2. Authenticatie ===");
  cookie = await login("admin", adminPw);
  check("admin inloggen", !!cookie);
  const me = await api(cookie, "/api/me");
  check("/api/me geeft ingelogde gebruiker", me.status === 200 && !!me.body?.username, `user=${me.body?.username} rol=${me.body?.role}`);

  // ── 3. Voertuig toevoegen met kenteken ───────────────────────────────────
  console.log("\n=== 3. Voertuig + kenteken ===");
  const kenteken = `NL-${String(S).slice(-6)}`;
  const veh = await api(cookie, "/api/vehicles", {
    method: "POST",
    body: JSON.stringify({ name: `Systeemcheck ${S}`, licensePlate: kenteken, brand: "Testmerk", vehicleType: "bestelwagen" }),
  });
  check("voertuig toevoegen met kenteken", veh.status === 201 || veh.status === 200, `status=${veh.status}`);
  created.vehicleId = veh.body?.id ?? veh.body?.vehicle?.id ?? null;
  const vehGet = await api(cookie, `/api/vehicles/${created.vehicleId}`);
  check("voertuig ophalen toont kenteken", vehGet.status === 200 && vehGet.body?.licensePlate === kenteken, `kenteken=${vehGet.body?.licensePlate}`);
  const vehPatch = await api(cookie, `/api/vehicles/${created.vehicleId}`, {
    method: "PATCH",
    body: JSON.stringify({ notes: `bijgewerkt ${S}` }),
  });
  check("voertuig bewerken", vehPatch.status === 200, `status=${vehPatch.status}`);

  // ── 4. Kenteken → RDW-lookup ─────────────────────────────────────────────
  console.log("\n=== 4. Kenteken ophalen bij RDW ===");
  const rdw = await api(cookie, `/api/vehicles/rdw?kenteken=${kenteken}`);
  // Niet-UUID in /api/vehicles/[id] moet een nette 404 geven (geen Prisma-500).
  check("niet-UUID voertuig-id → 404 (geen 500)", rdw.status === 404, `status=${rdw.status}`);
  info(
    "RDW-kentekenlookup",
    "NOG NIET GEBOUWD — feature 4.13 (gepland): knop 'Gegevens ophalen bij kenteken' met publieke RDW Open Data-API; zie docs/planning/2026-12-17-logica-analyse-en-feature-voorstellen.md §4.13"
  );

  // ── 5. Persoon toevoegen ─────────────────────────────────────────────────
  console.log("\n=== 5. Persoon ===");
  const per = await api(cookie, "/api/persons", {
    method: "POST",
    body: JSON.stringify({ name: `Systeemcheck Persoon ${S}`, phone: "0612345678", city: "Testdorp" }),
  });
  check("persoon toevoegen", per.status === 201, `status=${per.status}`);
  created.personId = per.body?.id ?? null;
  const perGet = await api(cookie, `/api/persons/${created.personId}`);
  check("persoon ophalen", perGet.status === 200 && perGet.body?.name?.includes("Systeemcheck"), `naam=${perGet.body?.name}`);

  // ── 6. Koppeling auto ↔ persoon (beide kanten) ───────────────────────────
  console.log("\n=== 6. Koppeling auto↔persoon ===");
  const link = await api(cookie, "/api/vehicle-persons", {
    method: "POST",
    body: JSON.stringify({ vehicleId: created.vehicleId, personId: created.personId }),
  });
  check("persoon koppelen aan auto", link.status === 201, `status=${link.status}`);
  created.link = link.status === 201;
  const vehWithPerson = await api(cookie, `/api/vehicles/${created.vehicleId}`);
  const linkedInVehicle = (vehWithPerson.body?.persons ?? []).some((p) => p.id === created.personId);
  check("koppeling zichtbaar op voertuig-detail", linkedInVehicle, `personen=${(vehWithPerson.body?.persons ?? []).length}`);
  const perWithVehicle = await api(cookie, `/api/persons/${created.personId}`);
  const linkedInPerson = (perWithVehicle.body?.vehicles ?? []).some((v) => v.id === created.vehicleId);
  check("koppeling zichtbaar op persoon-detail (andere kant)", linkedInVehicle && linkedInPerson, `voertuigen=${(perWithVehicle.body?.vehicles ?? []).length}`);
  const dup = await api(cookie, "/api/vehicle-persons", {
    method: "POST",
    body: JSON.stringify({ vehicleId: created.vehicleId, personId: created.personId }),
  });
  check("dubbele koppeling geweigerd (409)", dup.status === 409, `status=${dup.status}`);
  const unlink = await api(cookie, `/api/vehicle-persons?vehicleId=${created.vehicleId}&personId=${created.personId}`, { method: "DELETE" });
  check("ontkoppelen", unlink.status === 200, `status=${unlink.status}`);
  const perAfter = await api(cookie, `/api/persons/${created.personId}`);
  check("ontkoppeling doorgevoerd", !(perAfter.body?.vehicles ?? []).some((v) => v.id === created.vehicleId));
  created.link = false;

  // ── 7. Tracker via de mobiele app ────────────────────────────────────────
  console.log("\n=== 7. Tracker via app ===");
  const keyRes = await api(cookie, "/api/keys", { method: "POST", body: JSON.stringify({ label: `systeemcheck-${S}` }) });
  created.apiKey = keyRes.body?.apiKey ?? null;
  check("API-key aangemaakt", !!created.apiKey);
  const installId = randomUUID();
  created.installId = installId;
  const enroll = await fetch(`${BASE}/api/trackers/enroll`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-Key": created.apiKey },
    body: JSON.stringify({ installId, deviceName: `Systeemcheck App ${S}`, metadata: { driver: "systeemcheck" } }),
  });
  const enrollBody = await enroll.json().catch(() => null);
  check("app-enrolment geeft trackerKey", enroll.status === 201 && !!enrollBody?.trackerKey, `status=${enroll.status}`);
  created.trackerKey = enrollBody?.trackerKey ?? null;
  const gps = await fetch(`${BASE}/api/ingest`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Tracker-Key": created.trackerKey },
    body: JSON.stringify({ installId, latitude: 52.15, longitude: 6.72, timestamp: new Date().toISOString(), speedMps: 5 }),
  });
  const gpsBody = await gps.json().catch(() => null);
  check("GPS-punt van app geaccepteerd", gps.status === 200 && gpsBody?.accepted === true, `status=${gps.status}`);
  const trackers = await api(cookie, "/api/trackers?q=" + encodeURIComponent(`Systeemcheck App ${S}`));
  const appTracker = (trackers.body?.trackers ?? []).find((t) => t.externalId === installId);
  check("app-tracker zichtbaar in trackerlijst", !!appTracker, `recordType=${appTracker?.recordType} verificatie=${appTracker?.verificationStatus}`);

  // ── 8. Tracker via hardware (IMEI auto-registratie) ──────────────────────
  console.log("\n=== 8. Tracker via hardware ===");
  const imei = `9900${String(S).slice(-10)}`;
  created.imei = imei;
  const hw = await fetch(`${BASE}/api/ingest/teltonika`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Ingest-Key": process.env.TELTONIKA_INGEST_KEY ?? "" },
    body: JSON.stringify({
      imei,
      codec: "0x8E",
      records: [{ timestamp: new Date().toISOString(), latitude: 52.16, longitude: 6.73, speedMps: 2, satellites: 8, priority: 0, io: [] }],
    }),
  });
  const hwBody = await hw.json().catch(() => null);
  check("hardware-zending geaccepteerd", hw.status === 200 && hwBody?.accepted === 1, `status=${hw.status} accepted=${hwBody?.accepted}`);
  check("auto-registratie: ongekoppeld (geen fictief voertuig)", hwBody?.vehicleLinked === false && hwBody?.unlinked === true);
  const dev = await prisma.gpsDevice.findUnique({ where: { imei } });
  check("apparaat pending in device-register", dev?.status === "pending" && dev?.vehicleId == null, `status=${dev?.status}`);
  const devices = await api(cookie, "/api/devices");
  check("apparaat zichtbaar in /api/devices", (devices.body?.devices ?? []).some((d) => d.imei === imei));
  const linkDev = await api(cookie, `/api/devices/${dev.id}`, {
    method: "PATCH",
    body: JSON.stringify({ action: "assign", vehicleId: created.vehicleId }),
  });
  check("hardware koppelen aan voertuig (pairing)", linkDev.status === 200 && linkDev.body?.vehicleId === created.vehicleId, `status=${linkDev.status}`);
  const vehAfterLink = await api(cookie, `/api/vehicles/${created.vehicleId}`);
  check("gekoppeld apparaat hoort bij voertuig-detail", (vehAfterLink.body?.devices ?? []).some((d) => d.id === dev.id), `devices=${(vehAfterLink.body?.devices ?? []).length}`);

  // ── 9. Uitloggen ─────────────────────────────────────────────────────────
  console.log("\n=== 9. Uitloggen ===");
  const out = await api(cookie, "/api/auth/logout", { method: "POST" });
  check("uitloggen slaagt", out.status === 200, `status=${out.status}`);
  const afterLogout = await api(cookie, "/api/me");
  check("sessie ongeldig na uitloggen (401)", afterLogout.status === 401, `status=${afterLogout.status}`);
} finally {
  // ── 10. Opruimen ─────────────────────────────────────────────────────────
  console.log("\n=== 10. Opruimen ===");
  const c = await login("admin", adminPw);
  if (created.imei) await prisma.gpsDevice.deleteMany({ where: { imei: created.imei } }).catch(() => {});
  if (created.installId) await prisma.ingestSource.deleteMany({ where: { externalId: created.installId } }).catch(() => {});
  if (created.apiKey) await prisma.apiKey.deleteMany({ where: { label: `systeemcheck-${S}` } }).catch(() => {});
  if (created.vehicleId) {
    await api(c, `/api/vehicles/${created.vehicleId}`, { method: "DELETE" });
    await api(c, `/api/vehicles/${created.vehicleId}?permanent=true&confirm=true`, { method: "DELETE" });
  }
  if (created.personId) {
    await api(c, `/api/persons/${created.personId}`, { method: "DELETE" });
    await api(c, `/api/persons/${created.personId}?permanent=true&confirm=true`, { method: "DELETE" });
  }
  console.log("fixtures verwijderd");
  await prisma.$disconnect();
}

const failed = results.filter((r) => r.startsWith("FAIL")).length;
console.log(`\nSYSTEEMCHECK: ${results.filter((r) => r.startsWith("PASS")).length} geslaagd, ${failed} gefaald, ${results.filter((r) => r.startsWith("INFO")).length} info`);
process.exit(failed === 0 ? 0 : 1);
