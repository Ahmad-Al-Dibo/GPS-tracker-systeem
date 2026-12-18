// Rapportplanning bijwerken/verwijderen (feature 4.10) — alleen de creator
// of een admin.
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth, requireUuid } from "@/lib/api-helpers";
import { isReportType } from "@/lib/reports";
import { z } from "zod";

type Params = { params: Promise<{ id: string }> };

const patchSchema = z
  .object({
    name: z.string().trim().max(80).nullable().optional(),
    type: z.string().optional(),
    weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional(),
    time: z.string().regex(/^\d{2}:\d{2}$/, "HH:mm verwacht").optional(),
    recipients: z.array(z.string().email("Ongeldig e-mailadres")).max(20).optional(),
    periodDays: z.number().int().min(1).max(365).optional(),
    enabled: z.boolean().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: "Geen wijzigingen opgegeven" })
  .refine((d) => d.type === undefined || isReportType(d.type), {
    message: "Onbekend rapporttype",
  });

async function requireOwnedSchedule(id: string, userId: string, role: string) {
  const schedule = await prisma.reportSchedule.findUnique({ where: { id } });
  if (!schedule) {
    return { error: NextResponse.json({ error: "Niet gevonden" }, { status: 404 }) };
  }
  if (role !== "admin" && schedule.createdBy !== userId) {
    return { error: NextResponse.json({ error: "Geen toegang" }, { status: 403 }) };
  }
  return { schedule };
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id } = await params;
  const badId = requireUuid(id);
  if (badId) return badId;

  const owned = await requireOwnedSchedule(id, auth!.user.id, auth!.user.role);
  if (owned.error) return owned.error;

  const body = await req.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ongeldige invoer", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const updated = await prisma.reportSchedule.update({
    where: { id },
    data: parsed.data,
  });
  return NextResponse.json({
    id: updated.id,
    name: updated.name,
    type: updated.type,
    weekdays: updated.weekdays,
    time: updated.time,
    recipients: updated.recipients,
    periodDays: updated.periodDays,
    enabled: updated.enabled,
    lastRunAt: updated.lastRunAt?.toISOString() ?? null,
  });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id } = await params;
  const badId = requireUuid(id);
  if (badId) return badId;

  const owned = await requireOwnedSchedule(id, auth!.user.id, auth!.user.role);
  if (owned.error) return owned.error;

  await prisma.reportSchedule.delete({ where: { id } });
  return NextResponse.json({ ok: true });
}
