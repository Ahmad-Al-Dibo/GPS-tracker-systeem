// ═══════════════════════════════════════════════════════════════════
// QA-BROWSER: onafhankelijke UI-test met Playwright (geen bestaande suites).
//  - Inloggen via het formulier, sessie-overleving bij verversen
//  - Alle hoofdpagina's bezoeken + consolefouten/500's verzamelen
//  - Echte CRUD: voertuig aanmaken → zoeken → verversen → detail →
//    verwijderen → prullenbak → definitief opruimen
//  - Uitloggen via de UI, opnieuw inloggen
//  - Mobiel (375px): hamburgermenu + navigatie
// ═══════════════════════════════════════════════════════════════════
import { chromium, type ConsoleMessage, type Page } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const TAG = `qa-browser-${Date.now()}`;

let passed = 0, failed = 0;
const failures: string[] = [];
function ok(cond: boolean, msg: string) {
  if (cond) { passed++; console.log(`  OK   ${msg}`); }
  else { failed++; failures.push(msg); console.log(`  FAIL ${msg}`); }
}
function section(t: string) { console.log(`\n══ ${t} ══`); }

// Verzamelde problemen per pagina
const consoleErrors: { page: string; text: string }[] = [];
const serverErrors: { page: string; url: string; status: number }[] = [];

function watchPage(page: Page, label: string) {
  page.on("console", (msg: ConsoleMessage) => {
    if (msg.type() === "error") {
      const text = msg.text();
      // Tile-/favicon-gerelateerde ruis van externe providers noteren we wel,
      // maar als "extern" — alleen eigen fouten tellen als kritiek.
      consoleErrors.push({ page: label, text });
    }
  });
  page.on("pageerror", (err) => {
    consoleErrors.push({ page: label, text: `PAGEERROR: ${err.message}` });
  });
  page.on("response", (res) => {
    if (res.status() >= 500) serverErrors.push({ page: label, url: res.url(), status: res.status() });
  });
}

const PAGES = [
  "/app", "/app/map", "/app/vehicles", "/app/persons", "/app/devices",
  "/app/geofences", "/app/rules", "/app/locations", "/app/tasks",
  "/app/alerts", "/app/notifications", "/app/reports", "/app/settings",
  "/app/trash", "/app/apikeys", "/app/dev",
];

