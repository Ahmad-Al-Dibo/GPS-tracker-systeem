// Onderhoudsregel beheren (feature 4.2).
// PATCH  /api/vehicles/[id]/maintenance/[mid] — { done: true } = beurt registreren,
//          of type/interval/enabled bijwerken (herbereken vervaldatums)
// DELETE /api/vehicles/[id]/maintenance/[mid] — verwijderen
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth, requireUuid } from "@/lib/api-helpers";
import { scheduleState, nextDueFrom } from "@/lib/maintenance";
import { z } from "zod";

type Params = { params: Promise<{ id: string; mid: string }> };

const patchSchema = z
  .object({
    done: z.boolean().optional(),
    type: z.string().trim().min(1).max(80).optional(),
    intervalKm: z.number().positive().max(1_000_000).nullable().optional(),
    intervalDays: z.number().int().min(1).max(3650).nullable().optional(),
    enabled: z.boolean().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: "Geen wijzigingen opgegeven" });

export async function PATCH(req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id, mid } = await params;
  const badVehicle = requireUuid(id);
  if (badVehicle) return badVehicle;
  const badMid = requireUuid(mid);
  if (badMid) return badMid;

  const vehicle = await prisma.ingestSource.findUnique({
    where: { id },
    select: { id: true, currentKm: true, ownerUserId: true, deletedAt: true },
  });
  if (!vehicle || vehicle.deletedAt) {
    return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });
  }
  if (auth!.user.role !== "admin" && vehicle.ownerUserId !== auth!.user.id) {
    return NextResponse.json({ error: "Geen toegang" }, { status: 403 });
  }

  const existing = await prisma.maintenanceSchedule.findFirst({
    where: { id: mid, vehicleId: id },
  });
  if (!existing) {
    return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ongeldige invoer", details: parsed.error.flatten() },
      { status: 400 }
    );
  }
  const d = parsed.data;
  const now = new Date();

  const data: Record<string, unknown> = {};
  if (d.type !== undefined) data.type = d.type;
  if (d.enabled !== undefined) data.enabled = d.enabled;
  if (d.intervalKm !== undefined) data.intervalKm = d.intervalKm;
  if (d.intervalDays !== undefined) data.intervalDays = d.intervalDays;

  // Interval-wijziging → vervaldatum opnieuw berekenen vanaf nu.
  const intervalKm = d.intervalKm !== undefined ? d.intervalKm : existing.intervalKm;
  const intervalDays = d.intervalDays !== undefined ? d.intervalDays : existing.intervalDays;
  if (d.intervalKm !== undefined || d.intervalDays !== undefined) {
    const due = nextDueFrom(intervalKm, intervalDays, vehicle.currentKm, now);
    data.nextDueKm = due.nextDueKm;
    data.nextDueAt = due.nextDueAt;
    data.notifiedAt = null; // nieuwe cyclus → job mag opnieuw melding maken
  }

  // Beurt registreren: "gedaan" → laatste beurt nu, volgende keer vanaf nu/km.
  if (d.done === true) {
    const due = nextDueFrom(intervalKm, intervalDays, vehicle.currentKm, now);
    data.lastDoneAt = now;
    data.nextDueKm = due.nextDueKm;
    data.nextDueAt = due.nextDueAt;
    data.notifiedAt = null;
  }

  const updated = await prisma.maintenanceSchedule.update({ where: { id: mid }, data });

  return NextResponse.json({
    id: updated.id,
    type: updated.type,
    intervalKm: updated.intervalKm,
    intervalDays: updated.intervalDays,
    nextDueKm: updated.nextDueKm,
    nextDueAt: updated.nextDueAt?.toISOString() ?? null,
    lastDoneAt: updated.lastDoneAt?.toISOString() ?? null,
    enabled: updated.enabled,
    ...scheduleState(updated, vehicle.currentKm, now),
  });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id, mid } = await params;
  const badVehicle = requireUuid(id);
  if (badVehicle) return badVehicle;
  const badMid = requireUuid(mid);
  if (badMid) return badMid;

  const vehicle = await prisma.ingestSource.findUnique({
    where: { id },
    select: { id: true, ownerUserId: true, deletedAt: true },
  });
  if (!vehicle || vehicle.deletedAt) {
    return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });
  }
  if (auth!.user.role !== "admin" && vehicle.ownerUserId !== auth!.user.id) {
    return NextResponse.json({ error: "Geen toegang" }, { status: 403 });
  }

  const result = await prisma.maintenanceSchedule.deleteMany({
    where: { id: mid, vehicleId: id },
  });
  if (result.count === 0) {
    return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
