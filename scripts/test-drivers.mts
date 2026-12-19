// Chauffierapportages & scorecards (feature 4.5) — tests:
//  A. Koppeling met `since`, scorecard-API (events/taken/score/fleet-rank)
//  B. Rapporttype "drivers"
//  C. Score-formule en periodfiltering
import { prisma } from "@/lib/db";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const TAG = `dr-${Date.now()}`;
const MAIL = `${TAG}@voorbeeld.nl`;

function check(cond: boolean, msg: string) {
  if (cond) console.log(`OK: ${msg}`);
  else {
    console.error(`FAIL: ${msg}`);
    process.exitCode = 1;
  }
}

type Card = {
  person: { id: string; name: string };
  vehicles: { id: string; name: string; since: string | null }[];
  events: { total: number; speeding: number; geofence: number; other: number };
  tasks: { assigned: number; done: number; overdue: number; open: number };
  distanceKm: number | null;
  score: number;
  breakdown: { label: string; delta: number }[];
  fleetRank: { rank: number; total: number } | null;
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

  const req = async (path: string, method: string, payload?: unknown) => {
    const r = await fetch(`${BASE}${path}`, {
      method,
      headers: H,
      ...(payload !== undefined ? { body: JSON.stringify(payload) } : {}),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  // ── Fixtures ──
  const pRes = await req("/api/persons", "POST", {
    name: `${TAG} Chauffeur`,
    email: MAIL,
  });
  check(pRes.status === 201, `persoon aangemaakt (${pRes.status})`);
  const personId = (pRes.body as { id?: string }).id;
  if (!personId) return;

  // Gebruiker met hetzelfde e-mail → taakmatching
  const user = await prisma.user.create({
    data: {
      email: MAIL,
      username: `${TAG}-user`,
      passwordHash: "x-not-a-real-hash",
      role: "user",
      isActive: true,
    },
  });

  const vRes = await req("/api/vehicles", "POST", { name: `${TAG}-voertuig` });
  const vehicleId = (vRes.body as { id?: string }).id;
  check(vRes.status === 201 && !!vehicleId, `voertuig aangemaakt (${vRes.status})`);
  if (!vehicleId) return;

  // ══ A. Koppeling met since ══
  const link = await req("/api/vehicle-persons", "POST", { vehicleId, personId });
  check(link.status === 201, `koppeling aangemaakt (${link.status})`);
  const linkRow = await prisma.vehiclePerson.findUnique({
    where: { vehicleId_personId: { vehicleId, personId } },
  });
  check(linkRow?.since != null, "since gezet bij koppelen");

  // Drie regels: snelheid, geofence (via geofenceId) en "overig"
  const geo = await prisma.geofence.create({
    data: {
      name: `${TAG} zone`,
      coordinates: "[[52.2,6.9],[52.3,6.9],[52.3,7.0],[52.2,7.0]]",
    },
  });
  const mkRule = async (name: string, extra: Record<string, unknown>, conditions: Record<string, unknown>[] = []) => {
    const r = await req("/api/rules", "POST", {
      name,
      severity: "warning",
      conditions,
      ...extra,
    });
    if (!r.body.id) console.log(`DEBUG regel "${name}" → ${r.status}: ${JSON.stringify(r.body)}`);
    return (r.body as { id?: string }).id as string | undefined;
  };
  const speedRule = await mkRule(`${TAG} snel`, {}, [
    { field: "speed_kmh", operator: "gt", value1: 80, value2: null },
  ]);
  const geoRule = await mkRule(`${TAG} zone`, { geofenceId: geo.id });
  const otherRule = await mkRule(`${TAG} overig`, {}, [
    { field: "hour_of_day", operator: "between", value1: 0, value2: 23 },
  ]);
  check(!!speedRule && !!geoRule && !!otherRule, "drie regels aangemaakt");

  // Events — ná het koppelingsmoment (toerekening vanaf `since`), vers genomen
  const start = new Date();
  for (const ruleId of [speedRule, geoRule, otherRule]) {
    await prisma.event.create({
      data: {
        vehicleId,
        ruleId: ruleId!,
        ruleVersion: 1,
        severity: "warning",
        status: "resolved",
        startTime: start,
        endTime: new Date(),
      },
    });
  }

  // Taken: één klaar, één over tijd (toegewezen aan de user met hetzelfde e-mail)
  await prisma.task.create({
    data: {
      title: `${TAG} taak klaar`,
      status: "done",
      assigneeId: user.id,
      creatorId: user.id,
      completedAt: new Date(),
    },
  });
  await prisma.task.create({
    data: {
      title: `${TAG} taak over tijd`,
      status: "open",
      dueDate: new Date(Date.now() - 86_400_000),
      assigneeId: user.id,
      creatorId: user.id,
    },
  });

  // Scorecard ophalen
  const sc = await req(`/api/persons/${personId}/scorecard`, "GET");
  check(sc.status === 200, `scorecard-API (${sc.status})`);
  const card = sc.body as Card;
  check(card.vehicles.length === 1 && card.vehicles[0].name.includes(TAG), "koppeling met voertuig zichtbaar");
  check(card.vehicles[0].since != null, "since terug in scorecard");
  check(card.events.total === 3, `3 events geteld (nu: ${card.events.total})`);
  check(card.events.speeding === 1, `1 snelheidsevent (nu: ${card.events.speeding})`);
  check(card.events.geofence === 1, `1 geofence-event (nu: ${card.events.geofence})`);
  check(card.events.other === 1, `1 overig event (nu: ${card.events.other})`);
  check(card.tasks.assigned === 2, `2 taken toegekend (nu: ${card.tasks.assigned})`);
  check(card.tasks.done === 1, `1 taak klaar (nu: ${card.tasks.done})`);
  check(card.tasks.overdue === 1, `1 taak over tijd (nu: ${card.tasks.overdue})`);
  // Score = 100 − 5(snel) − 3(zone) − 2(overig) − 10(overdue) = 80
  check(card.score === 80, `score 80 (nu: ${card.score})`);
  check(
    card.breakdown.length === 4 && card.breakdown[0].delta === -5,
    `afbreking met4 posten, eerste −5 (${card.breakdown.length} posten)`
  );
  check(
    card.fleetRank != null && card.fleetRank.rank >= 1 && card.fleetRank.total >= card.fleetRank.rank,
    `fleet-rank aanwezig (${card.fleetRank?.rank}/${card.fleetRank?.total})`
  );
  check(card.distanceKm === null, "afstand null tot ritdetectie (4.3)");

  // Periodfiltering: venster in de toekomst → geen events
  const futureFrom = new Date(Date.now() + 86_400_000).toISOString();
  const scFuture = await req(
    `/api/persons/${personId}/scorecard?from=${encodeURIComponent(futureFrom)}`,
    "GET"
  );
  check(
    (scFuture.body as Card).events.total === 0,
    `toekomstvenster telt geen events (nu: ${(scFuture.body as Card).events.total})`
  );

  // Onbekende persoon → 404; zonder sessie → 401
  const ghost = await req(
    "/api/persons/00000000-0000-4000-8000-000000000000/scorecard",
    "GET"
  );
  check(ghost.status === 404, "scorecard onbekende persoon → 404");
  const noAuth = await fetch(`${BASE}/api/persons/${personId}/scorecard`);
  check(noAuth.status === 401, "zonder sessie → 401");

  // ══ B. Rapporttype "drivers" ══
  const rep = await fetch(`${BASE}/api/reports?type=drivers&format=json`, {
    headers: H,
  });
  const repBody = await rep.json().catch(() => ({}));
  check(rep.status === 200, `rapport drivers (${rep.status})`);
  check(
    (repBody.columns ?? []).includes("Score") &&
      (repBody.columns ?? []).includes("FleetRang"),
    "rapport heeft kolommen Score + FleetRang"
  );
  const row = (repBody.rows ?? []).find(
    (r: Record<string, unknown>) => r.Chauffeur === `${TAG} Chauffeur`
  );
  check(!!row, "scorecard-rij in rapport");
  check(
    row?.Score === 80 && row?.Snelheid === 1,
    `rapportregel klopt (Score: ${row?.Score}, Snelheid: ${row?.Snelheid})`
  );

  // ══ Opruimen ══
  await prisma.task.deleteMany({ where: { title: { startsWith: TAG } } });
  await prisma.event.deleteMany({ where: { vehicleId } });
  await prisma.rule.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.geofence.deleteMany({ where: { name: { startsWith: TAG } } });
  await prisma.vehiclePerson.deleteMany({ where: { vehicleId, personId } });
  await req(`/api/persons/${personId}`, "DELETE");
  await prisma.user.delete({ where: { id: user.id } }).catch(() => undefined);
  await req(`/api/vehicles/${vehicleId}?permanent=true`, "DELETE");
  await prisma.ingestSource.delete({ where: { id: vehicleId } }).catch(() => undefined);

  console.log(
    process.exitCode
      ? "\nCHAUFFIER-TEST: MISLUKT"
      : "\nCHAUFFIER-TEST: ALLE CHECKS GESLAAGD"
  );
}

main().catch((err) => {
  console.error("FAIL: onverwachte fout", err);
  process.exitCode = 1;
});
