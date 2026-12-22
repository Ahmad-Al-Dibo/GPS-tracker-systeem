// Event-detectie: maakt events aan bij overtredingen met GPS-bewijs
import { prisma } from "@/lib/db";
import {
  evaluateRules,
  loadActiveRules,
  type RuleWithConditions,
  type RuleEvaluation,
} from "@/lib/rules/engine";
import type { IngestSource } from "@prisma/client";
import { dispatchNotification } from "@/lib/notify/dispatch";

const ONGOING_COOLDOWN_MS = 5 * 60 * 1000; // Geen nieuw event voor zelfde regel binnen 5 min

/**
 * Verwerkt een nieuw GPS-punt: evalueert regels en maakt events aan.
 * Roep aan vanuit de ingest-pipeline.
 */
export async function processIngest(
  source: IngestSource,
  rules?: RuleWithConditions[]
) {
  const activeRules = rules ?? (await loadActiveRules());
  const evaluations = await evaluateRules(source, activeRules);

  for (const evalResult of evaluations) {
    await handleViolation(source, evalResult);
  }
}

async function handleViolation(
  source: IngestSource,
  evaluation: RuleEvaluation
) {
  const { rule, measuredValue, threshold, latitude, longitude } = evaluation;

  if (!rule.createEvent) return;

  // B27-fix: cooldown-check en create stonden los van elkaar — twee
  // gelijktijdige ingests voor hetzelfde voertuig zochten allebei "niets" en
  // maakten beide een event (geen unieke constraint op vehicle+rule+startTime).
  // Nu in één transactie met een rij-lock op het voertuig: gelijktijdige
  // verwerking van hetzelfde voertuig serialiseert, andere voertuigen niet.
  const event = await prisma.$transaction(async (tx) => {
    await tx.ingestSource.update({
      where: { id: source.id },
      data: { updatedAt: new Date() },
    });

    // Dubbele-events voorkomen: check of er al een open event is voor deze regel+voertuig
    const recentEvent = await tx.event.findFirst({
      where: {
        vehicleId: source.id,
        ruleId: rule.id,
        status: { in: ["new", "under_review"] },
        startTime: { gte: new Date(Date.now() - ONGOING_COOLDOWN_MS) },
      },
      orderBy: { startTime: "desc" },
    });

    if (recentEvent) {
      // Event al actief — duur bijwerken
      const durationSec = Math.floor(
        (Date.now() - recentEvent.startTime.getTime()) / 1000
      );
      await tx.event.update({
        where: { id: recentEvent.id },
        data: {
          durationSec,
          endTime: new Date(),
          latitude: latitude ?? recentEvent.latitude,
          longitude: longitude ?? recentEvent.longitude,
          measuredValue: measuredValue ?? recentEvent.measuredValue,
        },
      });
      return null;
    }

    // Nieuw event aanmaken
    return tx.event.create({
      data: {
        vehicleId: source.id,
        ruleId: rule.id,
        ruleVersion: rule.version,
        severity: rule.severity,
        status: "new",
        startTime: source.sampledAt ?? source.receivedAt,
        measuredValue,
        threshold,
        latitude,
        longitude,
      },
    });
  });

  if (!event) return; // bestaand event bijgewerkt

  // GPS-bewijs: pre-event punten ophalen
  await captureEvidence(event.id, source.id, rule);

  // Notificatie
  if (rule.notifyInApp) {
    await createNotifications(event.id, source, rule, measuredValue, threshold);
  }

  // Taak aanmaken indien ingesteld
  if (rule.createTask && rule.taskTitle) {
    // B13-fix: getFirstAdminId kon "" retourneren (geen admin in de DB) →
    // creatorId "" = FK-fout → throw → taak ontbreekt + rauwe stack in de log.
    const creatorId = source.ownerUserId ?? (await getFirstAdminId());
    if (creatorId) {
      await prisma.task.create({
        data: {
          title: rule.taskTitle.replace("{vehicle}", source.displayName ?? source.name),
          description: `Automatisch aangemaakt door regel "${rule.name}"`,
          priority: rule.severity === "critical" ? "urgent" : "high",
          vehicleId: source.id,
          eventId: event.id,
          creatorId,
        },
      });
    } else {
      console.warn(
        `[rules] taak overgeslagen: geen geldige creator (regel ${rule.id}, voertuig ${source.id})`
      );
    }
  }
}

/**
 * Slaat GPS-bewijspunten op: pre-event (laatste N punten) + event-punten.
 * Post-event punten worden later toegevoegd (zie finalizeEvent).
 */
