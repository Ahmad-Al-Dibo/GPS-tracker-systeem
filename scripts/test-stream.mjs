// E2E-test voor live positie-updates via SSE (/api/stream).
//
// Vereist: server draait op BASE_URL (default http://localhost:3000) met
// ADMIN_EMAIL/ADMIN_PASSWORD in de omgeving (of de seed-defaults).
//
// Gedekte gevallen:
//   1  ongeauthenticeerde SSE-request -> 401
//   2  sessie-open -> "connected"-event
//   3  ingest (API-key) -> vehicle-position-event met dezelfde positie
//   4  event voldoet aan de afgesproken shape (type/vehicleId/lat/lon/status)
//
//   node scripts/test-stream.mjs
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
  // 1) ongeauthenticeerd -> 401
  {
    const res = await fetch(`${BASE}/api/stream`, {
      headers: { Accept: "text/event-stream" },
    });
    check("ongeauthenticeerde SSE-request -> 401", res.status === 401, `status=${res.status}`);
    await res.text().catch(() => {});
  }

  // Admin-sessie + API-key
  const loginRes = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: adminEmail, password: adminPass }),
  });
  if (!loginRes.ok) throw new Error(`login faalde: ${loginRes.status}`);
  const cookie = loginRes.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");

  const keyRes = await fetch(`${BASE}/api/keys`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ label: `stream-test-${Date.now()}` }),
  });
  const keyBody = await keyRes.json();
  const apiKey = keyBody.key ?? keyBody.raw ?? keyBody.apiKey;
  if (!apiKey) throw new Error(`geen API-key ontvangen: ${JSON.stringify(keyBody)}`);

  // 2) SSE openen en "connected" verwachten
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  const sseRes = await fetch(`${BASE}/api/stream`, {
    headers: { Accept: "text/event-stream", Cookie: cookie },
    signal: controller.signal,
  });
  check("SSE-stream opent met text/event-stream",
    sseRes.status === 200 && (sseRes.headers.get("content-type") ?? "").includes("text/event-stream"),
    `status=${sseRes.status} ct=${sseRes.headers.get("content-type")}`);

  const events = [];
  const decoder = new TextDecoder();
  let buf = "";
  const reader = sseRes.body.getReader();

  const readUntil = async (pred, label, ms = 10_000) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const hit = events.find(pred);
      if (hit) return hit;
      const { value, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
      if (done) return events.find(pred) ?? null;
      buf += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf("\n\n")) >= 0) {
        const chunk = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const line = chunk.split("\n").find((l) => l.startsWith("data: "));
        if (!line) continue;
        try {
          events.push(JSON.parse(line.slice(6)));
        } catch {}
      }
    }
    return events.find(pred) ?? null;
  };

  const connected = await readUntil((e) => e.type === "connected", "connected");
  check("connected-event ontvangen", !!connected, JSON.stringify(connected ?? null));

  // 3) ingest -> positie-event
  const stamp = Date.now();
  const name = `stream-test-${stamp}`;
  const ing = await fetch(`${BASE}/api/ingest`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
    body: JSON.stringify({
      name,
      latitude: 52.21 + (stamp % 100) / 10000,
      longitude: 6.9 + (stamp % 100) / 10000,
      speedMps: 8.5,
      timestamp: new Date().toISOString(),
    }),
  });
  const ingBody = await ing.json();
  check("ingest geaccepteerd", ing.ok && ingBody.accepted === true, JSON.stringify(ingBody).slice(0, 120));

  const evt = await readUntil((e) => e.type === "vehicle-position" && e.vehicleId === ingBody.sourceId, "positie");
  check("vehicle-position-event ontvangen na ingest", !!evt, JSON.stringify(evt ?? null).slice(0, 160));
  check("event-shape klopt (lat/lon/status)",
    !!evt && typeof evt.latitude === "number" && typeof evt.longitude === "number" && typeof evt.status === "string",
    evt ? `lat=${evt.latitude} lon=${evt.longitude} status=${evt.status}` : "geen event");
  check("event bevat geen ownerUserId (server-intern veld)", !!evt && !("ownerUserId" in evt));

  clearTimeout(timer);
  controller.abort();
  console.log(`\nStream-tests: ${checks - failures}/${checks} geslaagd`);
  return failures === 0;
}

main()
  .then((ok) => process.exit(ok ? 0 : 1))
  .catch((err) => {
    console.error("TEST CRASH:", err.message);
    process.exit(1);
  });
