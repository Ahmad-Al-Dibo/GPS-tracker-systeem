// Notification-preferences API (feature 4.12) — per gebruiker:
// minSeverity (welke meldingen aanmaken) + stil-uren voor info-meldingen.
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";
import { z } from "zod";

const prefSchema = z
  .object({
    minSeverity: z.enum(["info", "warning", "critical"]),
    // Stil-uren (lokaal uur 0–23); null = uit. Start en eind moeten samen
    // komen of samen ontbreken.
    quietHoursStart: z.number().int().min(0).max(23).nullable(),
    quietHoursEnd: z.number().int().min(0).max(23).nullable(),
  })
  .refine(
    (d) => (d.quietHoursStart === null) === (d.quietHoursEnd === null),
    { message: "Stil-uren hebben begin én eind nodig (of geen van beide)" }
  );

/** GET /api/notifications/preferences — eigen voorkeuren (default bij ontbreken). */
export async function GET() {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const pref = await prisma.notificationPreference.findUnique({
    where: { userId: auth.user.id },
  });

  return NextResponse.json({
    minSeverity: pref?.minSeverity ?? "info",
    quietHoursStart: pref?.quietHoursStart ?? null,
    quietHoursEnd: pref?.quietHoursEnd ?? null,
  });
}

/** PUT /api/notifications/preferences — eigen voorkeuren opslaan. */
export async function PUT(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const body = await req.json().catch(() => null);
  const parsed = prefSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ongeldige voorkeuren", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  // Upsert op de unique userId (atomair, geen find-or-create-race).
  const pref = await prisma.notificationPreference.upsert({
    where: { userId: auth.user.id },
    update: parsed.data,
    create: { userId: auth.user.id, ...parsed.data },
  });

  return NextResponse.json({
    minSeverity: pref.minSeverity,
    quietHoursStart: pref.quietHoursStart,
    quietHoursEnd: pref.quietHoursEnd,
  });
}
