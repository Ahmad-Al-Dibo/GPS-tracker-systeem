// Locatiecontrole-job: taakvalidaties "auto moet op locatie zijn om HH:mm".
// Idempotent via twee lagen: checkedAt (geëvalueerd voor dit doelmoment) en
// violatedNotifiedAt (melding maximaal één keer per doelmoment).
import { prisma } from "@/lib/db";
import { haversineDistance } from "@/lib/distance";
import { zonedToInstant, localDateKey } from "@/lib/jobs/schedule";

export type LocationCheckResult = {
  evaluated: number;
  ok: number;
  violated: number;
  notified: number;
  skipped: number;
};

/// Venster rond het doelmoment waarbinnen een GPS-punt geldt (ms).
const POSITION_WINDOW_MS = 10 * 60_000;
/// Hoe lang terug een gemist doelmoment nog geëvalueerd wordt.
const LOOKBACK_MS = 7 * 24 * 3600_000;

/**
 * Doel-instant van een validatie:
 * - met vervaldatum: atTime op de lokale datum van de vervaldatum;
 * - zonder: meest recente dagelijkse voorkomen van atTime ≤ nu.
 */
export function validationTarget(
  atTime: string,
  dueDate: Date | null,
  now: Date,
  tz: string
): Date {
  if (dueDate) return zonedToInstant(localDateKey(dueDate, tz), atTime, tz);
  const today = zonedToInstant(localDateKey(now, tz), atTime, tz);
  if (today <= now) return today;
  return zonedToInstant(localDateKey(new Date(now.getTime() - 86_400_000), tz), atTime, tz);
}

type PendingValidation = {
  id: string;
  atTime: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  geocodeLabel: string | null;
  message: string | null;
  radiusM: number;
  checkedAt: Date | null;
  violatedNotifiedAt: Date | null;
  task: {
    id: string;
    title: string;
    vehicleId: string | null;
    dueDate: Date | null;
    assigneeId: string | null;
    creatorId: string | null;
    vehicle: { displayName: string | null; name: string } | null;
  };
};

/**
 * Evalueert alle vervallen locatievalidaties tegen `now`.
 * Zoekt het GPS-punt het dichtst bij het doelmoment (±10 min) en vergelijkt
 * de afstand met `radiusM`. Bij overschrijding: melding (eigen tekst met
 * {vehicle}, anders automatisch bericht) → violatedNotifiedAt zetten.
 */
export async function runLocationCheck(now: Date, tz: string): Promise<LocationCheckResult> {
  const result: LocationCheckResult = { evaluated: 0, ok: 0, violated: 0, notified: 0, skipped: 0 };

  const pending = await prisma.taskValidation.findMany({
    where: {
      enabled: true,
      type: "location_at_time",
      atTime: { not: null },
      geocodeStatus: "valid",
      latitude: { not: null },
      longitude: { not: null },
      task: { status: { notIn: ["done", "cancelled"] }, vehicleId: { not: null } },
    },
    include: {
      task: {
        select: {
          id: true,
          title: true,
          vehicleId: true,
          dueDate: true,
          assigneeId: true,
          creatorId: true,
          vehicle: { select: { displayName: true, name: true } },
        },
      },
    },
  });

  for (const v of pending as PendingValidation[]) {
    if (!v.atTime || v.latitude == null || v.longitude == null || !v.task.vehicleId) {
      result.skipped++;
      continue;
    }
    const target = validationTarget(v.atTime, v.task.dueDate, now, tz);
    if (target > now) {
      result.skipped++; // nog niet tijd
      continue;
    }
    if (now.getTime() - target.getTime() > LOOKBACK_MS) {
      result.skipped++; // te oud (gemist)
      continue;
    }
    if (v.checkedAt && v.checkedAt >= target) {
      result.skipped++; // al geëvalueerd voor dit doelmoment
      continue;
    }

    result.evaluated++;

    // GPS-punt het dichtst bij het doelmoment (±10 min)
    const points = await prisma.ingestPoint.findMany({
      where: {
        sourceId: v.task.vehicleId,
        sampledAt: { gte: new Date(target.getTime() - POSITION_WINDOW_MS), lte: new Date(target.getTime() + POSITION_WINDOW_MS) },
      },
      orderBy: { sampledAt: "desc" },
      take: 1,
      select: { latitude: true, longitude: true },
    });
    const point = points[0] ?? null;
    const distanceM = point
      ? haversineDistance(point.latitude, point.longitude, v.latitude, v.longitude)
      : null;
    const ok = distanceM != null && distanceM <= v.radiusM;

    await prisma.taskValidation.update({
      where: { id: v.id },
      data: { checkedAt: now, lastResult: ok ? "ok" : "violated" },
    });

    if (ok) {
      result.ok++;
      continue;
    }

    result.violated++;

    // Melding (idempotent via violatedNotifiedAt)
    if (v.violatedNotifiedAt) continue;

    const vehicleName = v.task.vehicle?.displayName ?? v.task.vehicle?.name ?? "het voertuig";
    const distanceStr = distanceM != null ? `${Math.round(distanceM)} m afstand` : "positie onbekend";
    const body = v.message
      ? v.message.replace(/\{vehicle\}/g, vehicleName)
      : `Voertuig ${vehicleName} was om ${v.atTime} niet op "${v.address}" (${distanceStr}).`;

    const recipients = await prisma.user.findMany({
      where: {
        OR: [
          { role: "admin" },
          ...(v.task.assigneeId ? [{ id: v.task.assigneeId }] : []),
          ...(v.task.creatorId ? [{ id: v.task.creatorId }] : []),
        ],
        isActive: true,
      },
      select: { id: true },
    });

    if (recipients.length > 0) {
      await prisma.notification.createMany({
        data: recipients.map((r) => ({
          userId: r.id,
          title: `Locatiecontrole: ${v.task.title}`,
          body,
          severity: "warning" as const,
          channel: "in_app" as const,
        })),
      });
      result.notified += recipients.length;
    }

    await prisma.taskValidation.update({
      where: { id: v.id },
      data: { violatedNotifiedAt: now },
    });
  }

  return result;
}
