// APK-check op vast uur (feature 4.14) — tests:
//  A. Settings: apkCheckHour + apkWarnDays opslaan/validatie
//  B. Job: APK nadert (≤ drempel) → melding; vervallen → melding; ruim op tijd → geen
//  C. Idempotentie: tweede draai meldt niet opnieuw
//  D. Integratie: `npm run jobs:once` maakt het dag-slot (JobRun apk-check@datum)
import { spawn } from "node:child_process";
import { prisma } from "@/lib/db";
import { runApkCheck } from "@/lib/jobs/apk-check";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const TAG = `apk-${Date.now()}`;
const DAY_MS = 86_400_000;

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

  const patch = async (payload: unknown) => {
    const r = await fetch(`${BASE}/api/settings`, {
      method: "PATCH",
      headers: H,
      body: JSON.stringify(payload),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  try {
    // ══ A. Settings ══
    const s1 = await patch({ apkCheckHour: 7, apkWarnDays: 30 });
    check(s1.status === 200, `apkCheckHour/apkWarnDays opgeslagen (${s1.status})`);
    check(
      s1.body.apkCheckHour === 7 && s1.body.apkWarnDays === 30,
      `waarden terug (${s1.body.apkCheckHour}u, ${s1.body.apkWarnDays} dagen)`
    );
    const badHour = await patch({ apkCheckHour: 25 });
    check(badHour.status === 400, `uur25 →400 (${badHour.status})`);
    const badDays = await patch({ apkWarnDays: 0 });
    check(badDays.status === 400, `drempel0 dagen →400 (${badDays.status})`);

    // ══ B. Drie voertuigen: nadert / vervallen / ruim op tijd ══
    const mkVehicle = async (name: string, apkInDays: number) => {
      const r = await fetch(`${BASE}/api/vehicles`, {
        method: "POST",
        headers: H,
        body: JSON.stringify({
          name,
          apkExpiresAt: new Date(Date.now() + apkInDays * DAY_MS).toISOString(),
        }),
      });
      const body = await r.json().catch(() => ({}));
      return body.id as string | undefined;
    };

    const vSoon = await mkVehicle(`${TAG}-nadert`, 5);
    const vOverdue = await mkVehicle(`${TAG}-vervallen`, -3);
    const vOk = await mkVehicle(`${TAG}-ok`, 100);
    check(!!vSoon && !!vOverdue && !!vOk, "drie testvoertuigen aangemaakt");
    if (!vSoon || !vOverdue || !vOk) return;

    const r1 = await runApkCheck();
    check(r1.checked >= 3, `wagenpark gecontroleerd (${r1.checked})`);
    check(r1.soon >= 1, `APK nadert gedetectiveerd (${r1.soon})`);
    check(r1.overdue >= 1, `APK vervallen gedetectiveerd (${r1.overdue})`);
    check(r1.notified >= 2, `twee meldingen verstuurd (${r1.notified})`);

    const notifSoon = await prisma.notification.findFirst({
      where: { dedupeKey: `apk:${vSoon}:${new Date().toISOString().slice(0, 10)}` },
    });
    check(!!notifSoon, "melding 'APK nadert' met dag-dedupeKey");
    check(
      (notifSoon?.title ?? "").includes("APK nadert") &&
        (notifSoon?.title ?? "").includes(TAG),
      `titel noemt kenteken/voertuig (${notifSoon?.title})`
    );
    check(notifSoon?.severity === "info", "info-ernst bij 'nadert'");

    const notifOverdue = await prisma.notification.findFirst({
      where: { dedupeKey: `apk:${vOverdue}:${new Date().toISOString().slice(0, 10)}` },
    });
    check(!!notifOverdue, "melding 'APK vervallen'");
    check(notifOverdue?.severity === "warning", "warning-ernst bij 'vervallen'");

    const notifOk = await prisma.notification.findFirst({
      where: { dedupeKey: `apk:${vOk}:${new Date().toISOString().slice(0, 10)}` },
    });
    check(!notifOk, "ruim op tijd → geen melding");

    // ══ C. Idempotentie ══
    const r2 = await runApkCheck();
    check(
      r2.notified === 0 && r2.skipped >= 2,
      `2e draai meldt niet opnieuw (gemeld: ${r2.notified}, overgeslagen: ${r2.skipped})`
    );
    const totalNotifs = await prisma.notification.count({
      where: {
        dedupeKey: {
          in: [
            `apk:${vSoon}:${new Date().toISOString().slice(0, 10)}`,
            `apk:${vOverdue}:${new Date().toISOString().slice(0, 10)}`,
          ],
        },
      },
    });
    check(totalNotifs === 2, `precies twee meldingen totaal (nu: ${totalNotifs})`);

    // ══ D. Integratie: jobs:once maakt het dag-slot ══
    const before = await prisma.jobRun.findFirst({
      where: { jobName: "apk-check" },
      select: { id: true },
    });
    const jobsOnce = await new Promise<{ code: number }>((resolve) => {
      const child = spawn("npm", ["run", "jobs:once"], {
        shell: true,
        cwd: process.cwd(),
        env: process.env,
      });
      child.on("close", (code) => resolve({ code: code ?? 1 }));
    });
    check(
      jobsOnce.code === 0,
      `jobs:once zonder fouten (${jobsOnce.code})`
    );
    const slotDate = new Date().toLocaleDateString("sv-SE", {
      timeZone: "Europe/Amsterdam",
    });
    const slot = await prisma.jobRun.findFirst({
      where: { jobName: "apk-check", slotKey: `apk-check@${slotDate}` },
    });
    // Alleen aanwezig als het instelbare uur bereikt was (default7 — bij
    // een avond-run dus meestal al voorbij).
    if (before || slot) {
      check(!!slot, `dag-slot apk-check@${slotDate} aangemaakt`);
      if (slot) check(slot.status === "success", `slot-status success (${slot.status})`);
    } else {
      console.log(
        "INFO: geen apk-check-slot — het instelbare uur was nog niet bereikt (of slot bestond al)"
      );
    }

    console.log(
      process.exitCode ? "\nAPK-CHECK-TEST: MISLUKT" : "\nAPK-CHECK-TEST: ALLE CHECKS GESLAAGD"
    );
  } finally {
    // ── Opruimen ──
    await prisma.notification.deleteMany({
      where: { title: { contains: TAG } },
    });
    await prisma.ingestSource.deleteMany({ where: { name: { startsWith: TAG } } });
    await prisma.jobRun.deleteMany({ where: { jobName: "apk-check" } });
  }
}

main().catch((err) => {
  console.error("FAIL: onverwachte fout", err);
  process.exitCode = 1;
});
