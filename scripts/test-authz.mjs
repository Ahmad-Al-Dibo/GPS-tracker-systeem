// Cross-user autorisatietest (Phase 2 §8):
// user B mag NIET bij de devices/voertuigen/bronnen van admin kunnen.
// Draai tegen een lopende dev-server (localhost:3000). Maakt eigen testdata
// en ruimt die weer op.
import { readFileSync } from "node:fs";
import { PrismaClient } from "@prisma/client";
import bcrypt from "bcryptjs";

try {
  const env = readFileSync(new URL("../.env", import.meta.url), "utf8");
  for (const line of env.split(/\r?\n/)) {
    const m = line.match(/^([A-Z_]+)="?(.*?)"?\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
} catch {}

const BASE = "http://localhost:3000";
const prisma = new PrismaClient();
const SUFFIX = Date.now();
const results = [];
let failures = 0;

function check(name, ok, detail = "") {
  results.push(`${ok ? "PASS" : "FAIL"}: ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
}

async function login(identifier, password) {
  const res = await fetch(BASE + "/api/auth/login", {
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
    headers: { "Content-Type": "application/json", Cookie: cookie, ...(opts.headers || {}) },
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

// --- testdata: user B --------------------------------------------------------
const userBPw = "TestUserB!" + SUFFIX;
const userB = await prisma.user.create({
  data: {
    email: `test-user-b-${SUFFIX}@test.local`,
    username: `test-user-b-${SUFFIX}`,
    passwordHash: await bcrypt.hash(userBPw, 10),
    role: "user",
  },
});

const adminCookie = await login("admin", process.env.ADMIN_PASSWORD ?? "admin");
const bCookie = await login(`test-user-b-${SUFFIX}`, userBPw);
if (!adminCookie || !bCookie) {
  console.log("login mislukt", !!adminCookie, !!bCookie);
  await prisma.user.delete({ where: { id: userB.id } }).catch(() => {});
  process.exit(1);
}

// --- admin maakt voertuig + device ------------------------------------------
const veh = await api(adminCookie, "/api/vehicles", {
  method: "POST",
  body: JSON.stringify({ name: `AuthZ Voertuig ${SUFFIX}`, licensePlate: `AZ-${SUFFIX}` }),
});
check("admin maakt voertuig", veh.status === 200 || veh.status === 201, `status ${veh.status}`);
const vehicleId = veh.body?.id ?? veh.body?.vehicle?.id;

const dev = await api(adminCookie, "/api/devices", {
  method: "POST",
  body: JSON.stringify({ imei: `868618${String(SUFFIX).slice(-9)}`, label: `AuthZ Device ${SUFFIX}` }),
});
check("admin maakt device", dev.status === 201, `status ${dev.status}`);
const deviceId = dev.body?.id;

// --- cross-user tests --------------------------------------------------------
const bDevices = await api(bCookie, "/api/devices");
check(
  "B ziet admin-device NIET in lijst",
  bDevices.status === 200 && !(bDevices.body?.devices ?? []).some((d) => d.id === deviceId),
  `${(bDevices.body?.devices ?? []).length} devices zichtbaar`
);

const bPatchDev = await api(bCookie, `/api/devices/${deviceId}`, {
  method: "PATCH",
  body: JSON.stringify({ action: "connect" }),
});
check("B kan admin-device NIET verbinden/activeren", bPatchDev.status === 403, `status ${bPatchDev.status}`);

const bDelDev = await api(bCookie, `/api/devices/${deviceId}`, { method: "DELETE" });
check("B kan admin-device NIET verwijderen", bDelDev.status === 403, `status ${bDelDev.status}`);

const bVehicles = await api(bCookie, "/api/vehicles");
check(
  "B ziet admin-voertuig NIET in lijst",
  bVehicles.status === 200 && !(bVehicles.body?.vehicles ?? []).some((v) => v.id === vehicleId),
  `${(bVehicles.body?.vehicles ?? []).length} voertuigen zichtbaar`
);

const bGetVeh = await api(bCookie, `/api/vehicles/${vehicleId}`);
check("B krijgt GEEN toegang tot admin-voertuig detail", bGetVeh.status === 403, `status ${bGetVeh.status}`);

const bPatchVeh = await api(bCookie, `/api/vehicles/${vehicleId}`, {
  method: "PATCH",
  body: JSON.stringify({ displayName: "gekkaapt" }),
});
check("B kan admin-voertuig NIET bewerken", bPatchVeh.status === 403, `status ${bPatchVeh.status}`);

// IDOR-fix (audit B1): soft delete en restore hadden géén eigenaarscontrole.
const bDelVeh = await api(bCookie, `/api/vehicles/${vehicleId}`, { method: "DELETE" });
check("B kan admin-voertuig NIET verwijderen (soft delete)", bDelVeh.status === 403, `status ${bDelVeh.status}`);

const bRestoreVeh = await api(bCookie, `/api/vehicles/${vehicleId}/restore`, { method: "POST" });
check("B kan admin-voertuig NIET herstellen", bRestoreVeh.status === 403, `status ${bRestoreVeh.status}`);

// --- source-takeover via API-key --------------------------------------------
const adminKeyRes = await api(adminCookie, "/api/keys", {
  method: "POST",
  body: JSON.stringify({ label: `AuthZ admin key ${SUFFIX}` }),
});
const adminKey = adminKeyRes.body?.apiKey;
const bKeyRes = await api(bCookie, "/api/keys", {
  method: "POST",
  body: JSON.stringify({ label: `AuthZ userB key ${SUFFIX}` }),
});
const bKey = bKeyRes.body?.apiKey;
check("API-keys aangemaakt", !!adminKey && !!bKey);

// admin maakt een bron via ingest
const srcName = `authz-src-${SUFFIX}`;
const ingest1 = await fetch(BASE + "/api/ingest", {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-API-Key": adminKey },
  body: JSON.stringify({ name: srcName, latitude: 52.0, longitude: 6.0, speedMps: 0, sampledAt: Date.now() }),
});
check("admin maakt bron via ingest", ingest1.status === 200, `status ${ingest1.status}`);

// B probeert dezelfde bronnaam te "overnemen"
const ingest2 = await fetch(BASE + "/api/ingest", {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-API-Key": bKey },
  body: JSON.stringify({ name: srcName, latitude: 51.0, longitude: 5.0, speedMps: 10, sampledAt: Date.now() }),
});
const ingest2Body = await ingest2.json().catch(() => null);
check(
  "B kan admin-bron NIET overnemen (takeover-fix)",
  ingest2.status === 403,
  `status ${ingest2.status} ${ingest2Body?.error ?? ""}`
);

// --- vehicle-persons + trash cross-user --------------------------------------
const bVp = await api(bCookie, "/api/vehicle-persons", {
  method: "POST",
  body: JSON.stringify({ vehicleId, personId: crypto.randomUUID() }),
});
check("B kan NIET koppelen aan admin-voertuig (vehicle-persons)", bVp.status === 403 || bVp.status === 404, `status ${bVp.status}`);

const bVpDel = await api(
  bCookie,
  `/api/vehicle-persons?vehicleId=${vehicleId}&personId=00000000-0000-0000-0000-000000000001`,
  { method: "DELETE" }
);
check("B kan NIET ontkoppelen van admin-voertuig (vehicle-persons)", bVpDel.status === 403, `status ${bVpDel.status}`);

const bTrash = await api(bCookie, "/api/trash?type=vehicles");
check(
  "B ziet admin-voertuigen NIET in prullenbak",
  bTrash.status === 200 && !(bTrash.body?.items ?? []).some((i) => i.id === vehicleId),
  `${(bTrash.body?.items ?? []).length} items zichtbaar`
);

// --- B10: routes/locaties toegangscontrole ----------------------------------
const routeRes = await api(adminCookie, "/api/routes", {
  method: "POST",
  body: JSON.stringify({
    name: `AuthZ Route ${SUFFIX}`,
    points: [{ name: "Punt 1", latitude: 52.1, longitude: 6.1 }],
  }),
});
check("admin maakt route", routeRes.status === 201, `status ${routeRes.status}`);
const routeId = routeRes.body?.id;

if (routeId) {
  const bGetRoute = await api(bCookie, `/api/routes/${routeId}`);
  check("B krijgt GEEN toegang tot admin-route (GET)", bGetRoute.status === 403, `status ${bGetRoute.status}`);

  const bPatchRoute = await api(bCookie, `/api/routes/${routeId}`, {
    method: "PATCH",
    body: JSON.stringify({ name: "gekapt" }),
  });
  check("B kan admin-route NIET bewerken", bPatchRoute.status === 403, `status ${bPatchRoute.status}`);

  const bDelRoute = await api(bCookie, `/api/routes/${routeId}`, { method: "DELETE" });
  check("B kan admin-route NIET verwijderen", bDelRoute.status === 403, `status ${bDelRoute.status}`);

  const bDupRoute = await api(bCookie, `/api/routes/${routeId}/duplicate`, { method: "POST" });
  check("B kan admin-route NIET dupliceren", bDupRoute.status === 403, `status ${bDupRoute.status}`);

  const bRoutes = await api(bCookie, "/api/routes");
  check(
    "B ziet admin-route NIET in lijst",
    bRoutes.status === 200 && !(bRoutes.body?.routes ?? []).some((r) => r.id === routeId),
    `${(bRoutes.body?.routes ?? []).length} routes zichtbaar`
  );
}

const locRes = await api(adminCookie, "/api/locations", {
  method: "POST",
  body: JSON.stringify({
    name: `AuthZ Locatie ${SUFFIX}`,
    address: `Teststraat 1 ${SUFFIX}`,
    latitude: 52.2,
    longitude: 6.2,
  }),
});
check("admin maakt locatie", locRes.status === 201, `status ${locRes.status}`);
const locationId = locRes.body?.id;

if (locationId) {
  const bGetLoc = await api(bCookie, `/api/locations/${locationId}`);
  check("B krijgt GEEN toegang tot admin-locatie (GET)", bGetLoc.status === 403, `status ${bGetLoc.status}`);

  const bPatchLoc = await api(bCookie, `/api/locations/${locationId}`, {
    method: "PATCH",
    body: JSON.stringify({ name: "gekaapt" }),
  });
  check("B kan admin-locatie NIET bewerken", bPatchLoc.status === 403, `status ${bPatchLoc.status}`);

  const bDelLoc = await api(bCookie, `/api/locations/${locationId}`, { method: "DELETE" });
  check("B kan admin-locatie NIET verwijderen", bDelLoc.status === 403, `status ${bDelLoc.status}`);

  const bLocs = await api(bCookie, "/api/locations");
  check(
    "B ziet admin-locatie NIET in lijst",
    bLocs.status === 200 && !(bLocs.body?.locations ?? []).some((l) => l.id === locationId),
    `${(bLocs.body?.locations ?? []).length} locaties zichtbaar`
  );
}

// --- B5: ongeldige PATCH-body → 400 (niet 500) ------------------------------
const taskRes = await api(bCookie, "/api/tasks", {
  method: "POST",
  body: JSON.stringify({ title: `AuthZ taak ${SUFFIX}` }),
});
check("B maakt eigen taak", taskRes.status === 200 || taskRes.status === 201, `status ${taskRes.status}`);
const taskId = taskRes.body?.id;

if (taskId) {
  const badTitle = await api(bCookie, `/api/tasks/${taskId}`, {
    method: "PATCH",
    body: JSON.stringify({ title: 123 }),
  });
  check("PATCH met title:123 → 400 (niet 500)", badTitle.status === 400, `status ${badTitle.status}`);

  const badPriority = await api(bCookie, `/api/tasks/${taskId}`, {
    method: "PATCH",
    body: JSON.stringify({ priority: "banana" }),
  });
  check("PATCH met priority:banana → 400", badPriority.status === 400, `status ${badPriority.status}`);

  const emptyBody = await api(bCookie, `/api/tasks/${taskId}`, {
    method: "PATCH",
    body: JSON.stringify({}),
  });
  check("PATCH met lege body → 400", emptyBody.status === 400, `status ${emptyBody.status}`);

  const badAssignee = await api(bCookie, `/api/tasks/${taskId}`, {
    method: "PATCH",
    body: JSON.stringify({ assigneeId: "11111111-1111-1111-1111-111111111111" }),
  });
  check("PATCH met niet-bestaande assignee → 400", badAssignee.status === 400, `status ${badAssignee.status}`);
}

// --- B9: vehicleId-update zonder action omzeilt "één apparaat per voertuig" -
if (deviceId && vehicleId) {
  const linkFirst = await api(adminCookie, `/api/devices/${deviceId}`, {
    method: "PATCH",
    body: JSON.stringify({ action: "assign", vehicleId }),
  });
  check("admin koppelt apparaat 1 aan voertuig", linkFirst.status === 200, `status ${linkFirst.status}`);

  const dev2 = await api(adminCookie, "/api/devices", {
    method: "POST",
    body: JSON.stringify({ imei: `868619${String(SUFFIX).slice(-9)}`, label: `AuthZ Device 2 ${SUFFIX}` }),
  });
  const deviceId2 = dev2.body?.id;
  if (deviceId2) {
    // Zonder `action` (default "update") — dit pad omzeilde voorheen de controles.
    const bypass = await api(adminCookie, `/api/devices/${deviceId2}`, {
      method: "PATCH",
      body: JSON.stringify({ vehicleId }),
    });
    check(
      "tweede apparaat kan voertuig NIET overnemen via update-pad (B9)",
      bypass.status === 409,
      `status ${bypass.status}`
    );
    await api(adminCookie, `/api/devices/${deviceId2}`, { method: "DELETE" });
    await api(
      adminCookie,
      `/api/devices/${deviceId2}?permanent=true&confirm=true`,
      { method: "DELETE" }
    ).catch(() => {});
  }
  // loskoppelen voor de opruiming
  await api(adminCookie, `/api/devices/${deviceId}`, {
    method: "PATCH",
    body: JSON.stringify({ action: "assign", vehicleId: null }),
  });
}

// --- B2: overview-tellingen zijn tenant-scoped ------------------------------
if (taskId) {
  // Admin maakt een extra open taak; die mag NIET in B's telling zitten.
  const adminTask = await api(adminCookie, "/api/tasks", {
    method: "POST",
    body: JSON.stringify({ title: `AuthZ admin-taak ${SUFFIX}` }),
  });
  const adminOverview = await api(adminCookie, "/api/overview");
  const bOverview = await api(bCookie, "/api/overview");
  check(
    "B's openTasks telt niet de taken van anderen (B2)",
    bOverview.status === 200 &&
      (bOverview.body?.openTasks ?? -1) === 1 &&
      (adminOverview.body?.openTasks ?? 0) >= 2,
    `B openTasks=${bOverview.body?.openTasks} (verwacht 1 = eigen taak), admin openTasks=${adminOverview.body?.openTasks} (verwacht >=2)`
  );
  if (adminTask.body?.id) {
    await prisma.task.deleteMany({ where: { id: adminTask.body.id } }).catch(() => {});
  }
}

// --- opruimen ----------------------------------------------------------------
if (deviceId) await api(adminCookie, `/api/devices/${deviceId}`, { method: "DELETE" });
// Eerst soft delete (admin), dan definitief: permanent vereist een record uit
// de prullenbak + confirm=true (409 anders); zonder dit bleef het testvoertuig
// ongemerkt staan (audit T2).
if (vehicleId) {
  await api(adminCookie, `/api/vehicles/${vehicleId}`, { method: "DELETE" });
  await api(adminCookie, `/api/vehicles/${vehicleId}?permanent=true&confirm=true`, { method: "DELETE" });
}
await prisma.ingestSource.deleteMany({ where: { name: srcName } }).catch(() => {});
if (routeId) await prisma.route.deleteMany({ where: { id: routeId } }).catch(() => {});
if (locationId) await prisma.managedLocation.deleteMany({ where: { id: locationId } }).catch(() => {});
if (taskId) await prisma.task.deleteMany({ where: { id: taskId } }).catch(() => {});
await prisma.apiKey.deleteMany({ where: { userId: userB.id } }).catch(() => {});
if (adminKey) {
  const adminUser = await prisma.user.findFirst({ where: { username: "admin" } });
  await prisma.apiKey.deleteMany({ where: { label: `AuthZ admin key ${SUFFIX}` } }).catch(() => {});
  void adminUser;
}
await prisma.user.delete({ where: { id: userB.id } }).catch(() => {});

console.log(results.join("\n"));
console.log(failures === 0 ? "\nAUTZ-TESTS GESLAAGD" : `\n${failures} AUTZ-TESTS MISLUKT`);
await prisma.$disconnect();
process.exit(failures === 0 ? 0 : 1);
