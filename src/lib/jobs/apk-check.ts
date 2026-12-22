// APK-check (feature 4.14): dagelijkse controle van het wagenpark, auto voor
// auto (gesorteerd op kenteken/naam). Meldt APK's die vervalden of binnen
// `apkWarnDays` vervallen. Idempotent per dag via dedupeKey (datum) — de
// slot-functie in scripts/jobs.ts voorkomt dubbele draaien, deze check dekt
// de meldingen zelf af.
import { prisma } from "@/lib/db";
import { dispatchNotification } from "@/lib/notify/dispatch";

export type ApkCheckResult = {
  checked: number;
  soon: number;
  overdue: number;
  notified: number;
  skipped: number;
};

const DAY_MS = 86_400_000;

export async function runApkCheck(now: Date = new Date()): Promise<ApkCheckResult> {
  const result: ApkCheckResult = {
    checked: 0,
    soon: 0,
    overdue: 0,
    notified: 0,
    skipped: 0,
  };

  const settings = await prisma.settings.findUnique({
    where: { orgKey: "default" },
    select: { apkWarnDays: true, notifyInApp: true },
  });
  const warnDays = settings?.apkWarnDays ?? 30;
  const dateKey = now.toISOString().slice(0, 10);

  // Auto voor auto: geordend op kenteken, dan naam (planning: volgorde bepaald).
  const vehicles = await prisma.ingestSource.findMany({
    where: { deletedAt: null, apkExpiresAt: { not: null } },
    orderBy: [{ licensePlate: "asc" }, { name: "asc" }],
    select: {
      id: true,
      name: true,
      displayName: true,
      licensePlate: true,
      apkExpiresAt: true,
      ownerUserId: true,
    },
    take: 5000,
  });

  const recipients = await prisma.user.findMany({
    where: { isActive: true },
    select: { id: true, role: true },
  });
  const recipientIds = recipients
    .filter((u) => u.role === "admin")
    .map((u) => u.id);

  for (const v of vehicles) {
    result.checked++;
    if (!v.apkExpiresAt) continue;

    const daysLeft = Math.ceil((v.apkExpiresAt.getTime() - now.getTime()) / DAY_MS);
    const isOverdue = daysLeft < 0;
    const isSoon = daysLeft >= 0 && daysLeft <= warnDays;
    if (isOverdue) result.overdue++;
    else if (isSoon) result.soon++;
    else continue; // APK ruim op tijd

    // Idempotentie: max één melding per voertuig per dag.
    const dedupeKey = `apk:${v.id}:${dateKey}`;
    const existing = await prisma.notification.findFirst({
      where: { dedupeKey },
      select: { id: true },
    });
    if (existing) {
      result.skipped++;
      continue;
    }

    // Ontvangers: admin's + eigenaar van het voertuig.
    const targets = new Set(recipientIds);
    if (v.ownerUserId) targets.add(v.ownerUserId);
    const userIds = [...targets];
    if (userIds.length === 0 || settings?.notifyInApp === false) {
      result.skipped++;
      continue;
    }

    const label = v.licensePlate ?? v.displayName ?? v.name;
    const datum = v.apkExpiresAt.toLocaleDateString("nl-NL");
    await dispatchNotification({
      title: isOverdue
        ? `APK vervallen: ${label}`
        : `APK nadert: ${label} — nog ${daysLeft} dag${daysLeft === 1 ? "" : "en"}`,
      body: isOverdue
        ? `De APK van ${label} is vervallen op ${datum}. Plan direct een keuring in.`
        : `De APK van ${label} verloopt op ${datum} (${daysLeft} dagen). Plan een keuring in.`,
      severity: isOverdue ? ("warning" as const) : ("info" as const),
      userIds,
      channels: ["in_app"],
      dedupeKey,
      meta: {
        vehicleId: v.id,
        kind: "apk_check",
        daysLeft,
        apkExpiresAt: v.apkExpiresAt.toISOString(),
      },
    });
    result.notified++;
  }

  return result;
}
