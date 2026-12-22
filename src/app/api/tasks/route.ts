// Tasks API
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";
import { logAudit } from "@/lib/audit";
import { z } from "zod";

const taskCreateSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().trim().max(1000).nullable().optional(),
  priority: z.enum(["low", "medium", "high", "urgent"]).default("medium"),
  // Datum-only ("2026-11-22" uit het date-veld) én volle ISO-datetime
  dueDate: z
    .union([z.string().datetime({ offset: true }), z.string().regex(/^\d{4}-\d{2}-\d{2}$/)])
    .nullable()
    .optional(),
  vehicleId: z.string().uuid().nullable().optional(),
  eventId: z.string().uuid().nullable().optional(),
  assigneeId: z.string().uuid().nullable().optional(),
  validation: z
    .object({
      type: z.enum(["location_at_time"]).default("location_at_time"),
      atTime: z.string().regex(/^\d{2}:\d{2}$/).nullable().optional(),
      address: z.string().trim().max(200).nullable().optional(),
      latitude: z.number().min(-90).max(90).nullable().optional(),
      longitude: z.number().min(-180).max(180).nullable().optional(),
      geocodeStatus: z.enum(["valid", "invalid", "none"]).default("none"),
      geocodeLabel: z.string().max(300).nullable().optional(),
      message: z.string().trim().max(300).nullable().optional(),
      radiusM: z.number().int().min(10).max(5000).default(150),
    })
    .nullable()
    .optional(),
});

export async function GET(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const url = new URL(req.url);
  const status = url.searchParams.get("status");

  const where: Record<string, unknown> = {};
  if (status) where.status = status;

  if (auth.user.role !== "admin") {
    where.OR = [
      { assigneeId: auth.user.id },
      { creatorId: auth.user.id },
    ];
  }

  const tasks = await prisma.task.findMany({
    where,
    include: {
      vehicle: { select: { id: true, name: true, displayName: true, iconEmoji: true } },
      assignee: { select: { id: true, username: true } },
      creator: { select: { id: true, username: true } },
      event: { select: { id: true, severity: true } },
      validations: true,
    },
    orderBy: [{ priority: "desc" }, { dueDate: "asc" }, { createdAt: "desc" }],
  });

  return NextResponse.json({
    tasks: tasks.map((t) => ({
      ...t,
      dueDate: t.dueDate?.toISOString() ?? null,
      createdAt: t.createdAt.toISOString(),
      updatedAt: t.updatedAt.toISOString(),
      completedAt: t.completedAt?.toISOString() ?? null,
      validations: t.validations.map((v) => ({
        ...v,
        checkedAt: v.checkedAt?.toISOString() ?? null,
        violatedNotifiedAt: v.violatedNotifiedAt?.toISOString() ?? null,
        createdAt: v.createdAt.toISOString(),
        updatedAt: v.updatedAt.toISOString(),
      })),
    })),
  });
}

export async function POST(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const body = await req.json().catch(() => null);
  const parsed = taskCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Ongeldige invoer" }, { status: 400 });
  }

  const d = parsed.data;
  const { validation, ...taskData } = d;

  const task = await prisma.task.create({
    data: {
      ...taskData,
      dueDate: taskData.dueDate ? new Date(taskData.dueDate) : null,
      creatorId: auth.user.id,
    },
  });

  // Validatie opslaan (alleen met controletijd — anders niets om te checken)
  if (validation?.atTime) {
    await prisma.taskValidation.create({
      data: {
        taskId: task.id,
        type: validation.type,
        atTime: validation.atTime,
        address: validation.address ?? null,
        latitude: validation.latitude ?? null,
        longitude: validation.longitude ?? null,
        geocodeStatus: validation.geocodeStatus,
        geocodeLabel: validation.geocodeLabel ?? null,
        message: validation.message ?? null,
        radiusM: validation.radiusM,
      },
    });
  }

  await logAudit(auth.user.id, "task.created", "task", task.id, { title: task.title });

  return NextResponse.json(
    { ...task, createdAt: task.createdAt.toISOString(), updatedAt: task.updatedAt.toISOString() },
    { status: 201 }
  );
}
