// Settings API
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth, requireAdmin } from "@/lib/api-helpers";
import { logAudit } from "@/lib/audit";
import { z } from "zod";

// Validatie vóór de Prisma-write (B5-fix): `unitSpeed: "banana"` brak de UI en
// `notifyInApp: "x"` gaf een Prisma-fout → 500. Numerieke velden en de
// download-URL krijgen daarna hun bestaande sanity-checks.
const settingsUpdateSchema = z
  .object({
    timezone: z.string().min(1).max(64),
    unitSpeed: z.enum(["kmh", "mph"]),
    telemetryIntervalS: z.number(),
    offlineThresholdS: z.number(),
    eventRetentionDays: z.number(),
    pointRetentionDays: z.number(),
    notifyInApp: z.boolean(),
    orgName: z.string().trim().min(1).max(120),
    appDownloadUrl: z.string().max(500).nullable(),
    // Meldcentrale (feature 4.6)
    webhookUrl: z.string().max(500).nullable(),
    webhookSecret: z.string().max(200).nullable(),
    escalationMinutes: z.number().int().min(0).max(1440),
    // Brandstof-IO (feature 4.4)
    fuelIoId: z.number().int().min(0).max(65535).nullable(),
    // APK-check (feature 4.14)
    apkCheckHour: z.number().int().min(0).max(23),
    apkWarnDays: z.number().int().min(1).max(365),
  })
  .partial()
  .refine((d) => Object.keys(d).length > 0, { message: "Geen wijzigingen opgegeven" });

export async function GET() {
  const { res } = await requireAuth();
  if (res) return res;

  // B23-fix: find-or-create kon racen (twee gelijktijdige creates → P2002 →
  // 500). Prisma-upsert op de unique orgKey is atomair op PostgreSQL.
  const settings = await prisma.settings.upsert({
    where: { orgKey: "default" },
    update: {},
    create: { orgKey: "default" },
  });

  return NextResponse.json({
    ...settings,
    // Secret nooit le teruggeven — alleen melden of er een staat.
    webhookSecret: undefined,
    webhookSecretSet: settings.webhookSecret != null && settings.webhookSecret !== "",
    updatedAt: settings.updatedAt.toISOString(),
  });
}

export async function PATCH(req: NextRequest) {
  const { auth, res } = await requireAdmin();
  if (res) return res;

  // Zelfde atomische upsert als GET (B23-fix: race bij eerste aanroep).
  const settings = await prisma.settings.upsert({
    where: { orgKey: "default" },
    update: {},
    create: { orgKey: "default" },
  });

  const body = await req.json().catch(() => null);
  const parsed = settingsUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ongeldige invoer", details: parsed.error.flatten() },
      { status: 400 }
    );
  }
  const data: Record<string, unknown> = { ...parsed.data };
  // Alleen een echte https-URL óf een same-origin pad ("/…") —
  // geen arbitrary strings.
  if ("appDownloadUrl" in data) {
    const url = data.appDownloadUrl;
    if (url !== null && url !== "" && typeof url === "string") {
      if (url.startsWith("/") && !url.startsWith("//")) {
        // self-hosted pad (bijv. /downloads/gps-tracker.apk)
        data.appDownloadUrl = url;
      } else {
        let parsed: URL;
        try {
          parsed = new URL(url);
        } catch {
          return NextResponse.json({ error: "Ongeldige download-URL" }, { status: 400 });
        }
        if (parsed.protocol !== "https:") {
          return NextResponse.json({ error: "Download-URL moet https zijn" }, { status: 400 });
        }
        data.appDownloadUrl = url;
      }
    } else {
      data.appDownloadUrl = null;
    }
  }
  // Numerieke settings: Sanity-limieten (negatieve retentie sloopt data).
  for (const key of ["telemetryIntervalS", "offlineThresholdS", "eventRetentionDays", "pointRetentionDays"] as const) {
    if (key in data) {
      const n = Number(data[key]);
      if (!Number.isFinite(n) || n < 1 || n > 3650) {
        return NextResponse.json({ error: `${key} moet tussen 1 en 3650 zijn` }, { status: 400 });
      }
      data[key] = Math.round(n);
    }
  }

  // Webhook-URL (4.6): https verplicht, behalve voor localhost (tests/dev).
  if ("webhookUrl" in data) {
    const url = data.webhookUrl;
    if (url !== null && url !== "") {
      let parsedUrl: URL;
      try {
        parsedUrl = new URL(String(url));
      } catch {
        return NextResponse.json({ error: "Ongeldige webhook-URL" }, { status: 400 });
      }
      const isLocal = ["localhost", "127.0.0.1", "::1"].includes(parsedUrl.hostname);
      if (parsedUrl.protocol !== "https:" && !isLocal) {
        return NextResponse.json(
          { error: "Webhook-URL moet https zijn (localhost mag http zijn)" },
          { status: 400 }
        );
      }
      data.webhookUrl = parsedUrl.toString();
    } else {
      data.webhookUrl = null;
    }
  }
  // Escalatie-minuten: nul = uit.
  if ("escalationMinutes" in data) {
    const n = Number(data.escalationMinutes);
    if (!Number.isFinite(n) || n < 0 || n > 1440) {
      return NextResponse.json(
        { error: "escalationMinutes moet tussen 0 en 1440 zijn" },
        { status: 400 }
      );
    }
    data.escalationMinutes = Math.round(n);
  }

  const updated = await prisma.settings.update({
    where: { id: settings.id },
    data,
  });

  await logAudit(auth.user.id, "settings.updated", "settings", updated.id, data as Record<string, string | number | boolean>);

  return NextResponse.json({
    ...updated,
    webhookSecret: undefined,
    webhookSecretSet: updated.webhookSecret != null && updated.webhookSecret !== "",
    updatedAt: updated.updatedAt.toISOString(),
  });
}