async function captureEvidence(
  eventId: string,
  sourceId: string,
  rule: { preEventPoints: number }
) {
  // Pre-event: laatste N IngestPoint's vóór het event
  const prePoints = await prisma.ingestPoint.findMany({
    where: { sourceId },
    orderBy: { sampledAt: "desc" },
    take: Math.min(rule.preEventPoints, 100),
  });

  const eventPoints = prePoints.reverse().map((p) => ({
    eventId,
    latitude: p.latitude,
    longitude: p.longitude,
    speedMps: p.speedMps,
    accuracyMeters: p.accuracyMeters,
    sampledAt: p.sampledAt,
    phase: "pre" as const,
  }));

  if (eventPoints.length > 0) {
    await prisma.eventPoint.createMany({ data: eventPoints });
  }
}

/**
 * Voegt post-event punten toe wanneer een event wordt opgelost.
 * Roep aan vanuit de event-resolve workflow.
 */
export async function addPostEventPoints(
  eventId: string,
  sourceId: string,
  postCount: number
) {
  // Haal laatste N punten na de event-tijd
  const event = await prisma.event.findUnique({ where: { id: eventId } });
  if (!event) return;

  const postPoints = await prisma.ingestPoint.findMany({
    where: {
      sourceId,
      sampledAt: { gt: event.endTime ?? event.startTime },
    },
    orderBy: { sampledAt: "asc" },
    take: Math.min(postCount, 50),
  });

  if (postPoints.length > 0) {
    await prisma.eventPoint.createMany({
      data: postPoints.map((p) => ({
        eventId,
        latitude: p.latitude,
        longitude: p.longitude,
        speedMps: p.speedMps,
        accuracyMeters: p.accuracyMeters,
        sampledAt: p.sampledAt,
        phase: "post" as const,
      })),
    });
  }
}

