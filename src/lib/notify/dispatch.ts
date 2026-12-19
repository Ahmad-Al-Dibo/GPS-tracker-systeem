// Meldcentrale dispatch-laag (feature 4.6) — één plek voor alle kanalen:
//  - in_app : notification-rijen (bestaand gedrag)
//  - email  : SMTP via nodemailer (config uit .env: SMTP_HOST/…)
//  - webhook: POST met HMAC-SHA256-signature (config in Settings)
//
// Email/webhook gaan als `NotificationChannelDelivery` (status pending) door
// de dispatch-job (lib/jobs/notification-dispatch) met backoff-retry tot
// MAX_ATTEMPTS; de eerste poging gebeurt direct in dispatchNotification voor
// snelheid.
import { prisma } from "@/lib/db";
import { createTransport } from "nodemailer";
import { sendNotification } from "web-push";
import crypto from "node:crypto";
import type { Prisma, Severity } from "@prisma/client";

export type Channel = "in_app" | "email" | "webhook" | "push";

export type DispatchInput = {
  title: string;
  body?: string | null;
  severity?: Severity;
  /** Gebruikers voor in_app; voor email worden de e-mailadressen gebruikt. */
  userIds: string[];
  channels?: Channel[];
  eventId?: string | null;
  dedupeKey?: string | null;
  /** Extra velden voor de webhook-payload. */
  meta?: Record<string, string | number | null>;
};

export type DispatchResult = {
  inApp: number;
  email: number;
  webhook: number;
  push: number;
  skipped: number;
};

/** Max. verzendpogingen per delivery (daarna definitief failed). */
export const MAX_DELIVERY_ATTEMPTS = 5;
/** Dedupe-venster: identieke melding binnen deze tijd → één verzending. */
const DEDUPE_WINDOW_MS = 10 * 60_000;

export function smtpConfigured(): boolean {
  return !!process.env.SMTP_HOST;
}

function mailer() {
  return createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: process.env.SMTP_SECURE === "true",
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
      : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
  });
}

/** HMAC-SHA256 signature over de exacte payload-bytes (hex). */
export function signWebhook(payload: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(payload).digest("hex");
}

/** Backoff: 1 min, 2, 4, 8, 16 min (gecapteerd op 1 uur). */
function backoffMs(attempts: number): number {
  return Math.min(60_000 * 2 ** Math.max(0, attempts - 1), 3_600_000);
}

/** Voer één delivery daadwerkelijk uit + bijgewerkte status. */
export async function attemptDelivery(id: string): Promise<"sent" | "failed" | "pending"> {
  const d = await prisma.notificationChannelDelivery.findUnique({ where: { id } });
  if (!d) return "failed";
  if (d.status !== "pending") return d.status === "sent" ? "sent" : "failed";

  const attempts = d.attempts + 1;
  try {
    if (d.channel === "email") {
      if (!smtpConfigured()) throw new Error("SMTP niet geconfigureerd (SMTP_HOST ontbreekt)");
      const info = await mailer().sendMail({
        from: process.env.SMTP_FROM ?? process.env.SMTP_USER ?? "noreply@gps.local",
        to: d.target,
        subject: d.title,
        text: d.body ?? "",
      });
      void info;
    } else if (d.channel === "webhook") {
      const secret = process.env.WEBHOOK_SECRET_OVERRIDE ?? undefined;
      const settings = await prisma.settings.findUnique({
        where: { orgKey: "default" },
        select: { webhookSecret: true },
      });
      const hmacSecret = secret ?? settings?.webhookSecret ?? "";
      const payload = JSON.stringify({
        title: d.title,
        body: d.body,
        severity: d.severity,
        eventId: d.eventId,
        meta: (d.meta ?? undefined) as Record<string, unknown> | undefined,
        sentAt: new Date().toISOString(),
        deliveryId: d.id,
      });
      const res = await fetch(d.target, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(hmacSecret ? { "X-GPS-Signature": `sha256=${signWebhook(payload, hmacSecret)}` } : {}),
        },
        body: payload,
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`webhook antwoordde ${res.status}`);
    } else if (d.channel === "push") {
      // Web Push (feature 4.7): subscription van het apparaat ophalen en
      // via VAPID versturen.
      const sub = await prisma.pushSubscription.findUnique({
        where: { endpoint: d.target },
        select: { p256dh: true, auth: true },
      });
      if (!sub) {
        // Subscription bestaat niet meer → afhandelen zonder retry.
        await prisma.notificationChannelDelivery.update({
          where: { id },
          data: { status: "sent", attempts, lastError: "subscription bestond niet meer" },
        });
        return "sent";
      }
      if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) {
        throw new Error("VAPID niet geconfigureerd");
      }
      try {
        await sendNotification(
          { endpoint: d.target, keys: { p256dh: sub.p256dh, auth: sub.auth } },
          JSON.stringify({ title: d.title, body: d.body ?? "", severity: d.severity }),
          {
            vapidDetails: {
              subject: process.env.VAPID_SUBJECT ?? "mailto:admin@gps.local",
              publicKey: process.env.VAPID_PUBLIC_KEY,
              privateKey: process.env.VAPID_PRIVATE_KEY,
            },
            TTL: 3600,
          }
        );
      } catch (err) {
        // 404/410: de browser gaf de subscription op → opruimen, geen retry.
        const statusCode = (err as { statusCode?: number }).statusCode;
        if (statusCode === 404 || statusCode === 410) {
          await prisma.pushSubscription.delete({ where: { endpoint: d.target } }).catch(() => undefined);
          await prisma.notificationChannelDelivery.update({
            where: { id },
            data: {
              status: "sent",
              attempts,
              lastError: `subscription verlopen (${statusCode}) en verwijderd`,
            },
          });
          return "sent";
        }
        throw err;
      }
    } else {
      throw new Error(`onbekend kanaal ${d.channel}`);
    }

    await prisma.notificationChannelDelivery.update({
      where: { id },
      data: { status: "sent", attempts, sentAt: new Date(), lastError: null },
    });
    return "sent";
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const exhausted = attempts >= MAX_DELIVERY_ATTEMPTS;
    await prisma.notificationChannelDelivery.update({
      where: { id },
      data: {
        status: exhausted ? "failed" : "pending",
        attempts,
        lastError: message,
        ...(exhausted
          ? {}
          : { nextAttemptAt: new Date(Date.now() + backoffMs(attempts)) }),
      },
    });
    return exhausted ? "failed" : "pending";
  }
}

