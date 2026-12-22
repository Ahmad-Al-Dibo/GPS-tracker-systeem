// E2E-test voor geschiedenisweergaven (/api/history-views) + trail-datums.
//
// Vereist: server draait op BASE_URL (default http://localhost:3000).
//
// Gedekte gevallen:
//   1  trail ?from/?to filtert op tijdsvenster
//   2  history-views: opslaan (met categorie) -> lijst -> toepassen -> verwijderen
//   3  tenancy: onbekend/ander voertuig -> 404; ongeldig tijdsvenster -> 400
//
//   node scripts/test-history.mjs
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const adminEmail = process.env.ADMIN_EMAIL ?? "admin@gps.local";
const adminPass = process.env.ADMIN_PASSWORD ?? "Admin123!";

let failures = 0;
let checks = 0;
function check(name, ok, detail = "") {
  checks++;
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${detail ? " - " + detail : ""}`);
  if (!ok) failures++;
}

async function main() {
  const loginRes = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: adminEmail, password: adminPass }),
  });
  if (!loginRes.ok) throw new Error(`login faalde: ${loginRes.status}`);
  const cookie = loginRes.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const H = { Cookie: cookie, "Content-Type": "application/json" };

  // Testvoertuig + twee GPS-punten in verschillende vensters
  const stamp = Date.now();
  const veh = await (await fetch(`${BASE}/api/vehicles`, {
    method: "POST",
    headers: H,
    body: JSON.stringify({ name: `history-test-${stamp}`, licensePlate: `HST-${stamp % 10000}` }),
  })).json();
  const keyRes = await (await fetch(`${BASE}/api/keys`, {
    method: "POST", headers: H, body: JSON.stringify({ label: `hist-test-${stamp}` }),
  })).json();
  const apiKey = keyRes.key ?? keyRes.raw ?? keyRes.apiKey;

  const oldTs = new Date(Date.now() - 3 * 60 * 60_000).toISOString(); // 3 uur geleden
  const newTs = new Date().toISOString(); // nu
  for (const [i, ts] of [oldTs, newTs].entries()) {
    await fetch(`${BASE}/api/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
      body: JSON.stringify({ name: veh.name, latitude: 52.1 + i * 0.01, longitude: 6.8 + i * 0.01, speedMps: 5, sampledAt: ts }),
    });
  }

  // 1) trail met tijdsvenster
  {
    const from = new Date(Date.now() - 60 * 60_000).toISOString(); // laatste uur
    const res = await fetch(`${BASE}/api/ingest/sources/${encodeURIComponent(veh.name)}?from=${encodeURIComponent(from)}&limit=100`, { headers: H });
    const d = await res.json();
    check("trail ?from filtert (alleen recente punt)", res.ok && d.trail?.length === 1, `punten=${d.trail?.length}`);
  }
  {
    const res = await fetch(`${BASE}/api/ingest/sources/${encodeURIComponent(veh.name)}?limit=100`, { headers: H });
    const d = await res.json();
    check("trail zonder filter toont beide punten", res.ok && d.trail?.length === 2, `punten=${d.trail?.length}`);
  }

  // 2) categorie + weergave opslaan
  const catRes = await fetch(`${BASE}/api/categories`, {
    method: "POST", headers: H,
    body: JSON.stringify({ scope: "history", name: `Testcat-${stamp}` }),
  });
  const cat = (await catRes.json()).category;
  check("categorie (scope=history) aanmaken", catRes.status === 201 && !!cat?.id);

  let viewId = null;
  {
    const res = await fetch(`${BASE}/api/history-views`, {
      method: "POST", headers: H,
      body: JSON.stringify({
        name: "Ochtendrit",
        vehicleId: veh.id,
        categoryId: cat?.id ?? null,
        fromTime: oldTs,
        toTime: newTs,
      }),
    });
    const d = await res.json();
    viewId = d.view?.id ?? null;
    check("weergave opslaan -> 201 + categorie gekoppeld", res.status === 201 && d.view?.categoryId === (cat?.id ?? null), `id=${viewId ?? "-"}`);
  }

  {
    const res = await fetch(`${BASE}/api/history-views`, { headers: H });
    const d = await res.json();
    check("lijst toont de weergave", res.ok && (d.views ?? []).some((v) => v.id === viewId));
    const res2 = await fetch(`${BASE}/api/history-views?categoryId=${cat.id}`, { headers: H });
    const d2 = await res2.json();
    check("filter op categorie werkt", res2.ok && d2.views?.length === 1, `views=${d2.views?.length}`);
  }

  // 3) foutpaden
  {
    const res = await fetch(`${BASE}/api/history-views`, {
      method: "POST", headers: H,
      body: JSON.stringify({ name: "Kapot", vehicleId: veh.id, fromTime: newTs, toTime: oldTs }),
    });
    check("omgekeerd tijdsvenster -> 400", res.status === 400, `status=${res.status}`);
    await res.text().catch(() => {});

    const res2 = await fetch(`${BASE}/api/history-views`, {
      method: "POST", headers: H,
      body: JSON.stringify({ name: "Bestaatniet", vehicleId: "00000000-0000-0000-0000-000000000000", fromTime: oldTs, toTime: newTs }),
    });
    check("onbekend voertuig -> 404", res2.status === 404, `status=${res2.status}`);
    await res2.text().catch(() => {});
  }

  // verwijderen + opruimen
  {
    const res = await fetch(`${BASE}/api/history-views?id=${viewId}`, { method: "DELETE", headers: H });
    check("weergave verwijderen -> 200", res.status === 200, `status=${res.status}`);
    const res2 = await fetch(`${BASE}/api/history-views`, { headers: H });
    const d2 = await res2.json();
    check("na verwijderen weg uit lijst", !(d2.views ?? []).some((v) => v.id === viewId));
  }

  await fetch(`${BASE}/api/vehicles/${veh.id}`, { method: "DELETE", headers: H }).catch(() => {});
  await fetch(`${BASE}/api/vehicles/${veh.id}?permanent=true&confirm=true`, { method: "DELETE", headers: H }).catch(() => {});

  console.log(`\nGeschiedenis-tests: ${checks - failures}/${checks} geslaagd`);
  return failures === 0;
}

main()
  .then((ok) => process.exit(ok ? 0 : 1))
  .catch((err) => {
    console.error("TEST CRASH:", err.message);
    process.exit(1);
  });
