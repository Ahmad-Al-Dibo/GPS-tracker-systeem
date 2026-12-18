// Trackers-UI smoke (Phase 2 S4): lijst, zoeken, detail, metadata-formulier,
// installatiepaneel. Server moet draaien; Playwright browser nodig.
// Maakt een eigen fixture-tracker aan (bron-rij) zodat de test niet afhangt
// van de ambient DB-state, en ruimt die achteraf weer op.
import { chromium } from "playwright";
import { PrismaClient } from "@prisma/client";
import { loadEnv } from "./lib/env.mjs";

loadEnv(); // gedeelde .env-lader (D20)

const BASE = process.env.TEST_BASE_URL ?? "http://localhost:3000";
const prisma = new PrismaClient();
let failures = 0;
function check(cond: boolean, msg: string) {
  if (cond) console.log(`OK: ${msg}`);
  else {
    failures++;
    console.error(`FAIL: ${msg}`);
  }
}

// Tracker-kaarten zijn div's met role="button" (geen <button>-elementen).
const CARD = 'div.space-y-3 > div[role="button"]';

async function main() {
  // ── Fixture: eigen bron-tracker aanmaken (unieke naam) ──
  const stamp = Date.now();
  const fixtureName = `uitest-${stamp}`;
  const createRes = await fetch(`${BASE}/api/trackers`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: await loginCookie() },
    body: JSON.stringify({ name: fixtureName, serialNumber: `UITEST-${stamp}` }),
  });
  if (!createRes.ok) throw new Error(`fixture-anmaak mislukt: ${createRes.status}`);
  console.log(`fixture: ${fixtureName}`);

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const pageErrors: string[] = [];
    page.on("pageerror", (e) => pageErrors.push(String(e)));

    await page.goto(`${BASE}/login`, { waitUntil: "load", timeout: 30000 });
    await page.fill('input[autocomplete="username"]', "admin");
    await page.fill('input[type="password"]', "Admin123!");
    await page.click('button[type="submit"]');
    await page.waitForURL("**/app", { timeout: 15000 });
    check(true, "login");

    // Trackers-pagina (nav-URL /app/devices)
    await page.goto(`${BASE}/app/devices`, { waitUntil: "load", timeout: 30000 });
    check((await page.locator("h1:has-text('GPS-apparaten')").count()) === 1, "pagina toont 'GPS-apparaten'-titel");
    check((await page.locator('input[aria-label="Tracker zoeken"]').count()) === 1, "zoekveld aanwezig");

    // Wacht tot de async lijst geladen is (fetch /api/trackers).
    await page.waitForSelector(CARD, { timeout: 15000 }).catch(() => {});
    const cards = page.locator(CARD);
    const cardCount = await cards.count();
    check(cardCount > 0, `lijst toont trackers (${cardCount})`);

    // Zoeken filtert — wacht op het leeg-stand-element i.p.v. vaste slaap
    // (de 700ms-flake: debounce + request onder load haalde de vaste tijd niet).
    await page.fill('input[aria-label="Tracker zoeken"]', "bestaat-niet-999");
    await page.waitForSelector("text=Geen trackers gevonden", { timeout: 5000 }).catch(() => {});
    const empty = await page.locator("text=Geen trackers gevonden").count();
    check(empty > 0, "zoeken met onbekende term toont leeg-stand");

    // Zoeken op de eigen fixture → exact die kaart
    await page.fill('input[aria-label="Tracker zoeken"]', fixtureName);
    await page.waitForSelector(`div.space-y-3 > div[role="button"]:has-text("${fixtureName}")`, {
      timeout: 5000,
    }).catch(() => {});
    const fixtureCards = page.locator(CARD, { hasText: fixtureName });
    check((await fixtureCards.count()) === 1, "zoeken op naam vindt exact de fixture-tracker");

    // Detail openen (bron-rij → toont metadata-formulier)
    if ((await fixtureCards.count()) === 1) {
      await fixtureCards.first().locator("h3").click();
      await page.waitForSelector("button:has-text('✕ Sluiten')", { timeout: 10000 });
      check((await page.locator("text=GPS-history").count()) > 0, "detail toont GPS-history-sectie");
      check((await page.locator("text=Metadata (beheerder)").count()) > 0, "detail toont metadata-formulier");
      check((await page.locator("text=Sluiten").count()) > 0, "detail heeft sluitknop");
      // Sluiten
      await page.locator("button:has-text('✕ Sluiten')").click();
      await page.waitForTimeout(300);
    }

    // Zoekveld legen voor de rest
    await page.fill('input[aria-label="Tracker zoeken"]', "");
    await page.waitForTimeout(700);

    // Installatiepaneel
    await page.locator("button:has-text('App installeren')").click();
    await page.waitForTimeout(300);
    check((await page.locator("text=Mobiele tracker-app installeren").count()) > 0, "installatiepaneel opent");
    check(
      (await page.locator("text=Download-URL nog niet ingesteld").count()) > 0 ||
        (await page.locator("a:has-text('APK downloaden')").count()) > 0,
      "download-URL gedraagt zich eerlijk (geconfigureerd óf duidelijke hint)"
    );

    // Handleiding — specifiek de 📙-knop in de header (de installatiepaneel-
    // knop "Volledige installatiehandleiding" matcht anders ook).
    await page.locator("button:has-text('📘 Installatiehandleiding')").click();
    await page.waitForTimeout(300);
    check((await page.locator("text=Stap 1 — Verzamel").count()) > 0, "hardware-handleiding opent");
    check((await page.locator("text=automatisch hier verschijnt").count()) > 0, "handleiding beschrijft auto-registratie");

    // Mobiele viewport (mobile-first check): kaart/lijst bereikbaar
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    check((await cards.count()) > 0, "lijst rendert ook op mobiele viewport");
    const hScroll = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 4);
    check(!hScroll, "geen horizontale overflow op mobiel");

    check(
      pageErrors.length === 0,
      pageErrors.length === 0 ? "geen pageerrors" : `pageerrors: ${pageErrors.join(" | ")}`
    );
  } finally {
    await browser.close();
    // ── Opruimen: fixture weg ──
    await prisma.ingestSource.deleteMany({ where: { name: fixtureName } });
    await prisma.$disconnect();
  }
  console.log(failures === 0 ? "\nTRACKERS-UI SMOKE GESLAAGD" : `\n${failures} MISLUKT`);
  process.exit(failures === 0 ? 0 : 1);
}

async function loginCookie(): Promise<string> {
  const res = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: "admin", password: "Admin123!" }),
  });
  if (!res.ok) throw new Error(`login ${res.status}`);
  return res.headers.get("set-cookie")!.split(";")[0]!;
}

main().catch(async (e) => {
  console.error(e);
  await prisma.$disconnect();
  process.exit(1);
});
