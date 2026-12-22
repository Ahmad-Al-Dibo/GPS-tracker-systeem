// Gerichte QA-probe: (1) foutmelding bij verkeerd wachtwoord op de
// loginpagina, (2) onboarding-flow (2FA-setup + tour) op /app,
// (3) voertuigzoekveld gedrag na aanmaken.
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const TAG = `qa-probe-${Date.now()}`;

let passed = 0, failed = 0;
function ok(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  OK   ${msg}`); }
  else { failed++; console.log(`  FAIL ${msg}`); }
}

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();

  // ── (1) Foutmelding verkeerd wachtwoord ──
  console.log("══ (1) Login-foutmelding ══");
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  await page.fill('input[placeholder="Voer je gebruikersnaam in"]', "admin@gps.local");
  await page.fill('input[placeholder="Voer je wachtwoord in"]', "VerkeerdWacht1!");
  await page.click("button.login-submit");
  // Wacht tot één van beide: foutmelding OF navigatie
  const outcome = await Promise.race([
    page.locator("p.rounded-lg.bg-red-50").first().textContent().catch(() => null).then((t) => ({ kind: "error", t })),
    page.waitForURL((u) => u.pathname.startsWith("/app"), { timeout: 8000 }).then(() => ({ kind: "nav", t: null })).catch(() => ({ kind: "none", t: null })),
    page.waitForTimeout(8000).then(() => ({ kind: "timeout", t: null })),
  ]);
  console.log(`  uitkomst: ${outcome.kind}${outcome.t ? ` tekst="${outcome.t}"` : ""}`);
  const bodyText = await page.locator("body").innerText();
  ok(outcome.kind === "error" && !!outcome.t?.includes("Ongeldige"),
    `foutmelding zichtbaar na verkeerd wachtwoord (${outcome.kind})`);
  if (outcome.kind !== "error") console.log(`  BODY: ${bodyText.slice(0, 400).replace(/\n/g, " | ")}`);

  // ── (2) Onboarding-flow ──
  console.log("══ (2) Onboarding (2FA-setup + tour) ══");
  await page.fill('input[placeholder="Voer je wachtwoord in"]', "Admin123!");
  await page.click("button.login-submit");
  await page.waitForURL((u) => u.pathname.startsWith("/app"), { timeout: 15000 });
  await page.waitForTimeout(1500);

  // Welke modal is er?
  const modalTitle = await page.locator("[role='dialog'] h2, .fixed h2, .fixed h3").first().textContent().catch(() => null);
  const anyModal = await page.locator(".fixed.z-\\[200\\]").count();
  console.log(`  modal aanwezig: ${anyModal > 0}, titel: ${modalTitle ?? "?"}`);
  ok(anyModal > 0, "onboarding-modal verschijnt bij eerste bezoek aan /app");

  // 2FA-setup: "Later"/overslaan-knop zoeken
  const skipBtn = page.locator('button:has-text("Later"), button:has-text("Overslaan"), button:has-text("Nu niet")').first();
  if (await skipBtn.count()) {
    const label = (await skipBtn.textContent())?.trim();
    await skipBtn.click();
    await page.waitForTimeout(800);
    ok(true, `2FA-setup overslaan-knop werkt ("${label}")`);
  } else {
    // Misschien staat2FA al aan → direct tour
    console.log("  INFO geen overslaanknop (2FA mogelijk al actief of andere fase)");
  }

  // Tour zou nu moeten komen (of al zichtbaar)
  await page.waitForTimeout(800);
  const tourVisible = await page.locator('text=Welkom bij GPS Manager').count();
  ok(tourVisible > 0, "tour verschijnt na 2FA-stap");
  if (tourVisible) {
    // Door de stappen heen: Volgende → totdat "Aan de slag!" komt
    for (let i = 0; i < 6; i++) {
      const finish = page.locator('button:has-text("Aan de slag")').first();
      if (await finish.count()) { await finish.click(); break; }
      const next = page.locator('button:has-text("Volgende")').first();
      if (!(await next.count())) break;
      await next.click();
      await page.waitForTimeout(400);
    }
    await page.waitForTimeout(600);
    const stillTour = await page.locator('text=Welkom bij GPS Manager').count();
    ok(stillTour === 0, "tour is door te lopen en sluit daarna");
    const flag = await page.evaluate(() => localStorage.getItem("gps-tour-done"));
    ok(flag === "1", `localStorage-flag gezet na afronden (nu: ${flag})`);
  }

  // Na de tour: logout-klik moet nu werken (geen blokkerende modal)
  const logoutBtn = page.locator(".app-logout").first();
  const canClick = await logoutBtn.isVisible().catch(() => false);
  ok(canClick, "uitlogknop zichtbaar/bruikbaar na onboarding");

  // ── (3) Voertuig aanmaken + zoeken ──
  console.log("══ (3) Voertuig-aanmaak + zoekveld ══");
  await page.goto(`${BASE}/app/vehicles`, { waitUntil: "networkidle" });
  await page.click('button:has-text("+ Voertuig")');
  await page.waitForSelector('text=Nieuw voertuig');
  await page.fill('input[placeholder="Interne naam"]', TAG);
  await page.fill('input[placeholder="K-123-AB"]', "QA-999-PR");
  await page.click('button:has-text("Aanmaken")');
  await page.waitForSelector('text=Nieuw voertuig', { state: "detached", timeout: 10000 }).catch(() => undefined);
  // Foutbanner controleren (mislukt aanmaken?)
  const errBanner = await page.locator(".bg-red-50, [role='alert']").first().textContent().catch(() => null);
  if (errBanner && errBanner.trim()) console.log(`  foutbanner: ${errBanner.trim().slice(0, 200)}`);
  ok(!errBanner || !errBanner.trim(), "geen foutbanner na aanmaken");

  // Direct zoeken (lijst is net herladen door save())
  await page.fill('input[placeholder="Zoek voertuigen…"]', TAG);
  await page.waitForTimeout(1200);
  let rows = await page.locator(`tr:has-text("${TAG}")`).count();
  console.log(`  rijen na direct zoeken: ${rows}`);
  if (rows === 0) {
    // Wat staat er wél in de lijst?
    const listText = await page.locator("table tbody").innerText().catch(() => "(geen tabel)");
    console.log(`  LIJST: ${listText.slice(0, 500).replace(/\n/g, " | ")}`);
    const searchVal = await page.inputValue('input[placeholder="Zoek voertuigen…"]').catch(() => "?");
    console.log(`  zoekveld-waarde: "${searchVal}"`);
  }
  ok(rows > 0, "zoekveld vindt het nieuwe voertuig direct na aanmaken");

  // Zoeken op kenteken
  await page.fill('input[placeholder="Zoek voertuigen…"]', "QA-999-PR");
  await page.waitForTimeout(600);
  const byPlate = await page.locator(`tr:has-text("QA-999-PR")`).count();
  ok(byPlate > 0, "zoeken op kenteken werkt");

  // Zoeken op interne naam ná verversen
  await page.reload({ waitUntil: "networkidle" });
  await page.fill('input[placeholder="Zoek voertuigen…"]', TAG);
  await page.waitForTimeout(1000);
  rows = await page.locator(`tr:has-text("${TAG}")`).count();
  ok(rows > 0, "na verversen nog steeds vindbaar (interne naam)");

  // Detail: wat toont de kop?
  await page.locator(`tr:has-text("${TAG}")`).first().click();
  await page.waitForTimeout(1200);
  const h1 = await page.locator("h1").first().textContent().catch(() => "");
  console.log(`  detail-h1: "${h1?.trim()}"`);
  ok(!!h1?.trim(), "detailkop is niet leeg");

  // Opruimen
  const id = page.url().match(/vehicles\/([0-9a-f-]{36})/)?.[1];
  if (id) {
    const login = await fetch(`${BASE}/api/auth/login`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: "admin@gps.local", password: "Admin123!" }),
    });
    const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    await fetch(`${BASE}/api/vehicles/${id}?permanent=true&confirm=true`, { method: "DELETE", headers: { Cookie: cookie } });
    console.log(`  opgeruimd: ${id}`);
  }

  await browser.close();
  console.log(`\nPROBE: ${passed} geslaagd, ${failed} gefaald`);
  if (failed) process.exitCode = 1;
}

main().catch((e) => { console.error("FOUT:", e); process.exitCode = 1; });
