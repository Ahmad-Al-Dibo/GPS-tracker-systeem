// Meldingen-inbox 2.0 (feature 4.12) — tests:
//  A. Voorkeuren-API (minSeverity + stil-uren, validatie)
//  B. Inbox-API (filters, zoekopdracht, bulk-acties, archief, tenancy)
//  C. Dedupe via de rules-engine: "3× zelfde overtreding in 10 min" → 1 rij + teller
//  D. Voorkeuren in de engine: minSeverity en stil-uren smoren meldingen
// Draait tegen BASE_URL; engine-tests gebruiken prisma + processIngest direct.
import { prisma } from "@/lib/db";
import { processIngest } from "@/lib/rules/events";
import type { RuleWithConditions } from "@/lib/rules/engine";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const TAG = `notif-${Date.now()}`;

/** Verse regels uit de DB — omzeilt de 15s-TTL-cache van loadActiveRules()
 *  zodat regels die in deze run zijn aangemaakt meteen zichtbaar zijn. */
async function freshRules(): Promise<RuleWithConditions[]> {
  return prisma.rule.findMany({
    where: { enabled: true },
    include: { conditions: true, geofence: true },
  }) as unknown as Promise<RuleWithConditions[]>;
}

function check(cond: boolean, msg: string) {
  if (cond) console.log(`OK: ${msg}`);
  else {
    console.error(`FAIL: ${msg}`);
    process.exitCode = 1;
  }
}

type Notif = {
  id: string;
  title: string;
  severity: string;
  isRead: boolean;
  archived: boolean;
  dedupeCount: number;
  lastSeenAt: string | null;
  vehicleId: string | null;
};

