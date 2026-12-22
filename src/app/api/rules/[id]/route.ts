// Rules API: PATCH + DELETE per ID
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAdmin } from "@/lib/api-helpers";
import { logAudit } from "@/lib/audit";
import { invalidateCache } from "@/lib/ttl-cache";
import { z } from "zod";

// Validatie vóór de Prisma-write (B5-fix): weekdays:"all", enabled:"ja" of
// een niet-bestaand geofenceId gaf een Prisma-fout → HTTP 500.
const ruleUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    description: z.string().max(500).nullable().optional(),
    enabled: z.boolean().optional(),
    logic: z.enum(["single", "and_all", "or_any"]).optional(),
    severity: z.enum(["info", "warning", "critical"]).optional(),
    vehicleGroup: z.string().max(60).nullable().optional(),
    thresholdValue: z.number().nullable().optional(),
    thresholdMin: z.number().nullable().optional(),
    thresholdMax: z.number().nullable().optional(),
    durationSec: z.number().int().min(1).nullable().optional(),
    consecutive: z.number().int().min(1).nullable().optional(),
    timezone: z.string().min(1).max(64).optional(),
    weekdays: z.array(z.number().int().min(0).max(6)).optional(),
    timeFrom: z.string().regex(/^\d{2}:\d{2}$/, "HH:mm verwacht").nullable().optional(),
    timeTo: z.string().regex(/^\d{2}:\d{2}$/, "HH:mm verwacht").nullable().optional(),
    geofenceId: z.string().uuid().nullable().optional(),
    preEventPoints: z.number().int().min(0).max(100).optional(),
    postEventPoints: z.number().int().min(0).max(50).optional(),
    retentionDays: z.number().int().min(1).max(365).optional(),
    notifyInApp: z.boolean().optional(),
    notifyChannels: z
      .array(z.enum(["in_app", "email", "webhook", "push"]))
      .min(1)
      .max(4)
      .optional(),
    notificationMessage: z.string().max(300).nullable().optional(),
    createEvent: z.boolean().optional(),
    createTask: z.boolean().optional(),
    taskTitle: z.string().max(200).nullable().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: "Geen wijzigingen opgegeven" });

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAdmin();
  if (res) return res;

  const { id } = await params;
  const existing = await prisma.rule.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });

  const body = await req.json().catch(() => null);
  const parsed = ruleUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ongeldige invoer", details: parsed.error.flatten() },
      { status: 400 }
    );
  }
  const data: Record<string, unknown> = { ...parsed.data };

  // Geofence moet bestaan (anders Prisma-FK-fout → 500)
  if (parsed.data.geofenceId) {
    const geofence = await prisma.geofence.findUnique({
      where: { id: parsed.data.geofenceId },
      select: { id: true },
    });
    if (!geofence) {
      return NextResponse.json({ error: "Geofence bestaat niet" }, { status: 400 });
    }
  }

  // Versie verhogen bij configuratiewijziging
  data.version = existing.version + 1;

  const updated = await prisma.rule.update({
    where: { id },
    data,
    include: { conditions: true },
  });
  invalidateCache("rules:active"); // B26-cache verversen na wijziging

  await logAudit(auth.user.id, "rule.updated", "rule", id, { version: updated.version });

  return NextResponse.json({
    ...updated,
    createdAt: updated.createdAt.toISOString(),
    updatedAt: updated.updatedAt.toISOString(),
  });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAdmin();
  if (res) return res;

  const { id } = await params;
  const existing = await prisma.rule.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });

  await prisma.rule.delete({ where: { id } });
  invalidateCache("rules:active"); // B26-cache verversen na verwijdering
  await logAudit(auth.user.id, "rule.deleted", "rule", id, { name: existing.name });

  return NextResponse.json({ ok: true });
}