async function createNotifications(
  eventId: string,
  source: IngestSource,
  rule: {
    id: string;
    name: string;
    severity: string;
    notificationMessage?: string | null;
    notifyChannels?: string[];
  },
  measuredValue?: number,
  threshold?: number
) {
  // Stuur naar alle admins + eigenaar van het voertuig
  const recipients = await prisma.user.findMany({
    where: {
      OR: [
        { role: "admin" },
        ...(source.ownerUserId ? [{ id: source.ownerUserId }] : []),
      ],
      isActive: true,
    },
    select: { id: true },
  });
  if (recipients.length === 0) return;

  const valueStr =
    measuredValue != null ? ` (${Math.round(measuredValue)}${threshold != null ? ` > ${Math.round(threshold)}` : ""})` : "";

  // Eigen meldingstekst van de regel (placeholder {vehicle}) of standaard
  const vehicleName = source.displayName ?? source.name;
  const body = rule.notificationMessage
    ? rule.notificationMessage.replace(/\{vehicle\}/g, vehicleName)
    : `Voertuig ${vehicleName} heeft regel "${rule.name}" overtreden.`;

  // ── Voorkeuren (feature 4.12) ────────────────────────────────
  const prefs = await prisma.notificationPreference.findMany({
    where: { userId: { in: recipients.map((r) => r.id) } },
  });
  const prefByUser = new Map(prefs.map((p) => [p.userId, p]));

  const sevRank: Record<string, number> = { info: 0, warning: 1, critical: 2 };
  const ruleSeverity = rule.severity in sevRank ? rule.severity : "warning";

  // Stil-uren (alleen voor info-meldingen) — uur in de org-timezone.
  let quietHour: number | null = null;
  if (ruleSeverity === "info" && prefs.some((p) => p.quietHoursStart != null)) {
    const settings = await prisma.settings.findUnique({
      where: { orgKey: "default" },
      select: { timezone: true },
    });
    try {
      quietHour = Number(
        new Intl.DateTimeFormat("nl-NL", {
          timeZone: settings?.timezone ?? "Europe/Amsterdam",
          hour: "numeric",
          hour12: false,
        }).format(new Date())
      );
    } catch {
      quietHour = null; // onbekende timezone → geen stil-uren
    }
  }
  const inQuietHours = (start: number, end: number) =>
    quietHour != null && (start === end ? false : start < end ? quietHour >= start && quietHour < end : quietHour >= start || quietHour < end);

  const now = new Date();

  // ── Dedupe (feature 4.12): identieke melding binnen 10 min → teller ──
  const DEDUPE_WINDOW_MS = 10 * 60_000;
  const dedupeKey = `rule:${rule.id}:vehicle:${source.id}`;

  const base = {
    body,
    severity: ruleSeverity as "info" | "warning" | "critical",
    eventId,
    channel: "in_app" as const,
  };
  const title = `${rule.name}: ${vehicleName}${valueStr}`;

  const wanted = recipients
    .filter((r) => {
      const pref = prefByUser.get(r.id);
      if (!pref) return true; // geen voorkeuren → standaard gedrag
      if ((sevRank[ruleSeverity] ?? 1) < (sevRank[pref.minSeverity] ?? 0)) return false;
      if (
        ruleSeverity === "info" &&
        pref.quietHoursStart != null &&
        pref.quietHoursEnd != null &&
        inQuietHours(pref.quietHoursStart, pref.quietHoursEnd)
      )
        return false;
      return true;
    })
    .map((r) => ({ userId: r.id, ...base, title }));

  if (wanted.length === 0) return;

  // Bestaande ongelezen melding met dezelfde sleutel in het venster?
  const existing = await prisma.notification.findMany({
    where: {
      userId: { in: wanted.map((w) => w.userId) },
      dedupeKey,
      isRead: false,
      archived: false,
      createdAt: { gte: new Date(now.getTime() - DEDUPE_WINDOW_MS) },
    },
    select: { id: true, userId: true },
  });
  const existingByUser = new Map(existing.map((e) => [e.userId, e.id]));
  const toCreate = wanted.filter((w) => !existingByUser.has(w.userId));

  // Teller bijwerken voor bestaande; nieuwe rijen aanmaken.
  if (existing.length > 0) {
    await prisma.notification.updateMany({
      where: { id: { in: existing.map((e) => e.id) } },
      data: { dedupeCount: { increment: 1 }, lastSeenAt: now },
    });
  }
  if (toCreate.length > 0) {
    await prisma.notification.createMany({
      data: toCreate.map((w) => ({ ...w, dedupeKey, dedupeCount: 1 })),
    });
  }

  // ── Meldcentrale-kanalen (feature 4.6) ─────────────────────
  // Extra kanalen uit de regel (notifyChannels); critical krijgt altijd
  // direct een e-mail erbij (escalatie naar webhook volgt in de dispatch-job
  // als het event X minuten niet erkend wordt).
  const extra = (rule.notifyChannels ?? ["in_app"]).filter(
    (c): c is "email" | "webhook" => c === "email" || c === "webhook"
  );
  if (ruleSeverity === "critical" && !extra.includes("email")) extra.push("email");
  if (extra.length > 0) {
    await dispatchNotification({
      title: `${rule.name}: ${vehicleName}${valueStr}`,
      body,
      severity: ruleSeverity as "info" | "warning" | "critical",
      userIds: wanted.map((w) => w.userId),
      channels: extra,
      eventId,
      dedupeKey,
      meta: {
        rule: rule.name,
        vehicle: vehicleName,
        vehicleId: source.id,
        kind: "rule_violation",
      },
    });
  }
}

async function getFirstAdminId(): Promise<string | null> {
  const admin = await prisma.user.findFirst({
    where: { role: "admin" },
    select: { id: true },
  });
  // B13-fix: "" als terugval gaf een FK-fout bij task.create; null laat de
  // aanroeper de taak bewust overslaan.
  return admin?.id ?? null;
}

/**
 * Periodieke check: markeert "stale/offline" events en sluit events
 * die te lang without updates zijn. Roep aan met een interval.
 */
export async function processStaleEvents() {
  const staleThresholdMs = 5 * 60 * 1000;
  const staleEvents = await prisma.event.findMany({
    where: {
      status: { in: ["new", "under_review"] },
      endTime: { lt: new Date(Date.now() - staleThresholdMs) },
    },
  });

  for (const event of staleEvents) {
    // Als voertuig weer normaal rapporteert, sluit event
    const source = await prisma.ingestSource.findUnique({
      where: { id: event.vehicleId },
    });
    if (!source) continue;

    const age = Date.now() - source.receivedAt.getTime();
    if (age < 120_000) {
      // Voertuig rapporteert weer — event is voorbij
      await prisma.event.update({
        where: { id: event.id },
        data: { status: "resolved", resolvedAt: new Date(), endTime: new Date() },
      });
      // Post-event punten toevoegen
      const rule = await prisma.rule.findUnique({
        where: { id: event.ruleId },
      });
      if (rule) {
        await addPostEventPoints(event.id, event.vehicleId, rule.postEventPoints);
      }
    }
  }
}
