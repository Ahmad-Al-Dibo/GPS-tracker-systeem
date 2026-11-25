// Tijdelijke map-smoke-test (Phase 1 step 3 verificatie)
import { chromium } from "playwright";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";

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
  // Gewacht: HistoryPanel laadt /api/ingest/sources asynchroon — wacht tot de
  // gezaaide regel zichtbaar is (dev is langzamer; geen valse negatief).
  await seededRow.waitFor({ state: "visible", timeout: 15000 }).catch(() => {});
  if ((await seededRow.count()) > 0) {
    await seededRow.click();
    await page.waitForTimeout(800);
    check((await page.locator("text=Geschiedenis").count()) > 0, "map: geschiedenispaneel verschijnt bij selectie");
    check((await page.locator("text=Laatste uur").count()) > 0, "map: tijdfilters aanwezig");
    check((await page.locator("text=Weergave opslaan").count()) > 0, "map: opslaan-knop aanwezig");
  } else {
    check(false, "map: gezaaid voertuig zichtbaar in lijst");
  }

  // Zoekbalk werkt (typ → resultaten of nette fout). Wacht op het element
  // zelf (debounce 450ms + externe geocode ~0,5–2s) i.p.v. een vaste timer.
  await search.fill("Haaksbergen");
  const resultsOrError = await page
    .locator(
      'ul[role="listbox"], div:has-text("Geen resultaten"), div:has-text("Netwerkfout")'
    )
    .first()
    .waitFor({ state: "visible", timeout: 10_000 })
    .then(() => 1)
    .catch(() => 0);
  check(resultsOrError > 0, "map: zoekactie toont resultaten/foutmelding");

  // ── (Historie: op /app/map — HistoryPanel bij voertuigselectie; paneelfilterchecks hierboven) ──
  // (Verouderde /app/history-sectie is verwijderd — de pagina is uit de app
  // verwijderd; functionaliteit is verplaatst naar het HistoryPanel.)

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
    // Kaart staat standaard verborgen — eerst tonen
    const showMapBtn = page.locator('button:has-text("📍 Kaart tonen")');
    check((await showMapBtn.count()) > 0, "geofences: kaart-tonen-knop aanwezig");
    await showMapBtn.first().click();
    await page.waitForSelector(".leaflet-container", { timeout: 15000 });
    check(true, "geofences: kaart-class rendert na tonen");
    const searchField = page.locator('input[aria-label="Plaats zoeken"]');
    check((await searchField.count()) > 0, "geofences: zoekveld aanwezig (plaats zoeken)");
    // Tekenmodus: klikken op de kaart lanceert punten (drawPoints in TrackingMap)
    const map = page.locator(".leaflet-container").first();
    const box = await map.boundingBox();
    if (box) {
      await page.mouse.click(box.x + box.width * 0.4, box.y + box.height * 0.4);
      await page.mouse.click(box.x + box.width * 0.6, box.y + box.height * 0.4);
      await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.6);
      await page.waitForTimeout(500);
      const drawn = await page.locator("text=3 punten getekend").count();
      check(drawn > 0, "geofences: 3 klikken tellen 3 punten");

      // Cirkelmodus: middelpunt plaatsen → straalbediening (slider + diameter)
      const circleBtn = page.locator('button:has-text("◉ Cirkel")');
      if ((await circleBtn.count()) > 0) {
        await circleBtn.first().click();
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.55);
        await page.waitForTimeout(400);
        check(
          (await page.locator('input[type="range"]').count()) > 0,
          "geofences: cirkelmodus toont straal-slider"
        );
        check(
          (await page.locator("text=diameter").count()) > 0,
          "geofences: straal/diameter-weergave aanwezig"
        );
      } else {
        check(false, "geofences: cirkelmodus-knop aanwezig");
      }
    }
  } else {
    check(false, "geofences: + Nieuwe geofence-knop aanwezig (admin)");
  }

  // ── Locaties ──
  await page.goto(`${BASE}/app/locations`, { waitUntil: "load", timeout: 30000 });
  await page.waitForSelector(".leaflet-container", { timeout: 15000 });
  check(true, "locations: kaart rendert");

  // ── Dashboard ──
  // Kaart/voertuigenlijst zijn bewust van het dashboard gehaald (gebruikers-
  // verzoek); het dashboard toont nu KPI's + bento in plaats van een kaart.
  await page.goto(`${BASE}/app`, { waitUntil: "load", timeout: 30000 });
  await page.waitForSelector("text=Dashboard", { timeout: 15000 });
  check(true, "dashboard: rendert (zonder kaart — KPI + bento)");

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
