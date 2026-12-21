/**
 * Planner voor background jobs.
 *
 * Gebruik:
 *   npm run jobs:once     — één controleslag en stoppen (voor cron/Task Scheduler)
 *   npm run jobs          — daemon: elke 60 seconden controleren op openstaande slots
 *
 * Bedrijfsregel: deadline-controle 2× per dag (09:00/21:00, tijdzone uit
 * Instellingen). Krachtens de slot-idempotentie is het veilig om vaker of
 * minder vaak te starten: gemiste slots worden ingehaald, dubbele niet opnieuw gedraaid.
 */
import { runDueJobs, JOB_DEADLINE_CHECK } from "@/lib/jobs/runner";
import { runRetentionCleanup } from "@/lib/jobs/retention";
import { runNotificationDispatch } from "@/lib/jobs/notification-dispatch";
import { runReportDispatch } from "@/lib/jobs/report-dispatch";
import { runTripCheck } from "@/lib/jobs/trip-check";
import { runApkCheck } from "@/lib/jobs/apk-check";
import { processStaleEvents } from "@/lib/rules/events";
import { prisma } from "@/lib/db";

const INTERVAL_MS = 60_000;

/** Retention-slot per dag; slotKey-idempotentie voorkomt dubbele uitvoering. */
async function runRetentionSlot(label: string) {
  const slotKey = `retention-cleanup@${new Date().toISOString().slice(0, 10)}`;
  try {
    await prisma.jobRun.create({
      data: { jobName: "retention-cleanup", slotKey, status: "running" },
    });
  } catch {
    return; // slot vandaag al gedraaid (unique constraint)
  }
  const startedAt = Date.now();
  try {
    const result = await runRetentionCleanup();
    await prisma.jobRun.update({
      where: { slotKey },
      data: {
        status: "success",
        finishedAt: new Date(),
        durationMs: Date.now() - startedAt,
        result: result as unknown as Record<string, number>,
      },
    });
    console.log(
      `[jobs] retention ${label}: ${result.deletedPoints} punten, ${result.deletedEvents} events verwijderd (${result.batches} batches)`
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await prisma.jobRun
      .update({ where: { slotKey }, data: { status: "failed", finishedAt: new Date(), error: message } })
      .catch(() => undefined);
    console.error(`[jobs] retention ${label} MISLUKT: ${message}`);
  }
}

/**
 * APK-check (feature 4.14): draait op het instelbare uur (`apkCheckHour`, org-
 * timezone), max één keer per dag (JobRun-slot). Vóór het uur: niets doen.
 * Retourneert true als de draai faalde.
 */
async function runApkCheckSlot(label: string): Promise<boolean> {
  try {
    const settings = await prisma.settings.findUnique({
      where: { orgKey: "default" },
      select: { timezone: true, apkCheckHour: true },
    });
    const timeZone = settings?.timezone ?? "Europe/Amsterdam";
    const apkHour = settings?.apkCheckHour ?? 7;
    const hour = Number(
      new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", hour12: false }).format(
        new Date()
      )
    );
    if (hour < apkHour) return false; // vast uur nog niet bereikt

    // Idempotent: max één uitvoering per lokale dag.
    const dateKey = new Date().toLocaleDateString("sv-SE", { timeZone }); // YYYY-MM-DD
    const slotKey = `apk-check@${dateKey}`;
    try {
      await prisma.jobRun.create({
        data: { jobName: "apk-check", slotKey, status: "running" },
      });
    } catch {
      return false; // vandaag al gedraaid (unique constraint)
    }

    const startedAt = Date.now();
    try {
      const result = await runApkCheck();
      await prisma.jobRun.update({
        where: { slotKey },
        data: {
          status: "success",
          finishedAt: new Date(),
          durationMs: Date.now() - startedAt,
          result: result as unknown as Record<string, number>,
        },
      });
      console.log(
        `[jobs] ${label}: APK-check (bekeken: ${result.checked}, nadert: ${result.soon}, vervallen: ${result.overdue}, gemeld: ${result.notified})`
      );
      return false;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await prisma.jobRun
        .update({ where: { slotKey }, data: { status: "failed", error: message } })
        .catch(() => undefined);
      console.error(`[jobs] ${label}: APK-check mislukt: ${message}`);
      return true;
    }
  } catch (err) {
    console.error(`[jobs] ${label}: APK-check mislukt:`, err);
    return true;
  }
}

