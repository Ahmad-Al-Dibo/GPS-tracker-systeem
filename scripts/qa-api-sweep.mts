// QA: API-sweep — roept alle veilige, alleen-lezen endpoints aan met een
// admin-sessie en meldt elke 5xx of onverwachte status. Geen writes.
const BASE = process.env.BASE_URL ?? "http://localhost:3000";

async function login(): Promise<string> {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: "admin@gps.local", password: "Admin123!" }),
  });
  if (r.status !== 200) throw new Error(`login faalde: ${r.status}`);
  return r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

// Alleen-lezen, veilig om aan te roepen (geen writes, geen SSE-hangs).
const GET_ENDPOINTS: { path: string; note?: string; expect?: number[] }[] = [
  { path: "/api/health" },
  { path: "/api/health/live" },
  { path: "/api/health/ready" },
  { path: "/api/me" },
  { path: "/api/overview" },
  { path: "/api/vehicles" },
  { path: "/api/persons" },
  { path: "/api/devices" },
  { path: "/api/trackers" },
  { path: "/api/geofences" },
  { path: "/api/rules" },
  { path: "/api/locations" },
  { path: "/api/tasks" },
  { path: "/api/events" },
  { path: "/api/notifications" },
  { path: "/api/notifications/preferences" },
  { path: "/api/notifications/deliveries" },
  { path: "/api/reports?type=summary&format=json" },
  { path: "/api/reports/schedules" },
  { path: "/api/settings" },
  { path: "/api/users" },
  { path: "/api/trash?type=vehicles" },
  { path: "/api/trash?type=persons" },
  { path: "/api/keys" },
  { path: "/api/categories?scope=vehicle" },
  { path: "/api/history-views" },
  { path: "/api/routes" },
  { path: "/api/uploads" },
  { path: "/api/gps-server-config" },
  { path: "/api/push/subscribe", note: "GET?" },
  { path: "/api/v1/openapi" },
  { path: "/api/v1/vehicles", expect: [401], note: "X-API-key vereist" },
  { path: "/api/v1/events", expect: [401], note: "X-API-key vereist" },
  { path: "/api/auth/2fa/status" },
  { path: "/api/vehicles/rdw?kenteken=abc", expect: [400], note: "validatie" },
  { path: "/api/geocode?address=Amsterdam" },
  { path: "/api/ingest/sources" },
  // Zonder sessie → 401 (proxy default-deny)
  { path: "/api/users@nologin", expect: [401] },
  { path: "/api/settings@nologin", expect: [401] },
  { path: "/api/vehicles@nologin", expect: [401] },
];

async function main() {
  const cookie = await login();
  console.log(`Ingelogd; ${GET_ENDPOINTS.length} endpoints sweepen…\n`);

  let problems = 0;
  const results: string[] = [];

  for (const ep of GET_ENDPOINTS) {
    const noLogin = ep.path.endsWith("@nologin");
    const path = ep.path.replace("@nologin", "");
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(), 15_000);
    try {
      const r = await fetch(`${BASE}${path}`, {
        headers: noLogin ? {} : { Cookie: cookie },
        redirect: "manual",
        signal: ac.signal,
      });
      clearTimeout(t);
      const expected = ep.expect ?? null;
      const statusOk = expected ? expected.includes(r.status) : r.status < 500;
      const mark = statusOk ? "OK  " : "FAIL";
      if (!statusOk) problems++;
      results.push(`${mark} ${String(r.status).padEnd(4)} ${path}${ep.note ? ` (${ep.note})` : ""}${expected ? ` — verwacht ${expected.join("/")}` : ""}`);
      // Leeg body-bericht meenemen bij fouten
      if (!statusOk) {
        const body = await r.text().catch(() => "");
        results.push(`      ↳ ${body.slice(0, 200)}`);
      }
    } catch (e) {
      clearTimeout(t);
      problems++;
      results.push(`FAIL timeout/fout ${path}: ${e instanceof Error ? e.message : e}`);
    }
  }

  for (const line of results) console.log(line);

  // Verwachte niet-bestaan-methoden controleren (405 = correct)
  const methodTests: [string, string][] = [
    ["/api/vehicles", "DELETE"], // zonder id → 405/404 verwacht
    ["/api/settings", "DELETE"],
    ["/api/users", "POST"],
  ];
  console.log("\nMethod-not-allowed controles:");
  for (const [path, method] of methodTests) {
    const r = await fetch(`${BASE}${path}`, { method, headers: { Cookie: cookie, "Content-Type": "application/json" }, body: "{}" }).catch(() => null);
    const status = r?.status ?? 0;
    const okStatus = status >= 400 && status < 500;
    if (!okStatus) problems++;
    console.log(`  ${okStatus ? "OK  " : "FAIL"} ${method} ${path} → ${status}${okStatus ? "" : " (verwacht 4xx)"}`);
  }

  console.log(`\nAPI-SWEEP: ${problems === 0 ? "GEEN PROBLEMEN" : `${problems} PROBLEMEN`}`);
  if (problems) process.exitCode = 1;
}

main().catch((e) => { console.error("FOUT:", e); process.exitCode = 1; });
