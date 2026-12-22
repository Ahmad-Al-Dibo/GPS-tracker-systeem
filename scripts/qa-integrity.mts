// QA: DB-integriteit (alleen-lezen) — wees, dubbele records, wees-records.
import { prisma } from "@/lib/db";

let issues = 0;
function check(cond: boolean, msg: string) {
  if (cond) console.log(`  OK   ${msg}`);
  else { issues++; console.log(`  FAIL ${msg}`); }
}

async function main() {
  console.log("══ Referenties / wees-records ══");

  const sourceIds = (await prisma.ingestSource.findMany({ select: { id: true } })).map((s) => s.id);
  const idSet = new Set(sourceIds);

  const orphanPoints = await prisma.ingestPoint.groupBy({ by: ["sourceId"], _count: true });
  const badPoints = orphanPoints.filter((p) => !idSet.has(p.sourceId));
  check(badPoints.length === 0, `geen wees-punten zonder voertuig (${badPoints.length})`);

  const orphanTrips = await prisma.trip.groupBy({ by: ["vehicleId"], _count: true });
  const badTrips = orphanTrips.filter((t) => !idSet.has(t.vehicleId));
  check(badTrips.length === 0, `geen wees-ritten (${badTrips.length})`);

  const userIds = (await prisma.user.findMany({ select: { id: true } })).map((u) => u.id);
  const userIdSet = new Set(userIds);

  const sessions = await prisma.session.findMany({ select: { id: true, userId: true, expiresAt: true } });
  const badSessions = sessions.filter((s) => !userIdSet.has(s.userId));
  check(badSessions.length === 0, `geen wees-sessies (${badSessions.length})`);
  const expiredSessions = sessions.filter((s) => s.expiresAt.getTime() <= Date.now());
  console.log(`  INFO ${expiredSessions.length} verlopen sessies in DB (worden bij verkeerd gebruik geweigerd; opruiming: retention-job)`);

  const notifs = await prisma.notification.findMany({ select: { id: true, userId: true, dedupeKey: true } });
  const badNotifs = notifs.filter((n) => !userIdSet.has(n.userId));
  check(badNotifs.length === 0, `geen meldingen naar niet-bestaande gebruikers (${badNotifs.length})`);

  // Dubbele dedupeKeys (zouden uniek moeten zijn voor idempotentie)
  const dupKeys = notifs.filter((n) => n.dedupeKey);
  const keyCounts = new Map<string, number>();
  for (const n of dupKeys) keyCounts.set(n.dedupeKey!, (keyCounts.get(n.dedupeKey!) ?? 0) + 1);
  const dups = [...keyCounts.entries()].filter(([, c]) => c > 1);
  check(dups.length === 0, `geen dubbele dedupeKeys (${dups.length})${dups.length ? ": " + dups.map(([k]) => k).join(", ") : ""}`);

  console.log("══ Dubbele entiteiten ══");
  const dupNames = await prisma.ingestSource.groupBy({ by: ["name"], _count: true, where: { deletedAt: null } });
  const realDupNames = dupNames.filter((d) => d._count > 1);
  check(realDupNames.length === 0, `geen dubbele voertuignamen (${realDupNames.length})${realDupNames.length ? ": " + realDupNames.map((d) => d.name).join(", ") : ""}`);

  const dupPlates = await prisma.ingestSource.groupBy({
    by: ["licensePlate"], _count: true,
    where: { deletedAt: null, licensePlate: { not: null } },
  });
  const realDupPlates = dupPlates.filter((d) => d._count > 1);
  check(realDupPlates.length === 0, `geen dubbele kentekens (${realDupPlates.length})${realDupPlates.length ? ": " + realDupPlates.map((d) => d.licensePlate).join(", ") : ""}`);

  const dupEmails = await prisma.user.groupBy({ by: ["email"], _count: true });
  check(dupEmails.filter((d) => d._count > 1).length === 0, "geen dubbele e-mailadressen");

  console.log("══ Data-aantallen (sanity) ══");
  const [vehicles, active, persons, geofences, events, tasks, rules, keys, docs, schedules, fuel, maintenance] = await Promise.all([
    prisma.ingestSource.count(),
    prisma.ingestSource.count({ where: { deletedAt: null } }),
    prisma.person.count({ where: { deletedAt: null } }),
    prisma.geofence.count(),
    prisma.event.count(),
    prisma.task.count(),
    prisma.rule.count(),
    prisma.apiKey.count(),
    prisma.document.count().catch(() => -1),
    prisma.reportSchedule.count().catch(() => -1),
    prisma.fuelEntry.count().catch(() => -1),
    prisma.maintenanceSchedule.count().catch(() => -1),
  ]);
  console.log(`  voertuigen ${active}/${active === vehicles ? "actief" : `${vehicles} totaal`} · personen ${persons} · geofences ${geofences} · events ${events} · taken ${tasks} · regels ${rules} · api-keys ${keys} · documenten ${docs} · rapportplanning ${schedules} · tankbeurten ${fuel} · onderhoud ${maintenance}`);
  check(active > 0, "er is ten minste één actief voertuig");
  check(rules >= 0 && events >= 0, "regels/events leesbaar");

  const settings = await prisma.settings.findUnique({ where: { orgKey: "default" } });
  check(!!settings, "default-settings-rij aanwezig");

  // Dataconsistentie: huidige km >= startingKm?
  const badKm = await prisma.ingestSource.findMany({
    where: { deletedAt: null, startingKm: { not: null }, currentKm: { not: null } },
    select: { name: true, startingKm: true, currentKm: true },
  }).then((rows) => rows.filter((r) => (r.currentKm ?? 0) < (r.startingKm ?? 0)));
  check(badKm.length === 0, `geen voertuig met km-stand onder start-km (${badKm.length})${badKm.length ? ": " + badKm.map((r) => r.name).join(", ") : ""}`);

  console.log(`\nINTEGRITEIT: ${issues === 0 ? "GEEN PROBLEMEN" : `${issues} PROBLEMEN`}`);
  if (issues) process.exitCode = 1;
}

main().catch((e) => { console.error("FOUT:", e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
