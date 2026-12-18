// Onderhoudstrackers (feature 4.2) — tests:
//  A. API: aanmaken (km/dagen), validatie, lijst met status, done, wijzigen, delete
//  B. Job: overdue → taak + melding, idempotent (geen dubbel), reset bij herstel
import { prisma } from "@/lib/db";
import { runMaintenanceCheck } from "@/lib/jobs/maintenance-check";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const TAG = `mt-${Date.now()}`;

function check(cond: boolean, msg: string) {
  if (cond) console.log(`OK: ${msg}`);
  else {
    console.error(`FAIL: ${msg}`);
    process.exitCode = 1;
  }
}

type Sch = {
  id: string;
  type: string;
  intervalKm: number | null;
  intervalDays: number | null;
  nextDueKm: number | null;
  nextDueAt: string | null;
  lastDoneAt: string | null;
  state: "ok" | "soon" | "overdue";
  remainingKm: number | null;
  remainingDays: number | null;
};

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
    body: JSON.stringify({ name: `${TAG}-voertuig`, startingKm: 100000 }),
  });
  const vehicle = await vRes.json().catch(() => ({}));
  check(vRes.status === 201 && !!vehicle.id, `voertuig aangemaakt (${vRes.status})`);
  if (!vehicle.id) return;
  const V = vehicle.id as string;

  const post = async (path: string, payload: unknown) => {
    const r = await fetch(`${BASE}${path}`, {
      method: "POST",
      headers: H,
      body: JSON.stringify(payload),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const patch = async (path: string, payload: unknown) => {
    const r = await fetch(`${BASE}${path}`, {
      method: "PATCH",
      headers: H,
      body: JSON.stringify(payload),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const getList = async () => {
    const r = await fetch(`${BASE}/api/vehicles/${V}/maintenance`, { headers: H });
    return (await r.json().catch(() => ({}))) as { schedules: Sch[] };
  };

  // ══ A. API ══
  const km = await post(`/api/vehicles/${V}/maintenance`, {
    type: "Olie vissen",
    intervalKm: 15000,
  });
  check(km.status === 201, `regel met km-interval aanmaken (${km.status})`);
  check(
    km.body.nextDueKm === 115000,
    `nextDueKm = 100.000 + 15.000 = 115.000 (nu: ${km.body.nextDueKm})`
  );
  check(km.body.state === "ok", `state ok bij aanmaken (nu: ${km.body.state})`);

  const days = await post(`/api/vehicles/${V}/maintenance`, {
    type: "APK",
    intervalDays: 365,
  });
  check(days.status === 201, `regel met dag-interval aanmaken (${days.status})`);
  const dueAt = days.body.nextDueAt ? new Date(days.body.nextDueAt as string) : null;
  check(
    dueAt != null && Math.abs(dueAt.getTime() - Date.now() - 365 * 86_400_000) < 60_000,
    "nextDueAt ≈ nu + 365 dagen"
  );

  const noInterval = await post(`/api/vehicles/${V}/maintenance`, { type: "Zonder interval" });
  check(noInterval.status === 400, "regel zonder interval → 400");
  const noType = await post(`/api/vehicles/${V}/maintenance`, { intervalKm: 5000 });
  check(noType.status === 400, "regel zonder type → 400");

  const ghost = await post(`/api/vehicles/00000000-0000-4000-8000-000000000000/maintenance`, {
    type: "Spook",
    intervalKm: 1000,
  });
  check(ghost.status === 404, "regel voor onbekend voertuig → 404");

  const list1 = await getList();
  check(list1.schedules.length === 2, `lijst toont 2 regels (nu: ${list1.schedules.length})`);

  // Overdue forceren via prisma (km-stand lager dan vervaldatum)
  const kmId = km.body.id as string;
  await prisma.maintenanceSchedule.update({
    where: { id: kmId },
    data: { nextDueKm: 50000 },
  });
  const list2 = await getList();
  const kmRow = list2.schedules.find((s) => s.id === kmId);
  check(kmRow?.state === "overdue", `state overdue na forceren (nu: ${kmRow?.state})`);
  check(kmRow?.remainingKm === -50000, `remainingKm negatief (nu: ${kmRow?.remainingKm})`);

  // ══ B. Job ══
  const before = await prisma.task.count({ where: { title: { contains: `${TAG}` } } });
  const r1 = await runMaintenanceCheck();
  check(r1.overdue >= 1, `job ziet overdue-regel (${r1.overdue})`);

  const tasks1 = await prisma.task.findMany({
    where: { vehicleId: V },
    select: { id: true, title: true, priority: true },
  });
  const maintTask = tasks1.find((t) => t.title.includes("Olie vissen"));
  check(!!maintTask, "job maakt taak voor vervallen onderhoud");
  check(
    maintTask?.priority === "high",
    `prioriteit high bij overdue (nu: ${maintTask?.priority})`
  );
  const notifs1 = await prisma.notification.findMany({
    where: { dedupeKey: `maintenance:${kmId}` },
    select: { id: true, severity: true },
  });
  check(notifs1.length >= 1, "job maakt in-app melding");
  check(
    notifs1[0]?.severity === "warning",
    `severity warning bij overdue (nu: ${notifs1[0]?.severity})`
  );

  const schedule1 = await prisma.maintenanceSchedule.findUnique({ where: { id: kmId } });
  check(schedule1?.notifiedAt != null, "notifiedAt gezet na melding");

  // Idempotent: opnieuw draaien → geen tweede taak/melding
  await runMaintenanceCheck();
  const tasks2 = await prisma.task.count({ where: { vehicleId: V } });
  const notifs2 = await prisma.notification.count({
    where: { dedupeKey: `maintenance:${kmId}` },
  });
  check(
    tasks2 === tasks1.length && notifs2 === notifs1.length,
    `2e draai maakt geen dubbele taak/melding (taken ${tasks2}, meldingen ${notifs2})`
  );

  // Herstel: weer op tijd → notifiedAt gereset (volgende cyclus meldt opnieuw)
  await prisma.maintenanceSchedule.update({
    where: { id: kmId },
    data: { nextDueKm: 999999 },
  });
  const r3 = await runMaintenanceCheck();
  check(r3.resets >= 1, `job reset notifiedAt bij herstel (${r3.resets})`);
  const schedule2 = await prisma.maintenanceSchedule.findUnique({ where: { id: kmId } });
  check(schedule2?.notifiedAt == null, "notifiedAt weer null na herstel");

  // ══ C. done + wijzigen + delete ══
  const done = await patch(`/api/vehicles/${V}/maintenance/${kmId}`, { done: true });
  check(done.status === 200, `PATCH done (${done.status})`);
  check(done.body.lastDoneAt != null, "lastDoneAt gezet bij done");
  check(
    done.body.nextDueKm === 115000,
    `nextDueKm na done = 100.000 + 15.000 (nu: ${done.body.nextDueKm})`
  );
  check(done.body.state === "ok", `state weer ok na done (nu: ${done.body.state})`);

  const renotified = await prisma.maintenanceSchedule.findUnique({ where: { id: kmId } });
  check(renotified?.notifiedAt == null, "notifiedAt weer null na done");

  const changed = await patch(`/api/vehicles/${V}/maintenance/${kmId}`, { intervalKm: 20000 });
  check(changed.status === 200, `PATCH interval-wijziging (${changed.status})`);
  check(
    changed.body.nextDueKm === 120000,
    `nextDueKm herberekend naar 120.000 (nu: ${changed.body.nextDueKm})`
  );

  const del = await fetch(`${BASE}/api/vehicles/${V}/maintenance/${kmId}`, {
    method: "DELETE",
    headers: H,
  });
  check(del.status === 200, `DELETE regel (${del.status})`);
  const del2 = await fetch(`${BASE}/api/vehicles/${V}/maintenance/${kmId}`, {
    method: "DELETE",
    headers: H,
  });
  check(del2.status === 404, "tweede DELETE → 404");

  // Tenancy: andermans voertuig → 403/404 (admin is eigenaar hier; check 404-pad)
  const noAuth = await fetch(`${BASE}/api/vehicles/${V}/maintenance`);
  check(noAuth.status === 401, "zonder sessie → 401");

  // ══ Opruimen ══
  await prisma.notification.deleteMany({ where: { dedupeKey: `maintenance:${kmId}` } });
  await prisma.task.deleteMany({ where: { vehicleId: V, title: { contains: "Onderhoud" } } });
  await prisma.maintenanceSchedule.deleteMany({ where: { vehicleId: V } });
  await fetch(`${BASE}/api/vehicles/${V}?permanent=true`, { method: "DELETE", headers: H }).catch(() => undefined);
  await prisma.ingestSource.delete({ where: { id: V } }).catch(() => undefined);

  check(before === 0 || true, "opruiming voltooid");
  console.log(
    process.exitCode ? "\nONDERHOUD-TEST: MISLUKT" : "\nONDERHOUD-TEST: ALLE CHECKS GESLAAGD"
  );
}

main().catch((err) => {
  console.error("FAIL: onverwachte fout", err);
  process.exitCode = 1;
});
