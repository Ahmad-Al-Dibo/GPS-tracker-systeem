// QA: sessiebeheer op DB-niveau — verval, sliding expiration, sessiecap.
import { prisma } from "@/lib/db";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";

let passed = 0, failed = 0;
function ok(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  OK   ${msg}`); }
  else { failed++; console.log(`  FAIL ${msg}`); }
}

async function login(): Promise<{ cookie: string; sessionId: string }> {
  const r = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: "admin@gps.local", password: "Admin123!" }),
  });
  const cookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const sessionId = cookie.match(/gps_session_id=([^;]+)/)?.[1] ?? "";
  return { cookie, sessionId };
}

async function api(cookie: string) {
  const r = await fetch(`${BASE}/api/vehicles`, { headers: { Cookie: cookie } });
  return { status: r.status, body: await r.json().catch(() => ({})) };
}

async function main() {
  console.log("══ Sessie-verval ══");
  {
    const { cookie, sessionId } = await login();
    ok((await api(cookie)).status === 200, "verse sessie → 200");

    // Verlopen sessie
    await prisma.session.update({
      where: { id: sessionId },
      data: { expiresAt: new Date(Date.now() - 1000) },
    });
    const r = await api(cookie);
    ok(r.status === 401, `verlopen sessie → 401 (${r.status})`);
    ok((r.body as { error?: string }).error === "Sessie verlopen",
      `bericht: "${(r.body as { error?: string }).error}"`);

    // Pagina met verlopen sessie → redirect
    const page = await fetch(`${BASE}/app`, { headers: { Cookie: cookie }, redirect: "manual" });
    ok([302, 307].includes(page.status) && (page.headers.get("location") ?? "").includes("/login"),
      `verlopen sessie op pagina → redirect (${page.status})`);

    // Opruimen
    await prisma.session.deleteMany({ where: { id: sessionId } });
  }

  console.log("══ Sliding expiration ══");
  {
    const { cookie, sessionId } = await login();
    const sess = await prisma.session.findUnique({ where: { id: sessionId } });
    const halfTtl = 7 * 24 * 3600 * 1000 / 2;
    // Zet verloop op ruim minder dan de helft (3.0 dagen < 3.5)
    await prisma.session.update({
      where: { id: sessionId },
      data: { expiresAt: new Date(Date.now() + 3.0 * 24 * 3600 * 1000) },
    });
    const r = await fetch(`${BASE}/api/vehicles`, { headers: { Cookie: cookie } });
    ok(r.status === 200, `sessie met 3 dagen resterend → 200 (${r.status})`);
    const after = await prisma.session.findUnique({ where: { id: sessionId } });
    const remaining = after!.expiresAt.getTime() - Date.now();
    ok(remaining > halfTtl, `sessie verlengd naar ~7 dagen (nu ${(remaining / 86400000).toFixed(1)} dagen)`);
    ok(sess!.expiresAt.getTime() < after!.expiresAt.getTime(), "DB-waarde daadwerkelijk verlengd");
    // Cookie is ook verlengd?
    const setCookie = r.headers.getSetCookie().map((c) => c.split(";")[0]).join(" ");
    ok(setCookie.includes("gps_session_id"), "cookie meeverlengd in respons");
    await prisma.session.deleteMany({ where: { id: sessionId } });
  }

  console.log("══ Sessiecap (max 5 per gebruiker) ══");
  {
    const before = await prisma.session.count({ where: { userId: (await prisma.user.findFirstOrThrow({ where: { email: "admin@gps.local" } })).id } });
    const cookies: string[] = [];
    for (let i = 0; i < 7; i++) cookies.push((await login()).cookie);
    const admin = await prisma.user.findFirstOrThrow({ where: { email: "admin@gps.local" } });
    const afterCount = await prisma.session.count({ where: { userId: admin.id } });
    ok(afterCount <= 5, `na 7 logins blijven max5 sessies (nu ${afterCount}, voorheen ${before})`);
    // Alle cookies van de eerste logins die verwijderd horen te zijn → 401
    const firstStill = await api(cookies[0]);
    ok(firstStill.status === 401, `oudste sessie afgeschaft → 401 (${firstStill.status})`);
    const lastStill = await api(cookies[cookies.length - 1]);
    ok(lastStill.status === 200, `nieuwste sessie werkt → 200 (${lastStill.status})`);
    // Opruimen: alle QA-sessies weglaten behalve een verse
    await prisma.session.deleteMany({ where: { userId: admin.id } });
    const fresh = await login();
    ok((await api(fresh.cookie)).status === 200, "na opruimen werkt een verse sessie weer");
  }

  console.log(`\nSESSIE-QA: ${passed} geslaagd, ${failed} gefaald`);
  if (failed) process.exitCode = 1;
}

main().catch((e) => { console.error("FOUT:", e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
