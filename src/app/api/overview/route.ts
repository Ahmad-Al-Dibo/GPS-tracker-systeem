// GET /api/overview — dashboard-statistieken
import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";
import { sourceTrackingState, liveSpeedKmh } from "@/lib/tracking-state";

export async function GET() {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const now = Date.now();

  const where: Record<string, unknown> =
    auth.user.role === "admin" ? {} : { ownerUserId: auth.user.id };
  // Soft delete: verwijderde voertuigen tellen niet mee
  where.deletedAt = null;

  // Alleen de velden die de tellingen gebruiken: geen Json/description/
  // voertuigvelden over de hele vloot heen slepen bij elke dashboard-poll.
  const sources = await prisma.ingestSource.findMany({
    where,
    select: { id: true, latitude: true, receivedAt: true, sampledAt: true, speedMps: true },
  });
  const sourceIds = sources.map((s) => s.id);

  const [openEvents, openTasks, recentEvents, unreadNotifs] =
    await Promise.all([
      prisma.event.count({
        where: {
          status: { in: ["new", "under_review"] },
          // Tenancy (B2-fix): niet-admins tellen alleen events van eigen
          // voertuigen — eerder werd het geheel geteld naast de eigen lijst.
          vehicle: {
            deletedAt: null,
            ...(auth.user.role === "admin" ? {} : { ownerUserId: auth.user.id }),
          },
        },
      }),
      prisma.task.count({
        where: {
          status: { in: ["open", "in_progress", "overdue"] },
          // Tenancy (B2-fix): eigen taken = gecreëerd óf toegewezen.
          ...(auth.user.role === "admin"
            ? {}
            : { OR: [{ assigneeId: auth.user.id }, { creatorId: auth.user.id }] }),
        },
      }),
      prisma.event.findMany({
        where: { vehicleId: { in: sourceIds } },
        include: { rule: { select: { name: true } }, vehicle: { select: { displayName: true, name: true } } },
        orderBy: { startTime: "desc" },
        take: 10,
      }),
      prisma.notification.count({
        where: { userId: auth.user.id, isRead: false },
      }),
    ]);

  const total = sources.length;
  // Centrale staat: "online" = vers; alles daarbuiten = offline voor de telling.
  const isLive = (s: { latitude: number | null; receivedAt: Date; sampledAt: Date | null }) =>
    sourceTrackingState(s) === "online";
  const online = sources.filter(isLive).length;
  const offline = total - online;
  const moving = sources.filter(
    (s: { latitude: number | null; receivedAt: Date; sampledAt: Date | null; speedMps: number | null }) =>
      isLive(s) && liveSpeedKmh("online", s.speedMps) != null && (s.speedMps ?? 0) >= 1.0
  ).length;
  const stationary = online - moving;

  return NextResponse.json({
    totalVehicles: total,
    online,
    offline,
    moving,
    stationary,
    openEvents,
    openTasks,
    unreadNotifications: unreadNotifs,
    recentEvents: recentEvents.map((e) => ({
      id: e.id,
      vehicleName: e.vehicle.displayName ?? e.vehicle.name,
      ruleName: e.rule.name,
      severity: e.severity,
      status: e.status,
      startTime: e.startTime.toISOString(),
      measuredValue: e.measuredValue,
    })),
    serverTime: new Date(now).toISOString(),
  });
}
