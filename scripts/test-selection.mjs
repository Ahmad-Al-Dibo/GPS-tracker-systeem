// Selectie-D16-test: logica op
// /app/vehicles — rij-toggle, header "alles selecteren", en opnieuw legen.
import { chromium } from "playwright";

const BASE = "http://localhost:3000";
let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}: ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
}

const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${BASE}/login`, { waitUntil: "load", timeout: 30000 });
  await page.fill('input[autocomplete="username"]', "admin");
  await page.fill('input[type="password"]', "Admin123!");
  await page.click('button[type="submit"]');
  await page.waitForURL("**/app", { timeout: 15000 });

  await page.goto(`${BASE}/app/vehicles`, { waitUntil: "load", timeout: 30000 });
  await page.waitForSelector('table input[type="checkbox"]', { timeout: 15000 });
  // Wacht tot de lijst echt geladen is (async fetch); eerst alleen de header.
  await page
    .waitForFunction(() => document.querySelectorAll('table input[type="checkbox"]').length >= 2, null, { timeout: 15000 })
    .catch(() => {});
  const boxes = page.locator('table input[type="checkbox"]');
  const n = await boxes.count();
  check("rijen aanwezig", n >= 2, `${n} checkboxen in de tabel`);

  // Rij-toggle: eerste rij aan → exact1 geselecteerd
  await boxes.nth(1).click(); // 0 = header, 1 = eerste rij
  await page.waitForTimeout(150);
  let checked = await page.locator('table input[type="checkbox"]:checked').count();
  check("rij-toggle selecteert één rij", checked === 1, `${checked} geselecteerd`);

  // Header "alles selecteren" (nog niet alle) → alles aan
  await boxes.nth(0).click();
  await page.waitForTimeout(150);
  checked = await page.locator('table input[type="checkbox"]:checked').count();
  check("header selecteert alle zichtbare rijen", checked === n, `${checked}/${n} geselecteerd`);

  // Header opnieuw → alles uit
  await boxes.nth(0).click();
  await page.waitForTimeout(150);
  checked = await page.locator('table input[type="checkbox"]:checked').count();
  check("header wisselt alles uit", checked === 0, `${checked} geselecteerd`);
} finally {
  await browser.close();
}
console.log(failures === 0 ? "\nSELECTIE-CHECKS GESLAAGD" : `\n${failures} MISLUKT`);
process.exit(failures === 0 ? 0 : 1);

