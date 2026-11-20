// E2E-test voor de developer-API (/api/dev/*).
//
// Vereist: server draait op BASE_URL (default http://localhost:3000).
//
// Gedekte gevallen:
//   1  ongeauthenticeerd -> 401/403
//   2  /api/dev/overview levert metrics (cpu/geheugen/services)
//   3  /api/dev/logs?source=journal levert journal-structuur (ook als niet beschikbaar)
//   4  /api/dev/logs?source=errors levert nginx + app-foutenstructuren
//   5  onbekende source -> 400
//
//   node scripts/test-dev.mjs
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
  // 1) ongeauthenticeerd
  {
    const res = await fetch(`${BASE}/api/dev/overview`);
    check("ongeauthenticeerde dev-API -> 401/403", res.status === 401 || res.status === 403,
      `status=${res.status}`);
    await res.text().catch(() => {});
  }

  const loginRes = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: adminEmail, password: adminPass }),
  });
  if (!loginRes.ok) throw new Error(`login faalde: ${loginRes.status}`);
  const cookie = loginRes.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const H = { Cookie: cookie };

  // 2) overview
  {
    const res = await fetch(`${BASE}/api/dev/overview`, { headers: H });
    const body = await res.json();
    const m = body.metrics;
    check("overview levert metrics", res.ok && !!m, `status=${res.status}`);
    check(
      "metrics bevat cpu/geheugen/services",
      !!m && typeof m.cpu?.cores === "number" && typeof m.memory?.totalMb === "number" &&
        !!m.services && "gps-web" in m.services,
      m ? `cpu=${m.cpu?.usagePercent}% mem=${m.memory?.usagePercent}%` : "geen metrics"
    );
  }

  // 3) journal
  {
    const res = await fetch(`${BASE}/api/dev/logs?source=journal&unit=all&lines=50`, { headers: H });
    const body = await res.json();
    check(
      "journal-bron levert geldige structuur",
      res.ok && typeof body.available === "boolean" && Array.isArray(body.lines),
      `available=${body.available} lines=${body.lines?.length ?? "?"} reason=${body.reason ?? "-"}`
    );
  }

  // 4) errors
  {
    const res = await fetch(`${BASE}/api/dev/logs?source=errors&lines=50`, { headers: H });
    const body = await res.json();
    check(
      "errors-bron levert nginx + app structuren",
      res.ok && !!body.nginx && typeof body.nginx.available === "boolean" &&
        Array.isArray(body.nginx.errors) && !!body.app && Array.isArray(body.app.errors),
      `nginx=${body.nginx?.available} (${body.nginx?.errors?.length ?? 0}) app=(${body.app?.errors?.length ?? 0})`
    );
  }

  // 5) onbekende source
  {
    const res = await fetch(`${BASE}/api/dev/logs?source=bestaatniet`, { headers: H });
    check("onbekende source -> 400", res.status === 400, `status=${res.status}`);
    await res.text().catch(() => {});
  }

  console.log(`\nDev-API-tests: ${checks - failures}/${checks} geslaagd`);
  return failures === 0;
}

main()
  .then((ok) => process.exit(ok ? 0 : 1))
  .catch((err) => {
    console.error("TEST CRASH:", err.message);
    process.exit(1);
  });