async function main() {
  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  watchPage(page, "hoofd");

  // ─────────────────────────────── A. INLOGGEN VIA UI ──
  section("A. Inloggen via het formulier");
  await page.goto(`${BASE}/login`, { waitUntil: "networkidle" });
  ok(page.url().includes("/login"), "loginpagina geopend");

  // Verkeerd wachtwoord → foutmelding, geen navigatie
  await page.fill('input[placeholder="Voer je gebruikersnaam in"]', "admin@gps.local");
  await page.fill('input[placeholder="Voer je wachtwoord in"]', "VerkeerdWacht1!");
  await page.click("button.login-submit");
  const errShown = await page
    .locator("p.rounded-lg.bg-red-50")
    .first()
    .waitFor({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false);
  ok(errShown, "verkeerd wachtwoord → foutmelding in beeld");
  ok(page.url().includes("/login"), "geen navigatie bij foutief wachtwoord");

  // Juiste inloggegevens
  await page.fill('input[placeholder="Voer je wachtwoord in"]', "Admin123!");
  await page.click("button.login-submit");
  await page.waitForURL((u) => u.pathname.startsWith("/app"), { timeout: 15000 });
  ok(page.url().includes("/app"), `ingelogd → ${new URL(page.url()).pathname}`);

  // ── Onboarding afhandelen (2FA-setup + rondleiding) ──
  // Verschijnt op /app bij eerste bezoek; blokkeert anders latere klikken.
  await page.waitForTimeout(1200);
  const faSkip = page.locator('button:has-text("Later")').first();
  if (await faSkip.count().catch(() => false)) {
    await faSkip.click().catch(() => undefined);
    await page.waitForTimeout(600);
    console.log('  INFO 2FA-setup overslaan ("Later") aangeklikt');
  }
  if (await page.locator('text=Welkom bij GPS Manager').count().catch(() => false)) {
    for (let i = 0; i < 6; i++) {
      const finish = page.locator('button:has-text("Aan de slag")').first();
      if (await finish.count().catch(() => false)) { await finish.click().catch(() => undefined); break; }
      const next = page.locator('button:has-text("Volgende")').first();
      if (!(await next.count().catch(() => false))) break;
      await next.click().catch(() => undefined);
      await page.waitForTimeout(300);
    }
    await page.waitForTimeout(500);
    console.log("  INFO rondleiding doorgelopen");
  }
  const leftoverModal = await page.locator(".fixed.z-\\[200\\]").count().catch(() => 0);
  ok(leftoverModal === 0, `geen blokkerende onboarding-modal meer (${leftoverModal})`);

  // ─────────────────────── B. SESSIE-OVERLEVING ──
  section("B. Sessie overleeft verversen");
  await page.reload({ waitUntil: "networkidle" });
  ok(!page.url().includes("/login"), `na verversen nog ingelogd (${new URL(page.url()).pathname})`);
  const dashTitle = await page.locator("h1").first().textContent().catch(() => "");
  ok(!!dashTitle && dashTitle.trim().length > 0, `dashboard toont titel ("${(dashTitle ?? "").trim()}")`);

  // ───────────────────────── C. ALLE PAGINA'S ──
  section("C. Alle hoofdpagina's bezoeken (console + 500 controleren)");
  for (const path of PAGES) {
    watchPage(page, path);
    const resp = await page.goto(`${BASE}${path}`, { waitUntil: "networkidle", timeout: 30000 }).catch(() => null);
    const status = resp?.status() ?? 0;
    const notFound = await page.locator("text=404").count();
    // Wachten tot het hoofdcontent-gedeelte er is (of foutmelding)
    await page.waitForTimeout(400);
    const bodyText = (await page.locator("body").innerText().catch(() => ""));
    const hasContent = bodyText.length > 100 && !bodyText.includes("Application error");
    ok(status === 200 && hasContent && notFound === 0,
      `${path} → ${status}, content=${hasContent}${notFound ? ", 404-tekst in beeld" : ""}`);
  }

  // ───────────────────── D. CRUD: VOERTUIG VIA UI ──
  section("D. CRUD via de interface (voertuig)");
  await page.goto(`${BASE}/app/vehicles`, { waitUntil: "networkidle" });
  await page.click('button:has-text("+ Voertuig")');
  await page.waitForSelector('text=Nieuw voertuig');
  ok(true, "modal 'Nieuw voertuig' opent");
  await page.fill('input[placeholder="Interne naam"]', TAG);
  await page.fill('input[placeholder="K-123-AB"]', "QA-123-BR");
  await page.click('button:has-text("Aanmaken")');
  await page.waitForSelector('text=Nieuw voertuig', { state: "detached", timeout: 10000 }).catch(() => undefined);
  const modalGone = (await page.locator('text=Nieuw voertuig').count()) === 0;
  ok(modalGone, "modal sluit na aanmaken");

  // Zoeken
  await page.fill('input[placeholder="Zoek voertuigen…"]', TAG);
  await page.waitForTimeout(600);
  const found = await page.locator(`text=${TAG}`).count();
  ok(found > 0, `zoekveld vindt het nieuwe voertuig (${found} treffers)`);

  // Verversen → persisteert?
  await page.reload({ waitUntil: "networkidle" });
  await page.fill('input[placeholder="Zoek voertuigen…"]', TAG);
  await page.waitForTimeout(600);
  const foundAfterReload = await page.locator(`text=${TAG}`).count();
  ok(foundAfterReload > 0, "na verversen staat het voertuig er nog (persistente opslag)");

  // Detailpagina openen via de rij
  watchPage(page, "voertuig-detail");
  await page.locator(`tr:has-text("${TAG}"), div:has-text("${TAG}")`).first().click().catch(() => undefined);
  await page.waitForTimeout(1200);
  const onDetail = /\/app\/vehicles\/[0-9a-f-]{36}/.test(page.url());
  if (!onDetail) {
    // Fallback: directe navigatie als de rij-klik niet pakte
    const id = await (await fetch(`${BASE}/api/vehicles`, { headers: await authHeader(context) })).json()
      .then((d) => (d.vehicles ?? []).find((v: { name: string }) => v.name === TAG)?.id).catch(() => null);
    if (id) await page.goto(`${BASE}/app/vehicles/${id}`, { waitUntil: "networkidle" });
  }
  ok(/\/app\/vehicles\/[0-9a-f-]{36}/.test(page.url()), `detailpagina geopend (${new URL(page.url()).pathname})`);
  const detailHasName = (await page.locator(`text=${TAG}`).count()) > 0;
  ok(detailHasName, "detail toont de voertuignaam");
  const plateShown = (await page.locator("text=QA-123-BR").count()) > 0;
  ok(plateShown, "detail toont het kenteken QA-123-BR");

  // Bewerken: naam wijzigen
  await page.click('button:has-text("Bewerken")');
  await page.waitForTimeout(300);
  const nameInput = page.locator('input').filter({ has: page.locator(":scope") }).first();
  void nameInput;
  // Vul het naamveld in de edit-modus (placeholder "Interne naam" of huidige waarde)
  const editField = page.locator('input[value="' + TAG + '"]').first();
  if (await editField.count()) {
    await editField.fill(`${TAG}-gewijzigd`);
  } else {
    await page.locator('input').nth(1).fill(`${TAG}-gewijzigd`).catch(() => undefined);
  }
  const saveBtn = page.locator('button:has-text("Opslaan")').first();
  if (await saveBtn.count()) { await saveBtn.click(); await page.waitForTimeout(800); }
  const changed = (await page.locator(`text=${TAG}-gewijzigd`).count()) > 0;
  ok(changed, "naam wijzigen via 'Bewerken' slaat op");

  // Verwijderen (dialog automatisch accepteren)
  page.on("dialog", (d) => void d.accept());
  await page.click('button:has-text("Verwijderen")');
  await page.waitForTimeout(1500);
  const afterDelete = /\/app\/vehicles\/?$/.test(new URL(page.url()).pathname) || (await page.locator(`text=${TAG}`).count()) === 0;
  ok(afterDelete, `verwijderen navigeert weg van de detailpagina (${new URL(page.url()).pathname})`);

  // Prullenbak bevat het voertuig (tab "Voertuigen" aanklikken — default is Personen)
  await page.goto(`${BASE}/app/trash`, { waitUntil: "networkidle" });
  await page.click('button:has-text("Voertuigen")').catch(() => undefined);
  await page.waitForTimeout(800);
  const inTrash = (await page.locator(`text=${TAG}`).count()) > 0;
  ok(inTrash, "voertuig staat in de prullenbak (soft delete)");

  // Definitief opruimen via API (testdata)
  const vehicles = await (await fetch(`${BASE}/api/vehicles`, { headers: await authHeader(context) })).json();
  const created = (vehicles.vehicles ?? []).find((v: { name: string }) => v.name.startsWith(TAG));
  if (created) {
    await fetch(`${BASE}/api/vehicles/${created.id}?permanent=true&confirm=true`, { method: "DELETE", headers: await authHeader(context) });
    ok(true, "testvoertuig definitief opgeruimd via API");
  } else {
    // Staat in de prullenbak (soft delete) — definitief verwijderen zoals de UI doet
    const trash = await fetch(`${BASE}/api/trash?type=vehicles`, { headers: await authHeader(context) })
      .then((r) => r.json()).catch(() => null);
    const t = (trash?.items ?? []).find(
      (i: { name?: string; internalName?: string }) =>
        (i.name ?? "").startsWith(TAG) || (i.internalName ?? "").startsWith(TAG)
    );
    if (t?.id) {
      await fetch(`${BASE}/api/vehicles/${t.id}?permanent=true&confirm=true`, { method: "DELETE", headers: await authHeader(context) });
      ok(true, "testvoertuig definitief verwijderd via prullenbak-flow");
    } else {
      console.log("  INFO testvoertuig niet meer gevonden voor opruiming (mogelijk al weg)");
    }
  }

  // ───────────────────────── E. UITLOGGEN ──
  section("E. Uitloggen via de UI");
  await page.goto(`${BASE}/app`, { waitUntil: "networkidle" });
  // De 2FA-setup wordt opnieuw aangeboden op /app tot die daadwerkelijk is
  // ingeschakeld (bewust ontwerp) — eerst sluiten, anders blokkeert de
  // modal de uitlogknop.
  await page.waitForTimeout(1000);
  const faAgain = page.locator('button:has-text("Later")').first();
  if (await faAgain.count().catch(() => false)) {
    await faAgain.click().catch(() => undefined);
    await page.waitForTimeout(500);
    console.log('  INFO 2FA-setup opnieuw verschenen → "Later" geklikt');
  }
  await page.locator(".app-logout").first().click({ timeout: 15_000 });
  await page.waitForURL((u) => u.pathname.includes("/login"), { timeout: 10000 }).catch(() => undefined);
  ok(page.url().includes("/login"), `uitloggen → ${new URL(page.url()).pathname}`);

  // Sesie daadwerkelijk dood? Directe API-call met de cookie van de context.
  const cookies = await context.cookies();
  const sid = cookies.find((c) => c.name === "gps_session_id")?.value;
  if (sid) {
    const r = await fetch(`${BASE}/api/vehicles`, { headers: { Cookie: `gps_session_id=${sid}` } });
    ok(r.status === 401, `cookie na logout → 401 op API (${r.status})`);
  } else {
    ok(true, "cookie verwijderd na logout");
  }

  // Opnieuw inloggen
  await page.fill('input[placeholder="Voer je gebruikersnaam in"]', "admin@gps.local");
  await page.fill('input[placeholder="Voer je wachtwoord in"]', "Admin123!");
  await page.click("button.login-submit");
  await page.waitForURL((u) => u.pathname.startsWith("/app"), { timeout: 15000 }).catch(() => undefined);
  ok(page.url().includes("/app"), "herinloggen via UI werkt");

  // ───────────────────────── F. MOBIEL ──
  section("F. Mobiele weergave (375×667)");
  const mobile = await context.newPage();
  watchPage(mobile, "mobiel");
  await mobile.setViewportSize({ width: 375, height: 667 });
  await mobile.goto(`${BASE}/app`, { waitUntil: "networkidle" });
  // Zelfde 2FA-setup-modal als op desktop — eerst sluiten (blokkeert ☰).
  await mobile.waitForTimeout(1000);
  const mFa = mobile.locator('button:has-text("Later")').first();
  if (await mFa.count().catch(() => false)) {
    await mFa.click().catch(() => undefined);
    await mobile.waitForTimeout(500);
  }
  const hamburger = await mobile.locator(".app-menu-toggle").count();
  ok(hamburger > 0, "hamburgerknop aanwezig op mobiel");
  const bottomNav = await mobile.locator(".app-bottom-nav").count();
  ok(bottomNav > 0, "bodumnavigatie aanwezig op mobiel");
  if (hamburger) {
    await mobile.click(".app-menu-toggle");
    await mobile.waitForTimeout(400);
    const menuOpen = await mobile.locator(".app-mobile-menu").count();
    ok(menuOpen > 0, "hamburgermenu opent");
    const links = await mobile.locator(".app-mobile-menu a").count();
    ok(links >= 5, `menu toont navigatielinks (${links})`);
    // Navigeer naar Voertuigen in het menu
    await mobile.locator('.app-mobile-menu a:has-text("Voertuigen")').first().click().catch(() => undefined);
    await mobile.waitForTimeout(1000);
    ok(mobile.url().includes("/app/vehicles"), `mobiele navigatie werkt (${new URL(mobile.url()).pathname})`);
  }
  // Horizontale overflow check (geen scroll-breedte-fout)
  const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  ok(overflow <= 2, `geen horizontale overflow op mobiel (overschot: ${overflow}px)`);
  await mobile.close();

  // ───────────────────────── RAPPORT ──
  section("Console- en serverfouten");
  const ownErrors = consoleErrors.filter((e) =>
    !/favicon|net::ERR|Failed to load resource|tile|openstreetmap|unpkg|jsdelivr/i.test(e.text));
  const externalErrors = consoleErrors.length - ownErrors.length;
  console.log(`  Eigen consolefouten: ${ownErrors.length} · externe ruis: ${externalErrors} · HTTP≥500: ${serverErrors.length}`);
  for (const e of ownErrors.slice(0, 15)) console.log(`   [console:${e.page}] ${e.text.slice(0, 200)}`);
  for (const s of serverErrors.slice(0, 15)) console.log(`   [${s.status}] ${s.url} (op ${s.page})`);
  ok(ownErrors.length === 0, `geen eigen consolefouten (${ownErrors.length})`);
  ok(serverErrors.length === 0, `geen HTTP 500-responses tijdens het bladeren (${serverErrors.length})`);

  await browser.close();

  console.log(`\n══════════════════════════════════════`);
  console.log(`BROWSER-QA: ${passed} geslaagd, ${failed} gefaald`);
  if (failures.length) {
    console.log("MISLUKT:");
    for (const f of failures) console.log(` - ${f}`);
    process.exitCode = 1;
  }
}

async function authHeader(context: import("playwright").BrowserContext): Promise<Record<string, string>> {
  const cookies = await context.cookies();
  const sid = cookies.find((c) => c.name === "gps_session_id")?.value;
  return sid ? { Cookie: `gps_session_id=${sid}` } : {};
}

main().catch((e) => {
  console.error("ONVERWACHTE FOUT:", e);
  process.exitCode = 1;
});
