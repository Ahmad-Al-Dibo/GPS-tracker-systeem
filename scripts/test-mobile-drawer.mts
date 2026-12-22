// Korte mobiele check: ☰-drawer opent/sluit, selectie sluit de lijst,
// en de voertuigmarker heeft geen cirkel/achtergrond meer.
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

async function main() {
  const browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });

  await page.goto(`${BASE}/login`, { waitUntil: "load", timeout: 30000 });
  await page.fill('input[autocomplete="username"]', "admin");
  await page.fill('input[type="password"]', "Admin123!");
  await page.click('button[type="submit"]');
  await page.waitForURL("**/app", { timeout: 15000 });

  await page.goto(`${BASE}/app/map`, { waitUntil: "load", timeout: 30000 });
  // Niet de sidebar (app-sidebar); de voertuigenlijst is de enige andere aside
  const list = page.locator("aside:not(.app-sidebar)");
  await list.first().waitFor({ state: "attached", timeout: 15000 });

  // 1) Standaard gesloten op mobiel
  const closedHidden = await list
    .first()
    .evaluate((el) => getComputedStyle(el).display === "none");
  check(closedHidden, "mobiel: voertuigenlijst standaard gesloten");

  // 2) ☰-knop opent de lijst (drawer met backdrop)
  const menuBtn = page.locator('button[aria-label*="Voertuigenlijst openen"]');
  check((await menuBtn.count()) === 1, "mobiel: ☰-knop aanwezig");
  await menuBtn.click();
  const openState = await list.first().evaluate((el) => {
    const cs = getComputedStyle(el);
    return cs.position === "fixed" && cs.display !== "none";
  });
  check(openState, "mobiel: lijst opent als fixed drawer");
  check(
    (await page.locator("div.bg-black\\/50").count()) > 0,
    "mobiel: backdrop aanwezig bij open drawer"
  );

  // 3) Auto selecteren → lijst sluit zich. Wacht tot er een échte voertuigrij
  //    is (de eerste li kan de leegmelding "Geen voertuigen" zijn terwijl de
  //    5s-poll nog loopt); klik bovenin de rij, niet op de Volgen-knop.
  const realRow = list.locator("li:not(:has-text('Geen voertuigen'))").first();
  try {
    await realRow.waitFor({ state: "visible", timeout: 20_000 });
  } catch {
    // geen voertuigen met positie in deze omgeving — selectie niet testbaar
  }
  if ((await realRow.count()) > 0 && (await realRow.isVisible())) {
    await realRow.click({ position: { x: 30, y: 15 } });
    await page.waitForTimeout(400);
    const afterSelect = await list
      .first()
      .evaluate((el) => getComputedStyle(el).display === "none");
    check(afterSelect, "mobiel: lijst sluit na selecteren van een auto");
  } else {
    check(false, "mobiel: voertuigrijen aanwezig");
  }

  // 4) Marker: geen cirkel/achtergrond, alleen auto + naam
  await page.waitForSelector(".va-pin", { timeout: 15000 }).catch(() => {});
  const pin = page.locator(".va-pin").first();
  if ((await pin.count()) > 0) {
    const info = await pin.evaluate((el) => {
      const cs = getComputedStyle(el);
      return {
        bg: cs.backgroundColor,
        border: cs.borderWidth,
        radius: cs.borderRadius,
        hasCar: !!el.querySelector(".va-car"),
        hasLabel: !!el.querySelector(".va-label"),
      };
    });
    check(
      info.bg === "rgba(0, 0, 0, 0)" && parseFloat(info.border) === 0,
      `marker: transparant zonder cirkel (bg=${info.bg}, border=${info.border})`
    );
    check(info.hasCar, "marker: auto-icoon aanwezig");
    check(info.hasLabel, "marker: naam-label aanwezig");
  } else {
    check(false, "marker: va-pin aanwezig (voertuigen met positie)");
  }

  await browser.close();
  if (failures > 0) {
    console.error(`${failures} mobiele check(s) gefaald`);
    process.exit(1);
  }
  console.log("ALLE MOBILE-CHECKS GESLAAGD");
}

void main();
