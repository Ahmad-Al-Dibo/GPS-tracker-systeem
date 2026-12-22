// Runner: verwerkt alle openstaande planning-slots en logt uitvoeringen
// in JobRun. Idempotent op twee lagen:
//  1. Slot-niveau: unieke `slotKey` in de DB → een slot wordt nooit twee keer uitgevoerd.
//  2. Data-niveau: de job zelf is idempotent (dubbele uitvoering = zelfde resultaat).
import { prisma } from "@/lib/db";
import { getDueSlots, DEFAULT_DEADLINE_SCHEDULE } from "@/lib/jobs/schedule";
import { runDeadlineCheck } from "@/lib/jobs/deadline-check";
import { runLocationCheck } from "@/lib/jobs/location-check";
import { runMaintenanceCheck } from "@/lib/jobs/maintenance-check";

export const JOB_DEADLINE_CHECK = "deadline-check";
export const JOB_LOCATION_CHECK = "location-check";
export const JOB_MAINTENANCE_CHECK = "maintenance-check";

export type RunSummary = {
  processed: number;
  skipped: number;
  failed: number;
  results: { slot: string; [key: string]: string | number }[];
  detail: { slot: string; result?: Record<string, number>; error?: string }[];
};

function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: string }).code === "P2002"
  );
}

/**
 * Voert één planning-slot uit met volledige JobRun-boekhouding
 * (D6-fix: deze slot-loop stond woordelijk gekopieerd voor deadline-check én
 * location-check — elke wijziging aan de idempotentie moest 2× gedaan worden).
 * Uniek-slot-conflict (P2002) telt als `skipped`.
 */
async function executeSlot<T extends Record<string, number>>(
  summary: RunSummary,
  jobName: string,
  slotKey: string,
  fn: () => Promise<T>,
  logOk: (result: T) => void
): Promise<void> {
  let runId: string;
  try {
    const run = await prisma.jobRun.create({
      data: { jobName, slotKey, status: "running" },
    });
    runId = run.id;
  } catch (err) {
    if (isUniqueViolation(err)) {
      summary.skipped++;
      return;
    }
    throw err;
  }

  const startedAt = Date.now();
  try {
    const result = await fn();
    await prisma.jobRun.update({
      where: { id: runId },
      data: {
        status: "success",
        finishedAt: new Date(),
        durationMs: Date.now() - startedAt,
        result: result as unknown as Record<string, number>,
      },
    });
    summary.processed++;
    summary.results.push({ ...result, slot: slotKey });
    summary.detail.push({ slot: slotKey, result });
    logOk(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.jobRun
      .update({
        where: { id: runId },
        data: {
          status: "failed",
          finishedAt: new Date(),
          durationMs: Date.now() - startedAt,
          error: message,
        },
      })
      .catch(() => undefined);
    summary.failed++;
    summary.detail.push({ slot: slotKey, error: message });
    console.error(`[jobs] ${slotKey} → MISLUKT: ${message}`);
  }
}

function scheduleFromEnv(): string[] | undefined {
  const raw = process.env.DEADLINE_SCHEDULE;
  if (!raw) return undefined;
  const list = raw
    .split(",")
    .map((s) => s.trim())
    .filter((s) => /^\d{2}:\d{2}$/.test(s));
  return list.length > 0 ? list : undefined;
}

/**
 * Voert alle vervallen planning-slots uit t/m `now`.
 * Gemiste controles (daemon lag stil) worden automatisch ingehaald;
 * reeds verwerkte slots worden overgeslagen.
 */
export async function runDueJobs(opts?: {
  now?: Date;
  timeZone?: string;
  schedule?: string[];
  lookbackDays?: number;
}): Promise<RunSummary> {
  const now = opts?.now ?? new Date();
  const schedule = opts?.schedule ?? scheduleFromEnv() ?? DEFAULT_DEADLINE_SCHEDULE;

  const settings = await prisma.settings.findUnique({ where: { orgKey: "default" } });
  const timeZone = opts?.timeZone ?? settings?.timezone ?? "Europe/Amsterdam";

  const slots = getDueSlots(JOB_DEADLINE_CHECK, now, schedule, timeZone, opts?.lookbackDays);

  const summary: RunSummary = {
    processed: 0,
    skipped: 0,
    failed: 0,
    results: [] as RunSummary["results"],
    detail: [],
  };

  for (const slot of slots) {
    // Slot-niveau idempotentie via executeSlot (unieke constraint + boekhouding).
    await executeSlot(
      summary,
      JOB_DEADLINE_CHECK,
      slot.key,
      // Evalueren tegen de echte uitvoeringstijd (niet de historische slot-tijd):
      // de controleslag gebeurt nu en moet de huidige staat markeren.
      () => runDeadlineCheck(now),
      (result) =>
        console.log(
          `[jobs] ${slot.key} → ok (overdue: ${result.markedOverdue}, hersteld: ${result.recovered}, gemeld: ${result.notified})`
        )
    );
  }

  // ── Locatiecontroles (taakvalidaties): dynamische slots = unieke atTimes ──
  const withTime = await prisma.taskValidation.findMany({
    where: { enabled: true, atTime: { not: null } },
    select: { atTime: true },
  });
  const locSchedule = [...new Set(withTime.map((v) => v.atTime as string))].sort();
  if (locSchedule.length > 0) {
    const locSlots = getDueSlots(JOB_LOCATION_CHECK, now, locSchedule, timeZone, opts?.lookbackDays);
    for (const slot of locSlots) {
      await executeSlot(
        summary,
        JOB_LOCATION_CHECK,
        slot.key,
        () => runLocationCheck(now, timeZone),
        (result) =>
          console.log(
            `[jobs] ${slot.key} → locatiecontrole (geëvalueerd: ${result.evaluated}, ok: ${result.ok}, overtreden: ${result.violated}, gemeld: ${result.notified})`
          )
      );
    }
  }

  // ── Onderhouds-check (feature 4.2): naderend/vervallen onderhoud ──
  // Dezelfde slots als de deadline-controle (2×/dag); de job zelf is
  // idempotent via notifiedAt, dus meerdere uitvoeringen geven geen dubbele
  // taken of meldingen.
  const maintSlots = getDueSlots(JOB_MAINTENANCE_CHECK, now, schedule, timeZone, opts?.lookbackDays);
  for (const slot of maintSlots) {
    await executeSlot(
      summary,
      JOB_MAINTENANCE_CHECK,
      slot.key,
      () => runMaintenanceCheck(now),
      (result) =>
        console.log(
          `[jobs] ${slot.key} → onderhoud (bekeken: ${result.evaluated}, nadert: ${result.soon}, vervallen: ${result.overdue}, taken: ${result.createdTasks}, gemeld: ${result.notified})`
        )
    );
  }

  return summary;
}
