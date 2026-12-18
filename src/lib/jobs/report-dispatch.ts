// Rapportplanning-job (feature 4.10) — draait elke minuut (scripts/jobs.ts):
// voor elk gepland rapport checkt hij of de lokale dag + dag/tijd zijn bereikt,
// bouwt dan het CSV-rapport, slaat het op als document bij het plan en
// verstuurt het naar de ontvangers (SMTP uit .env).
//
// Idempotentie: max één uitvoering per lokale dag via lastRunAt (dag-sleutel
// in de org-timezone).
import { prisma } from "@/lib/db";
import { buildReport, toCsv, isReportType } from "@/lib/reports";
import { saveUploadFile } from "@/lib/uploads";
import { createTransport } from "nodemailer";

export type ReportDispatchResult = {
  checked: number;
  generated: number;
  emailed: number;
  skipped: number;
  failed: number;
};

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6,
};

/** Lokale dag-sleutel (YYYY-MM-DD) in de gegeven timezone. */
function dayKey(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

export async function runReportDispatch(
  now: Date = new Date(),
  timeZone: string = "Europe/Amsterdam"
): Promise<ReportDispatchResult> {
  const result: ReportDispatchResult = {
    checked: 0,
    generated: 0,
    emailed: 0,
    skipped: 0,
    failed: 0,
  };

  const schedules = await prisma.reportSchedule.findMany({
    where: { enabled: true },
    include: { creator: { select: { id: true, role: true } } },
    orderBy: [{ time: "asc" }, { createdAt: "asc" }],
  });

  const weekdayStr = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
  }).format(now);
  const weekday = WEEKDAY_MAP[weekdayStr] ?? 0;
  const hm = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(now);
  const today = dayKey(now, timeZone);

  for (const s of schedules) {
    result.checked++;
    if (!isReportType(s.type)) continue;
    // Vandaag al gedraaid? (idempotentie)
    if (s.lastRunAt && dayKey(s.lastRunAt, timeZone) === today) {
      result.skipped++;
      continue;
    }
    if (!s.weekdays.includes(weekday)) continue;
    if (hm < s.time) continue; // vast uur nog niet bereikt

    try {
      const from = new Date(now.getTime() - s.periodDays * 86_400_000);
      const built = await buildReport(s.type, {
        from: from.toISOString(),
        to: now.toISOString(),
        // Rapport bouwen vanuit de kijker/creator (owner-filter voor niet-admins).
        requester: { id: s.creator.id, role: s.creator.role },
      });
      const csv = toCsv(built.columns, built.rows);

      // Opnemen bij het plan (Document met entityType "report").
      const bytes = Buffer.from(csv, "utf8");
      const storedName = await saveUploadFile("report", s.id, "text/csv", bytes);
      await prisma.document.create({
        data: {
          entityType: "report",
          entityId: s.id,
          kind: "document",
          originalName: `rapport-${s.type}-${today}.csv`,
          storedName,
          mimeType: "text/csv",
          sizeBytes: bytes.byteLength,
          uploadedBy: s.createdBy,
        },
      });

      // Versturen naar de ontvangers (SMTP uit .env).
      if (s.recipients.length > 0) {
        if (process.env.SMTP_HOST) {
          const transport = createTransport({
            host: process.env.SMTP_HOST,
            port: Number(process.env.SMTP_PORT ?? 587),
            secure: process.env.SMTP_SECURE === "true",
            auth: process.env.SMTP_USER
              ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
              : undefined,
            connectionTimeout: 10_000,
            greetingTimeout: 10_000,
          });
          await transport.sendMail({
            from: process.env.SMTP_FROM ?? process.env.SMTP_USER ?? "noreply@gps.local",
            to: s.recipients.join(", "),
            subject: `Rapport ${built.title} — ${today} (${s.periodDays} dagen)`,
            text: `Bijgevoegd: ${built.title} voor de afgelopen ${s.periodDays} dagen (${built.rows.length} regels).`,
            attachments: [
              { filename: `rapport-${s.type}-${today}.csv`, content: bytes },
            ],
          });
          result.emailed += 1;
        } else {
          console.warn(
            `[jobs] rapport ${s.id}: SMTP niet geconfigureerd — CSV wel opgeslagen, niet verstuurd`
          );
        }
      }

      // Afgehandeld — ook zonder e-mail (opslaan is de bewijslast).
      await prisma.reportSchedule.update({
        where: { id: s.id },
        data: { lastRunAt: now },
      });
      result.generated += 1;
      console.log(
        `[jobs] rapport ${s.type} (${s.id}) gegenereerd: ${built.rows.length} regels, ${s.recipients.length} ontvanger(en)`
      );
    } catch (err) {
      result.failed++;
      const message = err instanceof Error ? err.message : String(err);
      console.error(`[jobs] rapport ${s.type} (${s.id}) MISLUKT: ${message}`);
      // lastRunAt NIET zetten → vandaag opnieuw proberen bij de volgende tick.
    }
  }

  return result;
}
