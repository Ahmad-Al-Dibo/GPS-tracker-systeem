// Sessie-fix e2e: meerdere apparaten naast elkaar + sliding expiration.
// Voorheen logde elke login álle sessies uit (single-session) en was er
// geen verlenging → "elke keer moet ik inloggen".
import { PrismaClient } from "@prisma/client";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const prisma = new PrismaClient();

let failures = 0;
function check(cond: boolean, msg: string) {
  if (cond) console.log(`OK: ${msg}`);
  else {
    failures++;
    console.error(`FAIL: ${msg}`);
  }
}

type Jar = { cookie: string };

async function login(): Promise<Jar | null> {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: "admin", password: "Admin123!" }),
  });
  if (!res.ok) return null;
  const setCookie = res.headers.get("set-cookie") ?? "";
  const m = setCookie.match(/gps_session_id=([^;]+)/);
  return m ? { cookie: `gps_session_id=${m[1]}` } : null;
}

async function me(jar: Jar): Promise<number> {
  const res = await fetch(`${BASE}/api/me`, { headers: { Cookie: jar.cookie } });
  return res.status;
}

async function main() {
  // ──1. Twee logins: beide sessies moeten blijven bestaan ──
  const a = await login();
  check(!!a, "eerste login geeft een sessie");
  const b = await login();
  check(!!b, "tweede login geeft een sessie");

  if (a && b) {
    check(a.cookie !== b.cookie, "tweede login levert een ANDER sessie-id");
    const statusA = await me(a);
    check(statusA === 200, `eerste sessie blijft geldig na tweede login → ${statusA} (was:401)`);
    const statusB = await me(b);
    check(statusB === 200, `tweede sessie werkt → ${statusB}`);

    const count = await prisma.session.count({ where: { user: { username: "admin" } } });
    check(count >= 2, `beide sessies staan in de DB (${count})`);
  }

  // ──2. Max5 sessies: de6e login verwijdert de oudste ──
  const jars: Jar[] = [];
  for (let i = 0; i < 6; i++) {
    const j = await login();
    if (j) jars.push(j);
  }
  const countAfter = await prisma.session.count({ where: { user: { username: "admin" } } });
  check(countAfter <= 5, `max5 sessies per gebruiker (${countAfter} na6 extra logins)`);
  if (jars.length >= 3) {
    const oldestStill = await me(jars[0]);
    check(oldestStill === 401, `oudste sessie is netjes opgeruimd → ${oldestStill}`);
    const newest = await me(jars[jars.length - 1]);
    check(newest === 200, `nieuwste sessie werkt → ${newest}`);
  }

  // ──3. Sliding expiration: korte resterende tijd → verlenging bij een request ──
  const j = await login();
  if (j) {
    const sid = j.cookie.split("=")[1];
    const short = new Date(Date.now() + 24 * 60 * 60 * 1000); // 1 dag resterend (< helft van7d)
    await prisma.session.update({ where: { id: sid }, data: { expiresAt: short } });
    const before = (await prisma.session.findUnique({ where: { id: sid } }))!.expiresAt.getTime();
    const res = await fetch(`${BASE}/api/me`, { headers: { Cookie: j.cookie } });
    const after = (await prisma.session.findUnique({ where: { id: sid } }))!.expiresAt.getTime();
    check(res.status === 200, `verzoek met bijna-vervallen sessie → ${res.status}`);
    check(
      after > before + 6 * 24 * 60 * 60 * 1000,
      `sessie verlengd naar7 dagen (${Math.round((after - before) / 86400000)} dagen erbij)`
    );
    const setCookie = res.headers.get("set-cookie") ?? "";
    check(
      setCookie.includes("gps_session_id"),
      `cookie meeverlengd in dezelfde response${setCookie ? "" : " (geen set-cookie)"}`
    );
  }

  // ──4. Opruimen: alle testsessies van admin weg (schone staat) ──
  await prisma.session.deleteMany({ where: { user: { username: "admin" } } });
  await prisma.$disconnect();

  if (failures > 0) {
    console.error(`${failures} sessie-check(s) gefaald`);
    process.exit(1);
  }
  console.log("ALLE SESSIE-CHECKS GESLAAGD");
}

void main();
