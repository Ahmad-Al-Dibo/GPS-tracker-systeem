// Developer-console e2e: request-ring + stats, commando-allowlist, de
// extra verificatielaag (unlock) en de terminal-UI met commando-popup.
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
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const pageErrors: string[] = [];
  page.on("pageerror", (e) => pageErrors.push(String(e)));

  // Login (eigen sessie)
  await page.goto(`${BASE}/login`, { waitUntil: "load", timeout: 120000 });
  await page.locator('input[autocomplete="username"]').waitFor({ state: "visible", timeout: 60000 });
  await page.reload({ waitUntil: "load", timeout: 60000 });
  await page.fill('input[autocomplete="username"]', "admin");
  await page.fill('input[type="password"]', "Admin123!");
  await page.click('button[type="submit"]');
  await page.waitForURL("**/app", { timeout: 30000 });
  check(true, "login");

  // ── API: overview met request-ring + stats ──
  const overview = await page.evaluate(() =>
    fetch("/api/dev/overview").then((r) => r.json())
  );
  check(Array.isArray(overview.requests?.recent), "overview bevat requests.recent");
  const stats = overview.requests?.stats;
  check(
    stats && Array.isArray(stats.buckets) && stats.buckets.length === 30,
    `stats.buckets bevat30 minuten (${stats?.buckets?.length ?? "?"})`
  );
  check(typeof stats?.total === "number", `stats.total = ${stats?.total}`);

  // ── API: commandolijst ──
  const cmds = await page.evaluate(() =>
    fetch("/api/dev/commands").then((r) => r.json())
  );
  const list = cmds.commands ?? [];
  check(list.length >= 8, `${list.length} commando's in de lijst`);
  check(
    list.every((c: { title: string; description: string; example: string }) =>
      c.title && c.description && c.example
    ),
    "elk commando heeft uitleg + voorbeeld"
  );

  // ── Extra verificatielaag ──
  const noToken = await page.evaluate(() =>
    fetch("/api/dev/exec", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: "node-version" }),
    }).then((r) => r.status)
  );
  check(noToken === 401, `exec zonder token → ${noToken}`);

  const badToken = await page.evaluate(() =>
    fetch("/api/dev/exec", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: "vals.token.hier", id: "node-version" }),
    }).then((r) => r.status)
  );
  check(badToken === 401, `exec met vals token → ${badToken}`);

  const badPw = await page.evaluate(() =>
    fetch("/api/dev/unlock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "dit-is-niet-mijn-wachtwoord" }),
    }).then((r) => r.status)
  );
  check(badPw === 401, `unlock met verkeerd wachtwoord → ${badPw}`);

  const unlock = await page.evaluate(() =>
    fetch("/api/dev/unlock", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "Admin123!" }),
    }).then(async (r) => ({ status: r.status, body: await r.json() }))
  );
  check(unlock.status === 200 && typeof unlock.body.token === "string", `unlock → ${unlock.status}`);
  const token: string = unlock.body.token ?? "";

  // ── Allowlist: goed, onbekend, slecht argument ──
  async function execCmd(id: string, args: string[] = []) {
    return page.evaluate(
      ({ token, id, args }) =>
        fetch("/api/dev/exec", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token, id, args }),
        }).then(async (r) => ({ status: r.status, body: await r.json() })),
      { token, id, args }
    );
  }

  const nodeVer = await execCmd("node-version");
  check(
    nodeVer.status === 200 && /v\d+/.test(nodeVer.body.output ?? ""),
    `node-version → ${nodeVer.status} (${String(nodeVer.body.output ?? "").slice(0, 20)})`
  );

  const evil = await execCmd("rm");
  check(evil.status === 400, `onbekend commando "rm" → ${evil.status} (geweigerd)`);

  const badArgs = await execCmd("logs", ["../../etc/passwd"]);
  check(badArgs.status === 400, `logs met pad-injectie → ${badArgs.status} (geweigerd)`);

  const noService = await execCmd("logs");
  check(
    noService.status === 400 && String(noService.body.error ?? "").includes("dienst"),
    `logs zonder dienst → ${noService.status}: ${JSON.stringify(noService.body).slice(0, 140)}`
  );

  // ── UI: dev-pagina met tabs ──
  // Token in sessionStorage zetten zodat de terminal meteen ontgrendeld is
  await page.evaluate(
    ({ token }) => {
      sessionStorage.setItem(
        "gps-dev-unlock",
        JSON.stringify({ token, expiresAt: Date.now() + 10 * 60_000 })
      );
    },
    { token }
  );
  await page.goto(`${BASE}/app/dev`, { waitUntil: "load", timeout: 60000 });
  const tabBtn = page.locator('button:has-text("Requests")').first();
  await tabBtn.waitFor({ state: "visible", timeout: 60000 });
  check(true, "dev-pagina toont tabs");

  // Requests-tab: grafiek + tabel
  await page.locator('button:has-text("Requests")').first().click();
  await page.locator('svg[aria-label*="Verzoeken per minuut"]').first().waitFor({ state: "visible", timeout: 30000 });
  check(true, "requests-tab toont de grafiek");
  const tableRows = await page.locator('section[aria-label="Requests"] tbody tr').count();
  check(tableRows > 0, `recente-request-tabel gevuld (${tableRows} rijen)`);

  // Terminal-tab: ontgrendeld → invoerveld actief
  await page.locator('button:has-text("Terminal")').first().click();
  await page.locator('input[aria-label="Terminalinvoer"]').first().waitFor({ state: "visible", timeout: 30000 });
  const disabled = await page.locator('input[aria-label="Terminalinvoer"]').first().isDisabled();
  check(!disabled, "terminalinvoer actief met geldig token");

  // Commando-popup: knop → lijst met uitleg + voorbeeld
  await page.locator('button:has-text("Commando")').first().click();
  const dialog = page.locator('[role="dialog"]');
  await dialog.waitFor({ state: "visible", timeout: 15000 });
  // Wacht tot de lijst daadwerkelijk gerenderd is (de state laadt
  // async — direct tellen gaf0 en was een race).
  await dialog.locator("code").first().waitFor({ state: "visible", timeout: 15000 });
  const cmdCount = await dialog.locator("code").count();
  check(cmdCount >= 8, `popup toont ${cmdCount} commando's met voorbeeld`);
  const hasExplain = await dialog.locator("text=uitleg te lezen").count();
  check(hasExplain > 0, "popup bevat uitleg over het gebruik");

  // Commando-popup: node-version selecteren (Linux-only commando's werken
  // niet lokaal) en dán uitvoeren → regel in de terminal
  await dialog.locator('code:has-text("node-version")').first().click();
  await dialog.locator('button:has-text("Uitvoeren")').first().waitFor({ state: "visible", timeout: 10000 });
  try {
    await dialog.locator('button:has-text("Uitvoeren")').first().click();
  } catch {
    // popup kan al gesloten zijn door de klik zelf — de uitvoer komt dan alsnog
  }
  const outLine = page.locator("text=/v\\d+\\.\\d+/").first();
  try {
    await outLine.waitFor({ state: "visible", timeout: 15000 });
    check(true, "uitvoer verschijnt in de terminal");
  } catch {
    const terminalText = await page
      .locator('[aria-label="Terminalinvoer"]')
      .first()
      .evaluate((el) => (el.closest("div.rounded-xl")?.textContent ?? "").slice(0, 500))
      .catch(() => "kon terminal niet lezen");
    check(false, `uitvoer verschijnt in de terminal — terminal: ${terminalText}`);
  }

  check(pageErrors.length === 0, `geen page-errors${pageErrors.length ? `: ${pageErrors.join(" | ")}` : ""}`);

  await browser.close();
  if (failures > 0) {
    console.error(`${failures} dev-console-check(s) gefaald`);
    process.exit(1);
  }
  console.log("ALLE DEV-CONSOLE-CHECKS GESLAAGD");
}

void main();
