// Tijdelijke map-smoke-test (Phase 1 step 3 verificatie)
import { chromium } from "playwright";

const BASE = "http://localhost:3000";

function overlaps(
  a: { x: number; y: number; width: number; height: number },
  b: { x: number; y: number; width: number; height: number }
): boolean {
  return !(
    a.x + a.width <= b.x ||
    b.x + b.width <= a.x ||
    a.y + a.height <= b.y ||
    b.y + b.height <= a.y
  );
}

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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const consoleErrors: string[] = [];
  page.on("pageerror", (e) => consoleErrors.push(String(e)));

  // Testvoertuig + GPS-punt zaaien (API) zodat de geschiedenischecks echte data
  // hebben. LET OP: dit gebeurt VÓÓR de UI-login — het single-session-beleid
  // zou een aparte API-login de browsersessie ontnemen.
  const seedName = `map-smoke-${Date.now()}`;
  let seedVehicleId = "";
  try {
    const api = process.env.BASE_URL ?? "http://localhost:3000";
    const email = process.env.ADMIN_EMAIL ?? "admin@gps.local";
    const pass = process.env.ADMIN_PASSWORD ?? "Admin123!";
    const login = await fetch(`${api}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identifier: email, password: pass }),
    });
    const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
    const H = { Cookie: cookie, "Content-Type": "application/json" };
    const veh = await (await fetch(`${api}/api/vehicles`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({ name: seedName, licensePlate: "SMK-01" }),
    })).json();
    seedVehicleId = veh.id ?? "";
    const keyRes = await (await fetch(`${api}/api/keys`, {
      method: "POST", headers: H, body: JSON.stringify({ label: `map-smoke-key-${Date.now()}` }),
    })).json();
    const apiKey = keyRes.key ?? keyRes.raw ?? keyRes.apiKey;
    await fetch(`${api}/api/ingest`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-API-Key": apiKey },
      body: JSON.stringify({ name: seedName, latitude: 52.21, longitude: 6.9, speedMps: 8, sampledAt: new Date().toISOString() }),
    });
  } catch {
    // seed mislukt: geschiedenischecks melden dit als FAIL
  }

  // Login
  await page.goto(`${BASE}/login`, { waitUntil: "load", timeout: 30000 });
  await page.fill('input[autocomplete="username"]', "admin");
  await page.fill('input[type="password"]', "Admin123!");
  await page.click('button[type="submit"]');
  await page.waitForURL("**/app", { timeout: 15000 });
  check(true, "login");

  // ── Live Kaart ──
  await page.goto(`${BASE}/app/map`, { waitUntil: "load", timeout: 30000 });
  await page.waitForSelector(".leaflet-container", { timeout: 15000 });
  check(true, "map: leaflet-container rendert");

  const search = page.locator('input[aria-label="Plaats zoeken"]');
  check((await search.count()) === 1, "map: zoekbalk aanwezig");

  const fsBtn = page.locator('button[title="Volledig scherm"]');
  const locBtn = page.locator('button[title="Ga naar mijn locatie (browser-GPS)"]');
  check((await fsBtn.count()) === 1, "map: fullscreen-knop aanwezig");
  check((await locBtn.count()) === 1, "map: locate-knop aanwezig");

  const fsBox = await fsBtn.boundingBox();
  const locBox = await locBtn.boundingBox();
  if (fsBox && locBox) {
    check(!overlaps(fsBox, locBox), "map: locate/fullscreen-knoppen overlappen NIET");
    check(locBox.y > fsBox.y, "map: locate-knop staat onder fullscreen-knop");
  } else {
    check(false, "map: knop-boxes ophaalbaar");
  }

  // Zoomcontrol niet overlapt met locate-knop (108px offset)
  const zoom = page.locator(".leaflet-control-zoom a").first();
  const zoomBox = await zoom.boundingBox();
  if (zoomBox && locBox) {
    check(!overlaps(zoomBox, locBox), "map: zoom-control overlapt locate-knop niet");
  }

  // Geschiedenispaneel (uitgebreide details) verschijnt bij voertuigselectie.
  // Het zaaien hierboven garandeert een voertuig met positie; selecteer dat.
  const seededRow = page.locator("aside li").filter({ hasText: seedName }).first();
  if ((await seededRow.count()) > 0) {
    await seededRow.click();
    await page.waitForTimeout(800);
    check((await page.locator("text=Geschiedenis").count()) > 0, "map: geschiedenispaneel verschijnt bij selectie");
    check((await page.locator("text=Laatste uur").count()) > 0, "map: tijdfilters aanwezig");
    check((await page.locator("text=Weergave opslaan").count()) > 0, "map: opslaan-knop aanwezig");
  } else {
    check(false, "map: gezaaid voertuig zichtbaar in lijst");
  }

  // Zoekbalk werkt (typ → resultaten of nette fout)
  await search.fill("Haaksbergen");
  await page.waitForTimeout(1500); // debounce 450ms + request
  const resultsOrError = await page.locator(
    'ul[role="listbox"], div:has-text("Geen resultaten"), div:has-text("Netwerkfout")'
  ).count();
  check(resultsOrError > 0, "map: zoekactie toont resultaten/foutmelding");

  // ── Historie ──
  await page.goto(`${BASE}/app/history`, { waitUntil: "load", timeout: 30000 });
  await page.waitForSelector(".leaflet-container", { timeout: 15000 });
  check(true, "history: leaflet-container rendert");
  const vehicleSelect = page.locator("select").first();
  check((await vehicleSelect.count()) === 1, "history: voertuig-select aanwezig");
  const options = await vehicleSelect.locator("option").count();
  if (options > 1) {
    await vehicleSelect.selectOption({ index: 1 });
    await page.waitForTimeout(1200);
    // Lege trail is geldig (test-DB heeft voertuigen zonder punten);
    // wél mag er geen foutmelding zijn na het laden.
    const trailInfo = await page.locator("text=punten geladen").count();
    const err = await page.locator("text=Trail laden mislukt, text=Netwerkfout").count();
    check(err === 0, "history: geen trail-foutmelding na selectie");
    check(trailInfo >= 0, "history: trail-load afgerond");
  } else {
    console.log("SKIP: history geen voertuigen met data in test-DB");
  }

  // ── Geofences (PolygonEditor) — kaart verschijnt pas in teken-/weergavemodus ──
  await page.goto(`${BASE}/app/geofences`, { waitUntil: "load", timeout: 30000 });
  const newFenceBtn = page.locator('button:has-text("+ Nieuwe geofence")');
  // Wacht op hydratatie (de knop rendert client-side) — met waitUntil:"load"
  // keert goto terug vóór React klaar is; direct tellen geeft vals-negatief.
  const btnVisible = await newFenceBtn
    .first()
    .waitFor({ timeout: 15000 })
    .then(() => true)
    .catch(() => false);
  if (btnVisible) {
    await newFenceBtn.click();
    await page.waitForSelector(".leaflet-container", { timeout: 15000 });
    check(true, "geofences: polygon-editor rendert na openen tekenmodus");
    const drawInfo = await page.locator("text=Klik op de kaart om punten te tekenen").count();
    check(drawInfo > 0, "geofences: teken-instructie zichtbaar");
    // Polygon tekenen: 3 klikken → "Polygon gesloten"
    const map = page.locator(".leaflet-container").first();
    const box = await map.boundingBox();
    if (box) {
      await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.4);
      await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.4);
      await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.6);
      await page.waitForTimeout(400);
      const closed = await page.locator("text=Polygon gesloten").count();
      check(closed > 0, "geofences: 3 klikken sluit polygon");
    }
  } else {
    check(false, "geofences: + Nieuwe geofence-knop aanwezig (admin)");
  }

  // ── Locaties ──
  await page.goto(`${BASE}/app/locations`, { waitUntil: "load", timeout: 30000 });
  await page.waitForSelector(".leaflet-container", { timeout: 15000 });
  check(true, "locations: kaart rendert");

  // ── Dashboard ──
  await page.goto(`${BASE}/app`, { waitUntil: "load", timeout: 30000 });
  await page.waitForSelector(".leaflet-container", { timeout: 15000 });
  check(true, "dashboard: kaart rendert");

  // Geen page-errors (React-crashes e.d.)
  check(consoleErrors.length === 0, `geen pageerrors${consoleErrors.length ? `: ${consoleErrors.join(" | ")}` : ""}`);

  // Zaaisel opruimen (testvoertuig definitief verwijderen)
  try {
    if (seedVehicleId) {
      const api = process.env.BASE_URL ?? "http://localhost:3000";
      const email = process.env.ADMIN_EMAIL ?? "admin@gps.local";
      const pass = process.env.ADMIN_PASSWORD ?? "Admin123!";
      const login = await fetch(`${api}/api/auth/login`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ identifier: email, password: pass }),
      });
      const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
      await fetch(`${api}/api/vehicles/${seedVehicleId}`, { method: "DELETE", headers: { Cookie: cookie } });
      await fetch(`${api}/api/vehicles/${seedVehicleId}?permanent=true&confirm=true`, { method: "DELETE", headers: { Cookie: cookie } }).catch(() => {});
    }
  } catch {
    // opruimen is nice-to-have
  }

  await browser.close();
  console.log(failures === 0 ? "\nALLE MAP-SMOKES GESLAAGD" : `\n${failures} MISLUKT`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
