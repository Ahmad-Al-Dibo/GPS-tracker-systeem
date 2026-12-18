// Rapportplanning (feature 4.10) — tests:
//  A. Planning-CRUD (validatie, tenancy-basis, toggle, delete)
//  B. Job: vast uur bereikt → CSV genereren + opslaan als document + lastRunAt
//     (idempotent per dag), niet-rijpe plannen blijven staan
//  C. Rapport-refactor: buildReport() werkt onafhankelijk van de route
import { prisma } from "@/lib/db";
import { runReportDispatch } from "@/lib/jobs/report-dispatch";
import { buildReport, toCsv, REPORT_TYPES } from "@/lib/reports";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const TAG = `rp-${Date.now()}`;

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

  // ══ A. CRUD ══
  const list0 = await req("/api/reports/schedules", "GET");
  check(list0.status === 200, `GET schedules (${list0.status})`);
  check(
    Array.isArray(list0.body.availableTypes) &&
      list0.body.availableTypes.length === REPORT_TYPES.length,
    `availableTypes bevat alle ${REPORT_TYPES.length} rapporttypes`
  );

  const created = await req("/api/reports/schedules", "POST", {
    name: `${TAG} wekelijks`,
    type: "distances",
    weekdays: [1, 2, 3, 4, 5],
    time: "17:00",
    recipients: ["baas@voorbeeld.nl"],
    periodDays: 7,
  });
  check(created.status === 201, `plan aanmaken (${created.status})`);
  const planId = created.body.id as string | undefined;
  check(!!planId, "plan heeft een id");
  if (!planId) return;
  check(
    created.body.lastRunAt === null,
    "nieuw plan heeft nog geen lastRunAt"
  );

  const badType = await req("/api/reports/schedules", "POST", {
    type: "banana",
    weekdays: [1],
    time: "17:00",
    recipients: [],
  });
  check(badType.status === 400, "onbekend rapporttype → 400");
  const badTime = await req("/api/reports/schedules", "POST", {
    type: "distances",
    weekdays: [1],
    time: "17u00",
    recipients: [],
  });
  check(badTime.status === 400, "onjuiste tijd → 400");
  const badMail = await req("/api/reports/schedules", "POST", {
    type: "distances",
    weekdays: [1],
    time: "17:00",
    recipients: ["geen-email"],
  });
  check(badMail.status === 400, "ongeldig e-mailadres → 400");
  const noDays = await req("/api/reports/schedules", "POST", {
    type: "distances",
    weekdays: [],
    time: "17:00",
    recipients: [],
  });
  check(noDays.status === 400, "geen geselecteerde dagen → 400");

  // ══ B. Job ══
  // Plan dat nú rijp is: vandaag (alle dagen), tijd00:00.
  const due = await req("/api/reports/schedules", "POST", {
    name: `${TAG} nu-rijp`,
    type: "activity",
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    time: "00:00",
    recipients: [],
    periodDays: 7,
  });
  check(due.status === 201, `rijp plan aangemaakt (${due.status})`);
  const dueId = due.body.id as string;

  // Plan dat NIET rijp is: elke dag behalve vandaag (zelfde timezone-berekening
  // als de job: Europe/Amsterdam).
  const WD_MAP: Record<string, number> = {
    Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
  };
  const wdStr = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Amsterdam",
    weekday: "short",
  }).format(new Date());
  const todayIdx = WD_MAP[wdStr] ?? 0;
  const otherDays = [0, 1, 2, 3, 4, 5, 6].filter((d) => d !== todayIdx);
  const notDue = await req("/api/reports/schedules", "POST", {
    name: `${TAG} niet-rijp`,
    type: "distances",
    weekdays: otherDays.length > 0 ? otherDays : [0],
    time: "00:00",
    recipients: [],
  });
  check(notDue.status === 201, `niet-rijp plan aangemaakt (${notDue.status})`);
  const notDueId = notDue.body.id as string;

  const r1 = await runReportDispatch();
  check(r1.generated >= 1, `job genereert rijp plan (${r1.generated})`);

  const dueRow = await prisma.reportSchedule.findUnique({ where: { id: dueId } });
  check(dueRow?.lastRunAt != null, "lastRunAt gezet na uitvoering");

  const docs = await prisma.document.findMany({
    where: { entityType: "report", entityId: dueId },
  });
  check(docs.length >= 1, `CSV-document opgeslagen (${docs.length})`);
  check(
    docs[0]?.originalName.includes("rapport-activity") &&
      docs[0]?.mimeType === "text/csv",
    `document-metadata klopt (naam: ${docs[0]?.originalName}, mime: ${docs[0]?.mimeType})`
  );
  check(
    (docs[0]?.sizeBytes ?? 0) > 0,
    `CSV heeft inhoud (${docs[0]?.sizeBytes} bytes)`
  );

  // Idempotent: tweede draai → geen tweede uitvoering vandaag
  const docsBefore = docs.length;
  const r2 = await runReportDispatch();
  const docsAfter = await prisma.document.count({
    where: { entityType: "report", entityId: dueId },
  });
  check(
    docsAfter === docsBefore && r2.generated === 0,
    `2e draai vandaag genereert niets meer (documenten: ${docsAfter})`
  );

  // Niet-rijp plan onaangeroerd
  const notDueRow = await prisma.reportSchedule.findUnique({
    where: { id: notDueId },
  });
  check(notDueRow?.lastRunAt == null, "niet-rijp plan niet uitgevoerd");

  // Uploads-GET toont de historie (zoals de UI die ophaalt)
  const hist = await req(
    `/api/uploads?entityType=report&entityId=${dueId}&kind=document`,
    "GET"
  );
  check(
    hist.status === 200 && (hist.body.documents ?? []).length >= 1,
    `historie-GET toont opgeslagen rapporten (${(hist.body.documents ?? []).length})`
  );

  // ══ C. Rapport-refactor (lib) ══
  const admin = await prisma.user.findUnique({
    where: { email: "admin@gps.local" },
    select: { id: true, role: true },
  });
  const built = await buildReport("distances", {
    requester: { id: admin!.id, role: admin!.role },
  });
  check(
    built.title === "Kilometerstanden" && built.columns.includes("HuidigeKm"),
    `buildReport bouwt distances (titel: ${built.title})`
  );
  const csv = toCsv(built.columns, built.rows);
  check(
    csv.startsWith("\uFEFF") && csv.includes(";"),
    `toCsv levert CSV met BOM + scheidingsteken (${csv.length} bytes)`
  );
  let threw = false;
  try {
    await buildReport("banana", { requester: { id: admin!.id, role: "admin" } });
  } catch {
    threw = true;
  }
  check(threw, "buildReport gooit bij onbekend type");

  // Bestaande route blijft werken (refactor-regressie)
  const routeCheck = await fetch(
    `${BASE}/api/reports?type=activity&format=json`,
    { headers: H }
  );
  const routeBody = await routeCheck.json().catch(() => ({}));
  check(
    routeCheck.status === 200 && (routeBody.columns ?? []).includes("OperationeleStatus"),
    `GET /api/reports werkt na refactor (${routeCheck.status})`
  );

  // ══ Toggle + delete ══
  const patched = await req(`/api/reports/schedules/${planId}`, "PATCH", {
    enabled: false,
    time: "18:30",
  });
  check(patched.status === 200, `PATCH plan (${patched.status})`);
  check(
    patched.body.enabled === false && patched.body.time === "18:30",
    "wijzigingen doorgevoerd"
  );

  const ghost = await req(
    "/api/reports/schedules/00000000-0000-4000-8000-000000000000",
    "PATCH",
    { enabled: true }
  );
  check(ghost.status === 404, "PATCH onbekend plan → 404");

  const del = await req(`/api/reports/schedules/${planId}`, "DELETE");
  check(del.status === 200, `DELETE plan (${del.status})`);
  const del2 = await req(`/api/reports/schedules/${planId}`, "DELETE");
  check(del2.status === 404, "tweede DELETE → 404");

  // ══ Opruimen ══
  await prisma.document.deleteMany({
    where: { entityType: "report", entityId: { in: [dueId, notDueId] } },
  });
  await prisma.reportSchedule.deleteMany({
    where: { name: { startsWith: TAG } },
  });
  await prisma.reportSchedule.deleteMany({ where: { id: { in: [dueId, notDueId] } } });

  console.log(
    process.exitCode
      ? "\nRAPPORTPLANNING-TEST: MISLUKT"
      : "\nRAPPORTPLANNING-TEST: ALLE CHECKS GESLAAGD"
  );
}

main().catch((err) => {
  console.error("FAIL: onverwachte fout", err);
  process.exitCode = 1;
});
