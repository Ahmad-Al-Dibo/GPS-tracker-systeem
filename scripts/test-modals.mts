// Modal-smoke: elk invoer-/bewerkformulier opent als centrale modal
// (fixed overlay, titel, velden, sluitknop, ESC, body-scrollvergrendeling).
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";

let failures = 0;
function check(cond: boolean, msg: string) {
  if (cond) console.log(`OK: ${msg}`);
  else {
    failures++;
    console.error(`FAIL: ${msg}`);
  }
}

type Case = { url: string; trigger: string; title: string };

const CASES: Case[] = [
  { url: "/app/vehicles", trigger: "+ Voertuig", title: "Nieuw voertuig" },
  { url: "/app/tasks", trigger: "+ Taak", title: "Nieuwe taak" },
  { url: "/app/rules", trigger: "+ Nieuwe regel", title: "Nieuwe regel" },
  { url: "/app/locations", trigger: "+ Locatie", title: "Nieuwe locatie" },
  { url: "/app/geofences", trigger: "+ Nieuwe geofence", title: "Nieuwe geofence" },
  { url: "/app/devices", trigger: "+ Handmatig apparaat", title: "Handmatig apparaat registreren" },
  { url: "/app/apikeys", trigger: "+ Create API Key", title: "Nieuwe API-key" },
];

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  // Login (eigen sessie — onafhankelijk van de gedeelde browser)
  await page.goto(`${BASE}/login`, { waitUntil: "load", timeout: 30000 });
  await page.fill('input[autocomplete="username"]', "admin");
  await page.fill('input[type="password"]', "Admin123!");
  await page.click('button[type="submit"]');
  await page.waitForURL("**/app", { timeout: 15000 });
  check(true, "login");

  for (const c of CASES) {
    await page.goto(`${BASE}${c.url}`, { waitUntil: "load", timeout: 30000 });

    // Wacht op de trigger-knop: de app-layout toont eerst "Laden…" tot /api/me
    // geladen is (client-side), dus niet meteen na "load" meten.
    const trigger = page.locator(`button:has-text("${c.trigger}")`).first();
    try {
      await trigger.waitFor({ state: "visible", timeout: 20000 });
    } catch {
      check(false, `${c.url}: trigger-knop "${c.trigger}" gevonden`);
      continue;
    }
    check(true, `${c.url}: trigger-knop "${c.trigger}"`);

    await trigger.click();
    const dialog = page.locator('[role="dialog"]');
    try {
      await dialog.waitFor({ state: "visible", timeout: 6000 });
    } catch {
      check(false, `${c.url}: modal opent`);
      continue;
    }
    check(true, `${c.url}: modal opent`);

    // Titel + velden + structuur
    const title = (await dialog.locator("h2").first().textContent())?.trim() ?? "";
    check(title.includes(c.title), `${c.url}: titel "${title}" (verwacht "${c.title}")`);
    const inputs = await dialog.locator("input, textarea, select").count();
    check(inputs > 0, `${c.url}: ${inputs} invoervelden in de modal`);
    check((await dialog.locator('button[aria-label="Sluiten"]').count()) === 1, `${c.url}: sluitknop (X)`);

    const fixedPos = await dialog.evaluate(
      (el) => getComputedStyle(el.closest(".fixed")!).position
    );
    check(fixedPos === "fixed", `${c.url}: fixed-overlay (scrollt niet mee met de pagina)`);
    const bodyLocked = await page.evaluate(() => document.body.style.overflow === "hidden");
    check(bodyLocked, `${c.url}: body-scroll vergrendeld`);
    const scrollArea = await dialog.locator(".overflow-y-auto").count();
    check(scrollArea > 0, `${c.url}: velden-gebied is scrollbaar`);

    // Sluiten via X
    await dialog.locator('button[aria-label="Sluiten"]').click();
    await dialog.waitFor({ state: "detached", timeout: 5000 });
    check(true, `${c.url}: X sluit de modal`);

    // Heropenen en sluiten via ESC
    await trigger.click();
    await dialog.waitFor({ state: "visible", timeout: 6000 });
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "detached", timeout: 5000 });
    check(true, `${c.url}: ESC sluit de modal`);
    const unlocked = await page.evaluate(() => document.body.style.overflow !== "hidden");
    check(unlocked, `${c.url}: body-scroll weer vrij na sluiten`);
  }

  check(pageErrors.length === 0, `geen page-errors${pageErrors.length ? `: ${pageErrors.join(" | ")}` : ""}`);

  await browser.close();
  if (failures > 0) {
    console.error(`${failures} modal-check(s) gefaald`);
    process.exit(1);
  }
  console.log("ALLE MODAL-CHECKS GESLAAGD");
}

void main();