async function runOnce(label: string): Promise<{ failed: number }> {
  let failed = 0;
  try {
    const summary = await runDueJobs();
    failed += summary.failed;
    console.log(
      `[jobs] ${label}: ${summary.processed} verwerkt, ${summary.skipped} al verwerkt (overgeslagen), ${summary.failed} mislukt`
    );
  } catch (err) {
    failed += 1;
    console.error(`[jobs] ${label}: onverwachte fout:`, err);
  }
  // B16/STATUS-taak 2: processStaleEvents stond nooit aan — nu aangesloten
  // (sluit open events zodra het voertuig weer vers rapporteert).
  try {
    await processStaleEvents();
  } catch (err) {
    failed += 1;
    console.error(`[jobs] ${label}: processStaleEvents mislukt:`, err);
  }
  // Meldcentrale (4.6): retries + escalatie — elke tick, geen slot nodig
  // (deliveries hebben hun eigen attempts/backoff-state).
  try {
    const disp = await runNotificationDispatch();
    if (disp.retried > 0 || disp.escalations > 0) {
      console.log(
        `[jobs] ${label}: dispatch (retry ${disp.retried}, verzonden ${disp.sent}, mislukt ${disp.failed}, escalaties ${disp.escalations})`
      );
    }
  } catch (err) {
    failed += 1;
    console.error(`[jobs] ${label}: notification-dispatch mislukt:`, err);
  }
  // Rapportplanning (4.10): check elk vast uur; idempotent per dag.
  try {
    const settings = await prisma.settings.findUnique({
      where: { orgKey: "default" },
      select: { timezone: true },
    });
    const rep = await runReportDispatch(undefined, settings?.timezone ?? "Europe/Amsterdam");
    if (rep.generated > 0 || rep.failed > 0) {
      console.log(
        `[jobs] ${label}: rapportplanning (gegenereerd: ${rep.generated}, verstuurd: ${rep.emailed}, gefaald: ${rep.failed})`
      );
    }
  } catch (err) {
    failed += 1;
    console.error(`[jobs] ${label}: report-dispatch mislukt:`, err);
  }
  // Ritdetectie (4.3): segmenteer GPS-punten in ritten + sluit stilstaande
  // ritten. Idempotent (lastTripAt-anker), dus elke tick veilig.
  try {
    const trips = await runTripCheck();
    if (trips.tripsOpened > 0 || trips.tripsClosed > 0 || trips.pointsProcessed > 0) {
      console.log(
        `[jobs] ${label}: ritten (verwerkt: ${trips.pointsProcessed} punten, geopend: ${trips.tripsOpened}, gesloten: ${trips.tripsClosed})`
      );
    }
  } catch (err) {
    failed += 1;
    console.error(`[jobs] ${label}: trip-check mislukt:`, err);
  }
  // APK-check (4.14): op het instelbare uur, max één keer per dag.
  if (await runApkCheckSlot(label)) failed += 1;
  await runRetentionSlot(label);
  return { failed };
}

async function main() {
  const once = process.argv.includes("--once");

  if (once) {
    const summary = await runOnce("once");
    await prisma.$disconnect();
    process.exit(summary.failed > 0 ? 1 : 0);
  }

  console.log(
    `[jobs] daemon gestart voor "${JOB_DEADLINE_CHECK}" — elke ${INTERVAL_MS / 1000}s controleren op openstaande slots`
  );
  await runOnce("start");

  setInterval(() => {
    void runOnce("tick");
  }, INTERVAL_MS);
}

main().catch(async (err) => {
  console.error("[jobs] daemon gefaald:", err);
  await prisma.$disconnect();
  process.exit(1);
});
