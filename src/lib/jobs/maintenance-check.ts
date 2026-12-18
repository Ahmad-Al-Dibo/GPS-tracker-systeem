// Onderhouds-check job (feature 4.2): loopt alle actieve onderhoudsregels af
// (volgorde: op voertuignaam — auto voor auto), markeert naderend/vervallen en
// maakt per regel één taak + in-app melding.
//
// Idempotentie:
//  - `notifiedAt` = sluiting: per "nadering-periode" precies één taak/melding.
//  - Terug naar "op tijd" (bijv. km-stand gecorrigeerd) → notifiedAt weer null,
//    zodat de volgende cyclus opnieuw meldt (zelfde patroon als deadline-check).
import { prisma } from "@/lib/db";
import { scheduleState, STATE_LABELS } from "@/lib/maintenance";

export type MaintenanceCheckResult = {
  evaluated: number;
  soon: number;
  overdue: number;
  createdTasks: number;
  notified: number;
  resets: number;
};

async function firstAdminId(): Promise<string | null> {
  const admin = await prisma.user.findFirst({
    where: { role: "admin" },
    select: { id: true },
  });
  return admin?.id ?? null;
}

export async function runMaintenanceCheck(now: Date = new Date()): Promise<MaintenanceCheckResult> {
  const result: MaintenanceCheckResult = {
    evaluated: 0,
    soon: 0,
    overdue: 0,
    createdTasks: 0,
    notified: 0,
    resets: 0,
  };

  const schedules = await prisma.maintenanceSchedule.findMany({
    where: { enabled: true },
    include: {
      vehicle: {
        select: {
          id: true,
          name: true,
          displayName: true,
          currentKm: true,
          ownerUserId: true,
          deletedAt: true,
        },
      },
    },
    // Auto voor auto: deterministische volgorde op voertuignaam.
    orderBy: [{ vehicle: { name: "asc" } }, { type: "asc" }],
  });

  const settings = await prisma.settings.findUnique({ where: { orgKey: "default" } });
  const notifyInApp = settings?.notifyInApp ?? true;
  let adminId: string | null = null; // lazy, alleen bij nodig

  for (const s of schedules) {
    if (s.vehicle.deletedAt) continue; // voertuig in prullenbak → niet melden
    result.evaluated++;

    const ev = scheduleState(s, s.vehicle.currentKm, now);

    if (ev.state === "ok") {
      if (s.notifiedAt != null) {
        await prisma.maintenanceSchedule.update({
          where: { id: s.id },
          data: { notifiedAt: null },
        });
        result.resets++;
      }
      continue;
    }

    // Deze cyclus al afgehandeld → geen dubbele taak/melding.
    if (s.notifiedAt != null) continue;

    if (ev.state === "overdue") result.overdue++;
    else result.soon++;

    const vehicleName = s.vehicle.displayName ?? s.vehicle.name;
    const dueNote =
      ev.remainingKm != null
        ? `${ev.remainingKm} km resterend (stand ${Math.round(s.vehicle.currentKm ?? 0)} km, vervalt op ${Math.round(s.nextDueKm ?? 0)} km)`
        : ev.remainingDays != null
          ? `${ev.remainingDays} dagen resterend (vervalt ${s.nextDueAt?.toLocaleDateString("nl-NL")})`
          : "";
    const title = `Onderhoud ${s.type}: ${vehicleName}`;
    const body = `${STATE_LABELS[ev.state]} — ${dueNote}`;

    // Taak aanmaken (creator = voertuigeigenaar, anders admin).
    const creatorId = s.vehicle.ownerUserId ?? (adminId ??= await firstAdminId());
    if (creatorId) {
      await prisma.task.create({
        data: {
          title,
          description: body,
          priority: ev.state === "overdue" ? "high" : "medium",
          vehicleId: s.vehicle.id,
          creatorId,
          dueDate: s.nextDueAt,
        },
      });
      result.createdTasks++;
    }

    // In-app melding naar admins + eigenaar (patroon uit rules/events.ts).
    if (notifyInApp) {
      const recipients = await prisma.user.findMany({
        where: {
          OR: [
            { role: "admin" },
            ...(s.vehicle.ownerUserId ? [{ id: s.vehicle.ownerUserId }] : []),
          ],
          isActive: true,
        },
        select: { id: true },
      });
      if (recipients.length > 0) {
        await prisma.notification.createMany({
          data: recipients.map((r) => ({
            userId: r.id,
            title,
            body,
            severity: (ev.state === "overdue" ? "warning" : "info") as
              | "info"
              | "warning"
              | "critical",
            channel: "in_app" as const,
            dedupeKey: `maintenance:${s.id}`,
            dedupeCount: 1,
          })),
        });
        result.notified += recipients.length;
      }
    }

    // Afgehandeld markeren — ook zonder creator/ontvanger (idempotent).
    await prisma.maintenanceSchedule.update({
      where: { id: s.id },
      data: { notifiedAt: now },
    });
  }

  return result;
}
