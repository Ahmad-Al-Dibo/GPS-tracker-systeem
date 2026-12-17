// Tasks API: PATCH + DELETE
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";
import { logAudit } from "@/lib/audit";
import { z } from "zod";

// Validatie vóór de Prisma-write (B5-fix): ongeldige payloads gaven een
// Prisma-fout → HTTP 500 in plaats van 400 (title:123, garbage-datum,
// niet-bestaande assignee → FK-fout, lege body → "empty data"-fout).
const taskUpdateSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    description: z.string().max(2000).nullable().optional(),
    status: z.enum(["open", "in_progress", "overdue", "done", "cancelled"]).optional(),
    priority: z.enum(["low", "medium", "high", "urgent"]).optional(),
    dueDate: z
      .string()
      .refine((v) => !Number.isNaN(Date.parse(v)), "Ongeldige datum")
      .nullable()
      .optional(),
    assigneeId: z.string().uuid().nullable().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: "Geen wijzigingen opgegeven" });

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id } = await params;
  const task = await prisma.task.findUnique({ where: { id } });
  if (!task) return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });

  // Alleen creator, assignee of admin mag wijzigen
  if (
    auth.user.role !== "admin" &&
    task.creatorId !== auth.user.id &&
    task.assigneeId !== auth.user.id
  ) {
    return NextResponse.json({ error: "Geen toegang" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = taskUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ongeldige invoer", details: parsed.error.flatten() },
      { status: 400 }
    );
  }
  const d = parsed.data;

  const data: Record<string, unknown> = {};
  if (d.title !== undefined) data.title = d.title;
  if (d.description !== undefined) data.description = d.description;
  if (d.status !== undefined) {
    data.status = d.status;
    if (d.status === "done") data.completedAt = new Date();
    if (d.status !== "done") data.completedAt = null;

    // Erkenning: uit overdue terug naar open/inuitvoering → melding opnieuw mogelijk
    if ((d.status === "open" || d.status === "in_progress") && task.status === "overdue") {
      data.overdueNotifiedAt = null;
    }
  }
  if (d.priority !== undefined) data.priority = d.priority;
  if (d.dueDate !== undefined) {
    const newDue = d.dueDate ? new Date(d.dueDate) : null;
    data.dueDate = newDue;
    // Deadline opnieuw ingepland in de toekomst → overdue-status herstellen
    if (
      task.status === "overdue" &&
      newDue &&
      newDue.getTime() >= Date.now()
    ) {
      data.status = "open";
      data.overdueNotifiedAt = null;
    }
  }
  if (d.assigneeId !== undefined) {
    // FK-guard: niet-bestaande gebruiker gaf een Prisma-fout → 500.
    if (d.assigneeId) {
      const assignee = await prisma.user.findUnique({
        where: { id: d.assigneeId },
        select: { id: true },
      });
      if (!assignee) {
        return NextResponse.json({ error: "Toe te wijzen gebruiker bestaat niet" }, { status: 400 });
      }
    }
    data.assigneeId = d.assigneeId;
  }

  const updated = await prisma.task.update({ where: { id }, data });
  await logAudit(auth.user.id, "task.updated", "task", id, { status: d.status });

  return NextResponse.json({
    ...updated,
    createdAt: updated.createdAt.toISOString(),
    updatedAt: updated.updatedAt.toISOString(),
    completedAt: updated.completedAt?.toISOString() ?? null,
  });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id } = await params;
  const task = await prisma.task.findUnique({ where: { id } });
  if (!task) return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });

  if (auth.user.role !== "admin" && task.creatorId !== auth.user.id) {
    return NextResponse.json({ error: "Geen toegang" }, { status: 403 });
  }

  await prisma.task.delete({ where: { id } });
  await logAudit(auth.user.id, "task.deleted", "task", id, { title: task.title });

  return NextResponse.json({ ok: true });
}
