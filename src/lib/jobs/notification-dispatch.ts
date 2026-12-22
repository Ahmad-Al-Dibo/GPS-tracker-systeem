// Meldcentrale dispatch-job (feature 4.6) — draait elke minuut (scripts/jobs.ts):
//  1. Retry: pending-deliveries met vervallen nextAttemptAt opnieuw proberen
//     (backoff tot MAX_DELIVERY_ATTEMPTS → definitief failed).
//  2. Escalatie: critical-events die na `escalationMinutes` nog niet erkend
//     zijn (status "new") → webhook naar het meldsysteem. Idempotent per
//     event: maximaal één webhook-delivery per eventId.
import { prisma } from "@/lib/db";
import {
  attemptDelivery,
  dispatchNotification,
  MAX_DELIVERY_ATTEMPTS,
} from "@/lib/notify/dispatch";

export type NotificationDispatchResult = {
  retried: number;
  sent: number;
  failed: number;
  escalations: number;
};

export async function runNotificationDispatch(
  now: Date = new Date()
): Promise<NotificationDispatchResult> {
  const result: NotificationDispatchResult = {
    retried: 0,
    sent: 0,
    failed: 0,
    escalations: 0,
  };

  // ── 1. Retry van openstaande verzendingen ──
  const pending = await prisma.notificationChannelDelivery.findMany({
    where: {
      status: "pending",
      nextAttemptAt: { lte: now },
      attempts: { lt: MAX_DELIVERY_ATTEMPTS },
    },
    orderBy: { nextAttemptAt: "asc" },
    take: 25,
    select: { id: true },
  });
  for (const p of pending) {
    result.retried++;
    const status = await attemptDelivery(p.id);
    if (status === "sent") result.sent++;
    else if (status === "failed") result.failed++;
  }

  // ── 2. Escalatie: critical zonder erkenning → webhook ──
  const settings = await prisma.settings.findUnique({
    where: { orgKey: "default" },
    select: { escalationMinutes: true, webhookUrl: true },
  });
  if (settings && settings.escalationMinutes > 0 && settings.webhookUrl) {
    const cutoff = new Date(now.getTime() - settings.escalationMinutes * 60_000);
    const stale = await prisma.event.findMany({
      where: {
        severity: "critical",
        status: "new", // "zonder erkenning" = nog niet in behandeling/genomen
        startTime: { lte: cutoff },
      },
      select: { id: true, vehicleId: true, ruleId: true, startTime: true },
      take: 20,
    });

    for (const ev of stale) {
      // Idempotent: niet twee keer escaleren voor hetzelfde event.
      const existing = await prisma.notificationChannelDelivery.findFirst({
        where: { channel: "webhook", eventId: ev.id },
        select: { id: true },
      });
      if (existing) continue;

      const vehicle = await prisma.ingestSource.findUnique({
        where: { id: ev.vehicleId },
        select: { name: true, displayName: true },
      });
      await dispatchNotification({
        title: `ESCALATIE: kritiek event niet erkend (${vehicle?.displayName ?? vehicle?.name ?? "voertuig"})`,
        body: `Critical event van ${ev.startTime.toLocaleString("nl-NL")} is na ${settings.escalationMinutes} minuten nog niet erkend (status: nieuw).`,
        severity: "critical",
        userIds: [],
        channels: ["webhook"],
        eventId: ev.id,
        dedupeKey: `escalation:${ev.id}`,
        meta: { eventId: ev.id, vehicleId: ev.vehicleId, kind: "escalation" },
      });
      result.escalations++;
    }
  }

  return result;
}
