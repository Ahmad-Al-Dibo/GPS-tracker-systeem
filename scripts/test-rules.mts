// Rules-test: API (meldingstekst + actieve periode) + matchesSchedule-engine
import { matchesSchedule } from "../src/lib/rules/engine";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";

function check(cond: boolean, msg: string) {
  if (cond) console.log(`OK: ${msg}`);
  else {
    console.error(`FAIL: ${msg}`);
    process.exitCode = 1;
  }
}

async function main() {
  // ── API ──
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: "admin@gps.local", password: "Admin123!" }),
  });
  check(login.status === 200, "login");
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const H = { Cookie: cookie, "Content-Type": "application/json" };

  const create = await fetch(`${BASE}/api/rules`, {
    method: "POST",
    headers: H,
    body: JSON.stringify({
      name: `smoke-rule-${Date.now()}`,
      severity: "warning",
      notificationMessage: "{vehicle} rijdt te snel — direct ingrijpen",
      weekdays: [1, 2, 3, 4, 5],
      timeFrom: "08:00",
      timeTo: "18:00",
      conditions: [{ field: "speed_kmh", operator: "gt", value1: 80, value2: null }],
    }),
  });
  const rule = await create.json().catch(() => ({}));
  check(create.status === 201 && !!rule.id, `POST regel met meldingstekst + periode (${create.status})`);
  if (!rule.id) return;

  const list = await (await fetch(`${BASE}/api/rules`, { headers: H })).json();
  const found = (list.rules ?? []).find((r: { id: string }) => r.id === rule.id);
  check(found?.notificationMessage === "{vehicle} rijdt te snel — direct ingrijpen", "GET meldingstekst terug");
  check(
    JSON.stringify(found?.weekdays) === JSON.stringify([1, 2, 3, 4, 5]) &&
      found?.timeFrom === "08:00" &&
      found?.timeTo === "18:00",
    "GET actieve periode terug (ma-vr 08:00-18:00)"
  );

  const patch = await fetch(`${BASE}/api/rules/${rule.id}`, {
    method: "PATCH",
    headers: H,
    body: JSON.stringify({
      notificationMessage: "Nieuwe tekst: {vehicle} buiten zone",
      weekdays: [0, 1, 2, 3, 4, 5],
      timeFrom: null,
      timeTo: null,
    }),
  });
  const updated = await patch.json().catch(() => ({}));
  check(
    patch.status === 200 &&
      updated.notificationMessage === "Nieuwe tekst: {vehicle} buiten zone" &&
      JSON.stringify(updated.weekdays) === JSON.stringify([0, 1, 2, 3, 4, 5]) &&
      updated.timeFrom === null,
    "PATCH naar except-modus (elke dag behalve za)"
  );

  const del = await fetch(`${BASE}/api/rules/${rule.id}`, { method: "DELETE", headers: H });
  check(del.status === 200, "DELETE opruimen");

  // ── Schedule-engine ──
  const tz = "Europe/Amsterdam";
  const mk = (weekdays: number[], timeFrom: string | null, timeTo: string | null) => ({
    timezone: tz,
    weekdays,
    timeFrom,
    timeTo,
  }) as never;

  // ma 10:00 CET = 09:00 UTC; za 10:00 CET = 09:00 UTC; zo = 2026-11-22
  check(
    matchesSchedule(mk([1, 2, 3, 4, 5], "08:00", "18:00"), new Date("2026-11-23T09:00:00Z"), tz) === true,
    "venster ma-vr 08-18 geldig op ma 10:00"
  );
  check(
    matchesSchedule(mk([1, 2, 3, 4, 5], "08:00", "18:00"), new Date("2026-11-21T09:00:00Z"), tz) === false,
    "venster ma-vr 08-18 niet geldig op za 10:00"
  );
  check(
    matchesSchedule(mk([1], "07:00", null), new Date("2026-11-23T05:00:00Z"), tz) === false,
    "alleen-start 07:00 niet actief om 06:00"
  );
  check(
    matchesSchedule(mk([1], "07:00", null), new Date("2026-11-23T07:30:00Z"), tz) === true,
    "alleen-start 07:00 actief om 08:30"
  );
  check(
    matchesSchedule(mk([1, 2, 3, 4, 5, 6], null, null), new Date("2026-11-22T09:00:00Z"), tz) === false,
    "behalve-zo niet actief op zo"
  );
  check(
    matchesSchedule(mk([1, 2, 3, 4, 5, 6], null, null), new Date("2026-11-23T09:00:00Z"), tz) === true,
    "behalve-zo actief op ma"
  );

  console.log(process.exitCode ? "\nMISLUKT" : "\nALLE RULES-TESTS GESLAAGD");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