/**
 * Verstuur een melding over de opgegeven kanalen.
 * in_app → notification-rijen; email/webhook → deliveries met directe eerste
 * poging (mislukt → retry door de dispatch-job).
 */
export async function dispatchNotification(input: DispatchInput): Promise<DispatchResult> {
  const channels: Channel[] =
    input.channels && input.channels.length > 0 ? input.channels : ["in_app"];
  const result: DispatchResult = { inApp: 0, email: 0, webhook: 0, push: 0, skipped: 0 };

  const settings = await prisma.settings.findUnique({
    where: { orgKey: "default" },
    select: { notifyInApp: true, webhookUrl: true },
  });

  // ── in_app ──
  if (channels.includes("in_app") && settings?.notifyInApp !== false) {
    const rows = input.userIds.map((userId) => ({
      userId,
      title: input.title,
      body: input.body ?? null,
      severity: (input.severity ?? "info") as Severity,
      eventId: input.eventId ?? null,
      channel: "in_app" as const,
      dedupeKey: input.dedupeKey ?? null,
      dedupeCount: 1,
    }));
    if (rows.length > 0) {
      await prisma.notification.createMany({ data: rows });
      result.inApp = rows.length;
    }
  }

  const dedupe = async (channel: Channel, target: string): Promise<boolean> => {
    if (!input.dedupeKey) return false;
    const existing = await prisma.notificationChannelDelivery.findFirst({
      where: {
        channel,
        target,
        dedupeKey: input.dedupeKey,
        createdAt: { gte: new Date(Date.now() - DEDUPE_WINDOW_MS) },
        status: { in: ["pending", "sent"] },
      },
      select: { id: true },
    });
    return !!existing;
  };

  const enqueue = async (
    channel: Channel,
    target: string
  ): Promise<void> => {
    if (await dedupe(channel, target)) {
      result.skipped++;
      return;
    }
    const delivery = await prisma.notificationChannelDelivery.create({
      data: {
        channel,
        target,
        title: input.title,
        body: input.body ?? null,
        severity: (input.severity ?? "info") as Severity,
        meta: (input.meta ?? undefined) as Prisma.InputJsonValue | undefined,
        eventId: input.eventId ?? null,
        dedupeKey: input.dedupeKey ?? null,
      },
    });
    const status = await attemptDelivery(delivery.id);
    if (channel === "email") result.email++;
    else if (channel === "webhook") result.webhook++;
    else if (channel === "push") result.push++;
    void status;
  };

  // ── email: per actieve ontvanger met adres ──
  if (channels.includes("email") && input.userIds.length > 0) {
    const users = await prisma.user.findMany({
      where: { id: { in: input.userIds }, isActive: true },
      select: { email: true },
    });
    for (const u of users) {
      if (u.email) await enqueue("email", u.email);
    }
  }

  // ── webhook: één verzending naar de geconfigureerde URL ──
  if (channels.includes("webhook")) {
    if (settings?.webhookUrl) {
      await enqueue("webhook", settings.webhookUrl);
    } else {
      result.skipped++;
    }
  }

  // ── push: per apparaat-subscription van de ontvangers ──
  if (channels.includes("push") && input.userIds.length > 0) {
    const subs = await prisma.pushSubscription.findMany({
      where: { userId: { in: input.userIds } },
      select: { endpoint: true },
    });
    for (const s of subs) {
      await enqueue("push", s.endpoint);
    }
    if (subs.length === 0) result.skipped++;
  }

  return result;
}
