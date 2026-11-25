//2FA-e2e: volledige keten testen â€” setup â†’ bevestigen â†’ login met
// tweede stap â†’ verkeerde code â†’ TOTP-code â†’ eenmalige backup-code â†’
// plus de onboarding-UI (setup-popup + rondleiding) op de app-pagina.
// Admin wordt vÃ³Ã³r en na de test gereset zodat de dev-omgeving "normaal"
// blijft en de test herhaalbaar is.
import { chromium } from "playwright";
import { PrismaClient } from "@prisma/client";
import { totpAt } from "../src/lib/two-fa";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const ADMIN = { identifier: "admin", password: "Admin123!" };

const prisma = new PrismaClient();
let failures = 0;
function check(cond: boolean, msg: string) {
  if (cond) console.log(`OK: ${msg}`);
  else {
    failures++;
    console.error(`FAIL: ${msg}`);
  }
}

async function main() {
  // â”€â”€ Reset:2FA uit voor een herhaalbare start â”€â”€
  const admin = await prisma.user.findFirst({ where: { username: "admin" } });
  if (!admin) throw new Error("admin-account niet gevonden");
  await prisma.user.update({
    where: { id: admin.id },
    data: { totpEnabled: false, totpSecret: null, totpBackupCodes: [] },
  });

  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newPage({ viewport: { width: 1440, height: 900 } });

  // Warm-up: de eerste compile op dit trage FS duurt soms >60s; de tweede
  // load (reload) heeft de bundels dan warm en hydrateert direct.
  await ctx.goto(`${BASE}/login`, { waitUntil: "load", timeout: 120000 });
  await ctx.locator('input[autocomplete="username"]').waitFor({ state: "visible", timeout: 60000 });
  await ctx.reload({ waitUntil: "load", timeout: 60000 });

  // Inloggen zonder2FA â†’ gewone sessie
  await ctx.fill('input[autocomplete="username"]', ADMIN.identifier);
  await ctx.fill('input[type="password"]', ADMIN.password);
  await ctx.click('button[type="submit"]');
  await ctx.waitForURL("**/app", { timeout: 30000 });
  check(true, "login zonder2FA geeft direct een sessie");

  // â”€â”€ UI-check1: eerste login â†’ setup-popup met QR, dan rondleiding â”€â”€
  // (de tour wacht tot de setup is afgerond/overgeslagen)
  const setupDialog = ctx.locator('[role="dialog"]');
  try {
    await setupDialog.waitFor({ state: "visible", timeout: 60000 });
  } catch {
    check(false, "onboarding toont de2FA-setup op de eerste login");
  }
  if ((await setupDialog.count()) > 0) {
    const title = (await setupDialog.locator("h2").first().textContent()) ?? "";
    check(title.includes("Twee-factor"), `setup-titel "${title.trim()}`);
    // QR wordt async opgehaald (POST setup); pollen met diagnostics zodat
    // bij een mislukking zichtbaar is of er een foutmelding staat.
    let qrInfo: { svg: number; fout: string | null } | null = null;
    for (let i = 0; i < 60 && !qrInfo; i++) {
      qrInfo = await ctx.evaluate(() => {
        const d = document.querySelector('[role="dialog"]');
        if (!d) return null;
        const svg = d.querySelectorAll('[aria-label="QR-code voor authenticator-app"] svg').length;
        const fout = d.querySelector(".bg-red-50")?.textContent ?? null;
        if (svg > 0 || fout) return { svg, fout };
        return null;
      });
      if (!qrInfo) await ctx.waitForTimeout(1000);
    }
    check(
      (qrInfo?.svg ?? 0) > 0,
      `QR-code aanwezig (SVG)${qrInfo ? ` — info: ${JSON.stringify(qrInfo)}` : " — dialog verdween"}`
    );
    const hasSecret = await setupDialog.locator("p.font-mono").count();
    check(hasSecret > 0, "sleutel zichtbaar voor handmatige invoer");

    // "Later" â†’ rondleiding start
    await setupDialog.locator('button:has-text("Later")').click();
    const tourDialog = ctx.locator('[role="dialog"]');
    try {
      await tourDialog.locator('h3:has-text("Welkom bij GPS Manager")').waitFor({ state: "visible", timeout: 10000 });
      check(true, "rondleiding start na 'Later'");
    } catch {
      check(false, "rondleiding start na 'Later'");
    }

    // Rondleiding doorlopen tot het einde
    for (let i = 0; i < 5; i++) {
      const next = tourDialog.locator('button:has-text("Volgende"), button:has-text("Aan de slag")').first();
      if ((await next.count()) === 0) break;
      await next.click();
      await ctx.waitForTimeout(150);
    }
    const tourGone = await tourDialog.count();
    check(tourGone === 0, "rondleiding sluit na de laatste stap");
    const flag = await ctx.evaluate(() => localStorage.getItem("gps-tour-done"));
    check(flag === "1", "rondleiding-flag gezet (toont niet opnieuw)");
  }

  // â”€â”€ API-flow met dezelfde sessie (page-fetch = dezelfde cookies) â”€â”€
  const setupRes = await ctx.evaluate(async () => {
    const r = await fetch("/api/auth/2fa/setup", { method: "POST" });
    return { status: r.status, body: await r.json() };
  });
  check(setupRes.status === 200, `setup â†’ ${setupRes.status}`);
  const secret: string = setupRes.body.secret ?? "";
  check(/^[A-Z2-7]+$/.test(secret), "secret is base32");
  check(String(setupRes.body.qr ?? "").includes("<svg"), "QR als SVG");

  // Code uit "onze app" genereren met dezelfde lib (bewijst compatibiliteit)
  const goodCode = totpAt(secret);
  const enableRes = await ctx.evaluate(
    async (code) => {
      const r = await fetch("/api/auth/2fa/enable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      return { status: r.status, body: await r.json() };
    },
    goodCode
  );
  check(enableRes.status === 200, `enable met geldige code â†’ ${enableRes.status}`);
  check((enableRes.body.backupCodes ?? []).length === 8, "8 backup-codes retour");
  const backupCode: string = (enableRes.body.backupCodes ?? [])[0] ?? "";

  const statusRes = await ctx.evaluate(() =>
    fetch("/api/auth/2fa/status").then((r) => r.json())
  );
  check(statusRes.enabled === true, "status meldt enabled=true");

  // â”€â”€ Login met tweede stap â”€â”€
  async function loginExpect2Fa(): Promise<string> {
    // Eerst uitloggen: anders is er nog een eerdere sessie en bewijst de
    // "/api/me →401"-check niets over dít login-moment.
    await ctx.evaluate(() => fetch("/api/auth/logout", { method: "POST" }));
    const r = await ctx.evaluate(async () => {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: "admin", password: "Admin123!" }),
      });
      return { status: res.status, body: await res.json() };
    });
    check(r.body.requires2FA === true, "login geeft requires2FA (geen sessie)");
    check(typeof r.body.token === "string", "pending-token ontvangen");
    // Geen sessie vÃ³Ã³r verificatie
    const me = await ctx.evaluate(() => fetch("/api/me").then((x) => x.status));
    check(me === 401, `/api/me zonder sessie â†’ ${me} (pas nÃ¡ verificatie)`);
    return r.body.token as string;
  }

  async function verify(token: string, code: string) {
    return ctx.evaluate(
      async ({ token, code }) => {
        const res = await fetch("/api/auth/2fa/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, code }),
        });
        return { status: res.status, body: await res.json() };
      },
      { token, code }
    );
  }

  // Verkeerde code â†’401, nog steeds geen sessie
  const token1 = await loginExpect2Fa();
  const wrong = await verify(token1, "000000");
  check(wrong.status === 401, `verkeerde code â†’ ${wrong.status}`);
  const meAfterWrong = await ctx.evaluate(() => fetch("/api/me").then((x) => x.status));
  check(meAfterWrong === 401, "geen sessie na verkeerde code");

  // Goede TOTP-code â†’200 + sessie
  const ok = await verify(token1, totpAt(secret));
  check(ok.status === 200, `geldige TOTP-code â†’ ${ok.status}`);
  const meOk = await ctx.evaluate(() => fetch("/api/me").then((x) => x.status));
  check(meOk === 200, `sessie na verificatie â†’ ${meOk}`);

  // â”€â”€ Backup-code: eenmalig gebruik â”€â”€
  const token2 = await loginExpect2Fa();
  const withBackup = await verify(token2, backupCode);
  check(withBackup.status === 200, `backup-code â†’ ${withBackup.status}`);
  check(withBackup.body.usedBackupCode === true, "gemarkeerd als backup-code");

  const token3 = await loginExpect2Fa();
  const replay = await verify(token3, backupCode);
  check(replay.status === 401, `zelfde backup-code tweede keer â†’ ${replay.status} (opgebruikt)`);

  // Rate-limit:5 mislukte pogingen â†’429
  const token4 = await loginExpect2Fa();
  let saw429 = false;
  for (let i = 0; i < 6; i++) {
    const r = await verify(token4, "111111");
    if (r.status === 429) {
      saw429 = true;
      break;
    }
  }
  check(saw429, "brute-force afgeschermd:429 na5 mislukte pogingen");

  // UI-check2: rondleiding opnieuw testen (flag tijdelijk wissen)
  // Eerst opnieuw inloggen: de brute-force-check liet de laatste login
  // zonder geldige code achter -> geen sessie meer.
  const tokenTour = await loginExpect2Fa();
  const tourLogin = await verify(tokenTour, totpAt(secret));
  check(tourLogin.status === 200, "opnieuw ingelogd voor de tour-check");
  await ctx.goto(`${BASE}/app`, { waitUntil: "load", timeout: 60000 });
  await ctx.evaluate(() => localStorage.removeItem("gps-tour-done"));
  await ctx.reload({ waitUntil: "load" });
  try {
    const tour = ctx.locator('[role="dialog"]');
    await tour.locator('h3:has-text("Welkom bij GPS Manager")').waitFor({ state: "visible", timeout: 60000 });
    check(true, "rondleiding verschijnt als de flag ontbreekt");
    // Geen2FA-setup meer (enabled=true) â†’ direct de tour
    const t = (await tour.locator("h2").first().textContent()) ?? "";
    check(t.includes("Rondleiding"), `eerste popup is de rondleiding ("${t.trim()}")`);
    for (let i = 0; i < 5; i++) {
      const next = tour.locator('button:has-text("Volgende"), button:has-text("Aan de slag")').first();
      if ((await next.count()) === 0) break;
      await next.click();
      await ctx.waitForTimeout(120);
    }
    check((await tour.count()) === 0, "rondleiding doorlopen en gesloten");
  } catch {
    check(false, "rondleiding verschijnt als de flag ontbreekt");
  }

  await browser.close();

  // â”€â”€ Reset:2FA weer uit (dev-omgeving blijft "normaal") â”€â”€
  await prisma.user.update({
    where: { id: admin.id },
    data: { totpEnabled: false, totpSecret: null, totpBackupCodes: [] },
  });
  await prisma.$disconnect();

  if (failures > 0) {
    console.error(`${failures} 2FA-check(s) gefaald`);
    process.exit(1);
  }
  console.log("ALLE 2FA-CHECKS GESLAAGD");
}

void main();
