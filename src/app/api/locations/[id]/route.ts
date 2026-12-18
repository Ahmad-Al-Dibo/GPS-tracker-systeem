// Locatie API: GET (detail), PATCH (bewerken), DELETE (soft) + restore
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";
import { logAudit } from "@/lib/audit";
import { validateLocationWindow } from "@/lib/locations/window";
import { serializeLocation } from "@/lib/locations/serialize";
import { locationBaseSchema } from "@/lib/validation";
import { softDeleteEntity } from "@/lib/soft-delete";

// D11: PATCH-variant = base.partial() — dezelfde velddefinitie als POST.
const locationUpdateSchema = locationBaseSchema.partial();

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id } = await params;
  const location = await prisma.managedLocation.findUnique({ where: { id } });
  if (!location || location.deletedAt) {
    return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });
  }
  // Tenancy (B10): alleen eigenaar of admin.
  if (auth.user.role !== "admin" && location.createdById !== auth.user.id) {
    return NextResponse.json({ error: "Geen toegang tot deze locatie" }, { status: 403 });
  }
  return NextResponse.json(serializeLocation(location));
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id } = await params;
  const existing = await prisma.managedLocation.findUnique({ where: { id } });
  if (!existing || existing.deletedAt) {
    return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });
  }
  // Tenancy (B10): alleen eigenaar of admin mag wijzigen.
  if (auth.user.role !== "admin" && existing.createdById !== auth.user.id) {
    return NextResponse.json({ error: "Geen toegang tot deze locatie" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = locationUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Ongeldige invoer" }, { status: 400 });
  }
  const d = parsed.data;

  const nextType = d.type ?? existing.type;
  const nextExpires = d.expiresAt !== undefined ? (d.expiresAt ? new Date(d.expiresAt) : null) : existing.expiresAt;
  const nextStarts = d.startsAt !== undefined ? (d.startsAt ? new Date(d.startsAt) : null) : existing.startsAt;

  // Gedeelde venster-regels (D8) —zelfde als POST/batch, zonder
  // future-eis: een bestaande verlopen locatie moet bewerkbaar blijven.
  const windowError = validateLocationWindow({
    type: nextType,
    startsAt: nextStarts,
    expiresAt: nextExpires,
  });
  if (windowError) {
    return NextResponse.json({ error: windowError }, { status: 400 });
  }

  const updated = await prisma.managedLocation.update({ where: { id }, data: d });
  await logAudit(auth.user.id, "location.updated", "location", id, { name: updated.name });
  return NextResponse.json(serializeLocation(updated));
}

/** DELETE — soft delete (prullenbak-gedrag binnen de module). */
export async function DELETE(_req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id } = await params;
  const existing = await prisma.managedLocation.findUnique({
    where: { id },
    include: { _count: { select: { routePoints: true } } },
  });
  // Tenancy (B10): alleen eigenaar of admin mag verwijderen.
  if (
    existing &&
    auth.user.role !== "admin" &&
    existing.createdById !== auth.user.id
  ) {
    return NextResponse.json({ error: "Geen toegang tot deze locatie" }, { status: 403 });
  }

  // Soft delete; route-punten behouden hun snapshot (SetNull op locationId
  // gebeurt pas bij definitieve verwijdering — hier blijft referentie staan).
  // D5: gedeelde semantiek (404/409 + audit + response) in lib/soft-delete.
  return softDeleteEntity({
    existing,
    apply: () => prisma.managedLocation.update({ where: { id }, data: { deletedAt: new Date() } }),
    actorId: auth.user.id,
    auditAction: "location.deleted",
    targetType: "location",
    targetId: id,
    auditDetail: { name: existing?.name, routePoints: existing?._count.routePoints },
    extra: { routePoints: existing?._count.routePoints ?? 0 },
  });
}

/** POST /api/locations/[id]/restore — herstel (apart route-bestand zie restore/). */