async function main() {
  // ── Login ──
  const login = await fetch(`${BASE}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ identifier: "admin@gps.local", password: "Admin123!" }),
  });
  check(login.status === 200, "login");
  const cookie = login.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const H = { Cookie: cookie, "Content-Type": "application/json" };

  const getJson = async (path: string) => {
    const r = await fetch(`${BASE}${path}`, { headers: H });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };
  const post = async (payload: unknown) => {
    const r = await fetch(`${BASE}/api/notifications`, {
      method: "POST",
      headers: H,
      body: JSON.stringify(payload),
    });
    return { status: r.status, body: await r.json().catch(() => ({})) };
  };

  const admin = await prisma.user.findUnique({ where: { email: "admin@gps.local" } });
  if (!admin) {
    console.error("FAIL: admin niet gevonden");
    process.exitCode = 1;
    return;
  }

  // ══ A. Voorkeuren-API ══
  // Reset naar defaults zodat een eerdere run geen restjes achterlaat.
  let r = await fetch(`${BASE}/api/notifications/preferences`, {
    method: "PUT",
    headers: H,
    body: JSON.stringify({ minSeverity: "info", quietHoursStart: null, quietHoursEnd: null }),
  });
  check(r.status === 200, "voorkeuren resetten naar defaults");
  let g = await getJson("/api/notifications/preferences");
  check(
    g.body.minSeverity === "info" && g.body.quietHoursStart === null && g.body.quietHoursEnd === null,
    "GET voorkeuren toont defaults"
  );

  r = await fetch(`${BASE}/api/notifications/preferences`, {
    method: "PUT",
    headers: H,
    body: JSON.stringify({ minSeverity: "warning", quietHoursStart: 22, quietHoursEnd: 6 }),
  });
  const saved = await r.json();
  check(
    r.status === 200 && saved.minSeverity === "warning" && saved.quietHoursStart === 22,
    "PUT voorkeuren (minSeverity + stil-uren) opslaan"
  );
  g = await getJson("/api/notifications/preferences");
  check(
    g.body.minSeverity === "warning" && g.body.quietHoursStart === 22 && g.body.quietHoursEnd === 6,
    "GET voorkeuren bevestigt opgeslagen waarden"
  );

  // Validatie: stil-uren begin zonder eind → 400; onbekende severity → 400
  r = await fetch(`${BASE}/api/notifications/preferences`, {
    method: "PUT",
    headers: H,
    body: JSON.stringify({ minSeverity: "warning", quietHoursStart: 22, quietHoursEnd: null }),
  });
  check(r.status === 400, "stil-uren begin zonder eind → 400");
  r = await fetch(`${BASE}/api/notifications/preferences`, {
    method: "PUT",
    headers: H,
    body: JSON.stringify({ minSeverity: "banaan", quietHoursStart: null, quietHoursEnd: null }),
  });
  check(r.status === 400, "onbekende severity → 400");
  // Uur buiten 0-23 → 400
  r = await fetch(`${BASE}/api/notifications/preferences`, {
    method: "PUT",
    headers: H,
    body: JSON.stringify({ minSeverity: "info", quietHoursStart: 25, quietHoursEnd: 6 }),
  });
  check(r.status === 400, "stil-uren uur 25 → 400");
  // Reset voor engine-tests (straks apart getest)
  await fetch(`${BASE}/api/notifications/preferences`, {
    method: "PUT",
    headers: H,
    body: JSON.stringify({ minSeverity: "info", quietHoursStart: null, quietHoursEnd: null }),
  });

  // ══ B. Inbox-API ══
  const fixtures: Notif[] = [];
  const mk = (data: Record<string, unknown>) => prisma.notification.create({ data: { userId: admin.id, ...data } } as never);
  fixtures.push(
    (await mk({ title: `${TAG} te snel`, severity: "warning", body: "fixture 1" })) as unknown as Notif,
    (await mk({ title: `${TAG} info`, severity: "info", body: "fixture 2" })) as unknown as Notif,
    (await mk({ title: `${TAG} kritiek`, severity: "critical", isRead: true, body: "fixture 3" })) as unknown as Notif
  );

  // Tenancy-fixture: melding van een andere gebruiker (mag NIET in admin-lijst)
  const other = await prisma.user.create({
    data: {
      email: `${TAG}@example.test`,
      username: `other-${TAG}`,
      passwordHash: "x-not-a-real-hash",
      role: "user",
      isActive: true,
    },
  });
  const otherNotif = await prisma.notification.create({
    data: { userId: other.id, title: `${TAG} van andere gebruiker`, severity: "warning" },
  });

  g = await getJson(`/api/notifications?q=${TAG}&limit=100`);
  const list: Notif[] = g.body.notifications ?? [];
  check(g.status === 200, `GET inbox met zoekterm (${g.status})`);
  check(
    list.length === 3 && list.every((n) => n.title.includes(TAG)),
    `alleen eigen fixtures zichtbaar (gevonden: ${list.length}, verwacht 3)`
  );
  check(
    !list.some((n) => n.id === otherNotif.id),
    "melding van andere gebruiker niet zichtbaar (tenancy)"
  );

  g = await getJson(`/api/notifications?q=${TAG}&severity=warning`);
  check(
    (g.body.notifications ?? []).length === 1 &&
      (g.body.notifications as Notif[])[0].id === fixtures[0].id,
    "filter op severity=warning"
  );

  g = await getJson(`/api/notifications?q=${TAG}&unread=1`);
  check(
    (g.body.notifications ?? []).length === 2,
    "filter ongelezen toont 2 van de 3 fixtures"
  );

  g = await getJson(`/api/notifications?q=${TAG}&vehicleId=99999999-9999-4999-8999-999999999999`);
  check((g.body.notifications ?? []).length === 0, "voertuigfilter zonder treffers → leeg");

  // Bulk: lees fixture 2
  let p = await post({ action: "read", ids: [fixtures[1].id] });
  check(p.status === 200 && p.body.updated === 1, "bulk actie=read op 1 id");
  g = await getJson(`/api/notifications?q=${TAG}&unread=1`);
  check(
    (g.body.notifications ?? []).length === 1 &&
      (g.body.notifications as Notif[])[0].id === fixtures[0].id,
    "na bulk-read blijft alleen fixture 1 ongelezen"
  );

  // Archiveren: fixtures 1 en 2 weg uit inbox, zichtbaar in archief
  p = await post({ action: "archive", ids: [fixtures[0].id, fixtures[1].id] });
  check(p.status === 200 && p.body.updated === 2, "bulk archiveren van 2 meldingen");
  g = await getJson(`/api/notifications?q=${TAG}&archived=0`);
  const inboxIds = ((g.body.notifications ?? []) as Notif[]).map((n) => n.id);
  check(
    !inboxIds.includes(fixtures[0].id) && !inboxIds.includes(fixtures[1].id),
    "gearchiveerde meldingen staan niet meer in de inbox"
  );
  g = await getJson(`/api/notifications?q=${TAG}&archived=1`);
  const archIds = ((g.body.notifications ?? []) as Notif[]).map((n) => n.id);
  check(
    archIds.includes(fixtures[0].id) && archIds.includes(fixtures[1].id),
    "gearchiveerde meldingen staan in het archief"
  );
  check(
    typeof g.body.archivedCount === "number" && g.body.archivedCount >= 2,
    `archiefteller telt (${g.body.archivedCount})`
  );

  // Terugzetten uit archief
  p = await post({ action: "unarchive", ids: [fixtures[0].id] });
  check(p.status === 200 && p.body.updated === 1, "unarchive → terug naar inbox");

  // ongelezen zetten (bestaande knop "Ongelezen" in de UI)
  p = await post({ action: "unread", ids: [fixtures[2].id] });
  check(p.status === 200 && p.body.updated === 1, "actie=unread zet gelezen melding terug");

  // Validatie: geen ids → 400; all bij niet-read → 400
  p = await post({ action: "read" });
  check(p.status === 400, "POST zonder ids/all → 400");
  p = await post({ action: "archive", all: true });
  check(p.status === 400, "all bij archiveren → 400 (veiligheid)");

  // ══ C. Dedupe via de rules-engine ══
  const vehicle = await prisma.ingestSource.create({
    data: {
      name: `${TAG}-voertuig`,
      ownerUserId: admin.id,
      speedMps: 33.4, // ~120 km/h
      latitude: 52.25,
      longitude: 6.92,
      sampledAt: new Date(),
      receivedAt: new Date(),
      iconEmoji: "🚗",
    },
  });
  const ruleRes = await fetch(`${BASE}/api/rules`, {
    method: "POST",
    headers: H,
    body: JSON.stringify({
      name: `${TAG} snelheidsregel`,
      severity: "warning",
      notifyInApp: true,
      createEvent: true,
      conditions: [{ field: "speed_kmh", operator: "gt", value1: 80, value2: null }],
    }),
  });
  const rule = await ruleRes.json().catch(() => ({}));
  check(ruleRes.status === 201 && !!rule.id, `snelheidsregel aangemaakt (${ruleRes.status})`);

  if (rule.id) {
    // Eerste overtreding → event + melding (teller 1)
    await prisma.ingestSource.update({
      where: { id: vehicle.id },
      data: { sampledAt: new Date(), receivedAt: new Date() },
    });
    const fresh1 = await prisma.ingestSource.findUnique({ where: { id: vehicle.id } });
    await processIngest(fresh1!, await freshRules());

    let notifs = await prisma.notification.findMany({
      where: { title: { contains: `${TAG} snelheidsregel` } },
    });
    check(notifs.length === 1, `eerste overtreding → 1 melding (gevonden: ${notifs.length})`);
    check(notifs[0]?.dedupeCount === 1, "eerste melding heeft teller 1");

    // Overtreding stopt (event sluiten) → nieuwe overtreding binnen 10 min:
    // zelfde dedupe-sleutel → teller omhoog, GEEN tweede rij.
    await prisma.event.updateMany({
      where: { vehicleId: vehicle.id, ruleId: rule.id },
      data: { status: "resolved", resolvedAt: new Date(), endTime: new Date() },
    });
    await prisma.ingestSource.update({
      where: { id: vehicle.id },
      data: { sampledAt: new Date(), receivedAt: new Date() },
    });
    const fresh2 = await prisma.ingestSource.findUnique({ where: { id: vehicle.id } });
    await processIngest(fresh2!, await freshRules());

    notifs = await prisma.notification.findMany({
      where: { title: { contains: `${TAG} snelheidsregel` } },
    });
    check(
      notifs.length === 1,
      `tweede overtreding binnen 10 min → nog steeds 1 rij (gevonden: ${notifs.length})`
    );
    check(notifs[0]?.dedupeCount === 2, `teller opgelopen naar 2 (nu: ${notifs[0]?.dedupeCount})`);
    check(notifs[0]?.lastSeenAt != null, "lastSeenAt bijgewerkt");

    const eventCount = await prisma.event.count({
      where: { vehicleId: vehicle.id, ruleId: rule.id },
    });
    check(eventCount === 2, `twee aparte events aangemaakt (gevonden: ${eventCount})`);

    // ══ D. Voorkeuren in de engine ══
    // minSeverity=critical: warning-regel levert GEEN nieuwe melding/teller.
    await fetch(`${BASE}/api/notifications/preferences`, {
      method: "PUT",
      headers: H,
      body: JSON.stringify({ minSeverity: "critical", quietHoursStart: null, quietHoursEnd: null }),
    });
    const beforeCount = notifs[0]?.dedupeCount ?? 0;
    await prisma.event.updateMany({
      where: { vehicleId: vehicle.id, ruleId: rule.id },
      data: { status: "resolved", resolvedAt: new Date(), endTime: new Date() },
    });
    await prisma.ingestSource.update({
      where: { id: vehicle.id },
      data: { sampledAt: new Date(), receivedAt: new Date() },
    });
    const fresh3 = await prisma.ingestSource.findUnique({ where: { id: vehicle.id } });
    await processIngest(fresh3!, await freshRules());
    const rowsAfter = await prisma.notification.findMany({
      where: { title: { contains: `${TAG} snelheidsregel` } },
    });
    check(
      rowsAfter.length === 1 && rowsAfter[0]?.dedupeCount === beforeCount,
      `minSeverity=critical smoort warning-melding (rijen: ${rowsAfter.length}, teller: ${rowsAfter[0]?.dedupeCount}, verwacht ${beforeCount})`
    );

    // Stil-uren voor info: info-regel binnen stil-uren → geen melding.
    // (Info-regel met eigen snelheidsdrempel zodat we dezelfde bron kunnen gebruiken.)
    const infoRuleRes = await fetch(`${BASE}/api/rules`, {
      method: "POST",
      headers: H,
      body: JSON.stringify({
        name: `${TAG} info-regel`,
        severity: "info",
        notifyInApp: true,
        createEvent: true,
        conditions: [{ field: "speed_kmh", operator: "gt", value1: 90, value2: null }],
      }),
    });
    const infoRule = await infoRuleRes.json().catch(() => ({}));
    check(infoRuleRes.status === 201 && !!infoRule.id, `info-regel aangemaakt (${infoRuleRes.status})`);

    if (infoRule.id) {
      const hourNow = new Date().getHours();
      await fetch(`${BASE}/api/notifications/preferences`, {
        method: "PUT",
        headers: H,
        body: JSON.stringify({
          minSeverity: "info",
          quietHoursStart: hourNow,
          quietHoursEnd: (hourNow + 1) % 24,
        }),
      });
      await prisma.ingestSource.update({
        where: { id: vehicle.id },
        data: { sampledAt: new Date(), receivedAt: new Date() },
      });
      const fresh4 = await prisma.ingestSource.findUnique({ where: { id: vehicle.id } });
      await processIngest(fresh4!, await freshRules());
      const infoCountQuiet = await prisma.notification.count({
        where: { title: { contains: `${TAG} info-regel` } },
      });
      check(infoCountQuiet === 0, `stil-uren smoren info-melding (gevonden: ${infoCountQuiet})`);

      // Stil-uren uit → melding komt wél
      await fetch(`${BASE}/api/notifications/preferences`, {
        method: "PUT",
        headers: H,
        body: JSON.stringify({ minSeverity: "info", quietHoursStart: null, quietHoursEnd: null }),
      });
      await prisma.event.updateMany({
        where: { vehicleId: vehicle.id, ruleId: infoRule.id },
        data: { status: "resolved", resolvedAt: new Date(), endTime: new Date() },
      });
      await prisma.ingestSource.update({
        where: { id: vehicle.id },
        data: { sampledAt: new Date(), receivedAt: new Date() },
      });
      const fresh5 = await prisma.ingestSource.findUnique({ where: { id: vehicle.id } });
      await processIngest(fresh5!, await freshRules());
      const infoCountOpen = await prisma.notification.count({
        where: { title: { contains: `${TAG} info-regel` } },
      });
      check(infoCountOpen === 1, `zonder stil-uren komt de info-melding wél (gevonden: ${infoCountOpen})`);
    }
  }

  // ══ Opruimen ══
  await prisma.notification.deleteMany({ where: { title: { contains: TAG } } });
  await prisma.notification.deleteMany({ where: { userId: other.id } });
  await prisma.user.delete({ where: { id: other.id } }).catch(() => undefined);
  await prisma.event.deleteMany({ where: { vehicleId: vehicle.id } });
  await prisma.rule.deleteMany({ where: { name: { contains: TAG } } }).catch(() => undefined);
  await prisma.ingestSource.delete({ where: { id: vehicle.id } }).catch(() => undefined);
  // Voorkeuren terug naar default voor volgende runs
  await fetch(`${BASE}/api/notifications/preferences`, {
    method: "PUT",
    headers: H,
    body: JSON.stringify({ minSeverity: "info", quietHoursStart: null, quietHoursEnd: null }),
  });

  console.log(
    process.exitCode ? "\nMELDINGEN-TEST: MISLUKT (zie FAIL hierboven)" : "\nMELDINGEN-TEST: ALLE CHECKS GESLAAGD"
  );
}

main().catch((err) => {
  console.error("FAIL: onverwachte fout", err);
  process.exitCode = 1;
});
