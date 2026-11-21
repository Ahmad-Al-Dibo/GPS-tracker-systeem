// /api/history-views — opgeslagen geschiedenisweergaven (voertuig + tijdsvenster).
// GET: lijst van de gebruiker (optioneel ?categoryId=...); POST: opslaan;
// DELETE [id]: verwijderen. Toegang: eigenaar (admin ziet alles).
// Categorieën: optionele koppeling naar een Category met scope=history.
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { findOwnedVehicle, jsonError, requireAuth } from "@/lib/api-helpers";
import { logAudit } from "@/lib/audit";

const viewSchema = z.object({
  name: z.string().trim().min(1).max(80),
  vehicleId: z.string().uuid(),
  categoryId: z.string().uuid().nullable().optional(),
  fromTime: z.string().min(1),
  toTime: z.string().min(1),
});

function toDto(v: {
  id: string;
  name: string;
  vehicleId: string;
  categoryId: string | null;
  fromTime: Date;
  toTime: Date;
  createdAt: Date;
  category?: { id: string; name: string; iconEmoji: string } | null;
}) {
  return {
    id: v.id,
    name: v.name,
    vehicleId: v.vehicleId,
    categoryId: v.categoryId,
    fromTime: v.fromTime.toISOString(),
    toTime: v.toTime.toISOString(),
    createdAt: v.createdAt.toISOString(),
    category: v.category ?? null,
  };
}

export async function GET(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const url = new URL(req.url);
  const categoryId = url.searchParams.get("categoryId");

  const views = await prisma.savedHistoryView.findMany({
    where: {
      ...(auth!.user.role === "admin" ? {} : { ownerUserId: auth!.user.id }),
      ...(categoryId ? { categoryId } : {}),
    },
    include: {
      category: { select: { id: true, name: true, iconEmoji: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json({ views: views.map(toDto) });
}

export async function POST(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const body = await req.json().catch(() => null);
  const parsed = viewSchema.safeParse(body);
  if (!parsed.success) return jsonError("Ongeldige invoer", 400);
  const d = parsed.data;

  const fromTime = new Date(d.fromTime);
  const toTime = new Date(d.toTime);
  if (Number.isNaN(fromTime.getTime()) || Number.isNaN(toTime.getTime()) || fromTime > toTime) {
    return jsonError("Ongeldig tijdsvenster", 400);
  }

  // Tenancy: het voertuig moet van de gebruiker zijn (of admin).
  const vehicle = await findOwnedVehicle(d.vehicleId, auth!);
  if (!vehicle) return jsonError("Voertuig niet gevonden", 404);

  // Categorie (optioneel) moet scope=history hebben en van de gebruiker zijn.
  if (d.categoryId) {
    const category = await prisma.category.findFirst({
      where: {
        id: d.categoryId,
        scope: "history",
        ...(auth!.user.role === "admin" ? {} : { ownerUserId: auth!.user.id }),
      },
      select: { id: true },
    });
    if (!category) return jsonError("Categorie niet gevonden", 404);
  }

  const view = await prisma.savedHistoryView.create({
    data: {
      ownerUserId: auth!.user.id,
      name: d.name,
      vehicleId: d.vehicleId,
      categoryId: d.categoryId ?? null,
      fromTime,
      toTime,
    },
    include: { category: { select: { id: true, name: true, iconEmoji: true } } },
  });

  await logAudit(auth!.user.id, "history_view.created", "saved_history_view", view.id, {
    vehicleId: d.vehicleId,
    categoryId: d.categoryId ?? null,
  });

  return NextResponse.json({ ok: true, view: toDto(view) }, { status: 201 });
}

export async function DELETE(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const id = new URL(req.url).searchParams.get("id");
  if (!id) return jsonError("id verplicht", 400);

  const view = await prisma.savedHistoryView.findUnique({ where: { id } });
  if (!view) return jsonError("Niet gevonden", 404);
  if (auth!.user.role !== "admin" && view.ownerUserId !== auth!.user.id) {
    return jsonError("Niet gevonden", 404);
  }

  await prisma.savedHistoryView.delete({ where: { id } });
  await logAudit(auth!.user.id, "history_view.deleted", "saved_history_view", id, {});

  return NextResponse.json({ ok: true });
}
