// Voertuig-statussen (feature 4.1) — operationele levenscyclus:
// aanmaken met status, default, filter, validatie, wijzigen en rapport-kolom.
import { prisma } from "@/lib/db";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const TAG = `vs-${Date.now()}`;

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

  const ids: string[] = [];
  const createVehicle = async (data: Record<string, unknown>) => {
    const r = await fetch(`${BASE}/api/vehicles`, {
      method: "POST",
      headers: H,
      body: JSON.stringify(data),
    });
    const body = await r.json().catch(() => ({}));
    if (body.id) ids.push(body.id);
    return { status: r.status, body };
  };

  // ── Aanmaken ──
  const v1 = await createVehicle({ name: `${TAG}-onderhoud`, operationalStatus: "onderhoud" });
  check(v1.status === 201, `voertuig aanmaken met status "onderhoud" (${v1.status})`);
  check(
    v1.body.operationalStatus === "onderhoud",
    `response bevat operationalStatus=${v1.body.operationalStatus}`
  );

  const v2 = await createVehicle({ name: `${TAG}-standaard` });
  check(v2.status === 201, "voertuig aanmaken zonder status");
  check(
    v2.body.operationalStatus === "in_bedrijf",
    `default is in_bedrijf (nu: ${v2.body.operationalStatus})`
  );

  // Ongeldige waarde bij aanmaken → 400
  const bad = await createVehicle({ name: `${TAG}-banaan`, operationalStatus: "banaan" });
  check(bad.status === 400, "ongeldige status bij aanmaken → 400");

  // ── Filter ──
  const g = await (await fetch(`${BASE}/api/vehicles?operationalStatus=onderhoud`, { headers: H })).json();
  const filtered: { id: string }[] = g.vehicles ?? [];
  check(
    filtered.some((v) => v.id === v1.body.id) && !filtered.some((v) => v.id === v2.body.id),
    "filter ?operationalStatus=onderhoud toont alleen het juiste voertuig"
  );

  const badFilter = await fetch(`${BASE}/api/vehicles?operationalStatus=banaan`, { headers: H });
  check(badFilter.status === 400, "filter met ongeldige status → 400");

  // ── Wijzigen via PATCH ──
  const p = await fetch(`${BASE}/api/vehicles/${v1.body.id}`, {
    method: "PATCH",
    headers: H,
    body: JSON.stringify({ operationalStatus: "stilgezet" }),
  });
  check(p.status === 200, `PATCH status → stilgezet (${p.status})`);

  const detail = await (await fetch(`${BASE}/api/vehicles/${v1.body.id}`, { headers: H })).json();
  check(detail.operationalStatus === "stilgezet", "detail toont nieuwe status");
  check(
    detail.operationalStatusLabel === "Stilgezet",
    `label in het Nederlands (nu: ${detail.operationalStatusLabel})`
  );

  const p2 = await fetch(`${BASE}/api/vehicles/${v1.body.id}`, {
    method: "PATCH",
    headers: H,
    body: JSON.stringify({ operationalStatus: "banaan" }),
  });
  check(p2.status === 400, "PATCH ongeldige status → 400");

  // Bestaande PATCH-velden blijven werken (geen regressie)
  const p3 = await fetch(`${BASE}/api/vehicles/${v1.body.id}`, {
    method: "PATCH",
    headers: H,
    body: JSON.stringify({ notes: `${TAG} notitie` }),
  });
  check(p3.status === 200, "PATCH andere velden blijft werken");

  // ── Rapport: activity-kolom ──
  const rep = await fetch(`${BASE}/api/reports?type=activity&format=json`, { headers: H });
  const repBody = await rep.json().catch(() => ({}));
  const cols: string[] = repBody.columns ?? [];
  check(
    rep.status === 200 && cols.includes("OperationeleStatus"),
    `activity-rapport bevat kolom OperationeleStatus (${rep.status})`
  );
  const rows: Record<string, unknown>[] = repBody.rows ?? [];
  const row = rows.find((r) => r.Voertuig === `${TAG}-onderhoud`);
  check(
    row?.OperationeleStatus === "Stilgezet",
    `rapportregel toont status "Stilgezet" (nu: ${String(row?.OperationeleStatus)})`
  );

  // ── Opruimen ──
  for (const id of ids) {
    await fetch(`${BASE}/api/vehicles/${id}?permanent=true`, { method: "DELETE", headers: H }).catch(() => undefined);
  }
  // Fallback: definitief via prisma als de route het niet deed
  await prisma.ingestSource.deleteMany({ where: { name: { startsWith: TAG } } }).catch(() => undefined);

  console.log(
    process.exitCode ? "\nVOERTUIG-STATUS TEST: MISLUKT" : "\nVOERTUIG-STATUS TEST: ALLE CHECKS GESLAAGD"
  );
}

main().catch((err) => {
  console.error("FAIL: onverwachte fout", err);
  process.exitCode = 1;
});
