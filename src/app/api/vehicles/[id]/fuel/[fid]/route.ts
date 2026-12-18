// Tankbeurt bewerken/verwijderen (feature 4.4) — creator of admin.
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth, requireUuid } from "@/lib/api-helpers";
import { z } from "zod";

type Params = { params: Promise<{ id: string; fid: string }> };

const patchSchema = z
  .object({
    liters: z.number().positive().max(1000).optional(),
    price: z.number().min(0).max(100_000).nullable().optional(),
    km: z.number().min(0).max(10_000_000).optional(),
    at: z.string().datetime({ offset: true }).optional(),
    note: z.string().trim().max(500).nullable().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: "Geen wijzigingen opgegeven" });

export async function PATCH(req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id, fid } = await params;
  const badVehicle = requireUuid(id);
  if (badVehicle) return badVehicle;
  const badFuel = requireUuid(fid);
  if (badFuel) return badFuel;

  const entry = await prisma.fuelEntry.findFirst({
    where: { id: fid, vehicleId: id },
  });
  if (!entry) {
    return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });
  }
  if (auth!.user.role !== "admin" && entry.createdBy !== auth!.user.id) {
    return NextResponse.json({ error: "Geen toegang" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ongeldige invoer", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const updated = await prisma.fuelEntry.update({
    where: { id: fid },
    data: {
      ...parsed.data,
      ...(parsed.data.at ? { at: new Date(parsed.data.at) } : {}),
    },
  });

  return NextResponse.json({
    id: updated.id,
    liters: updated.liters,
    price: updated.price,
    km: updated.km,
    at: updated.at.toISOString(),
    note: updated.note,
  });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id, fid } = await params;
  const badVehicle = requireUuid(id);
  if (badVehicle) return badVehicle;
  const badFuel = requireUuid(fid);
  if (badFuel) return badFuel;

  const entry = await prisma.fuelEntry.findFirst({
    where: { id: fid, vehicleId: id },
    select: { id: true, createdBy: true },
  });
  if (!entry) {
    return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });
  }
  if (auth!.user.role !== "admin" && entry.createdBy !== auth!.user.id) {
    return NextResponse.json({ error: "Geen toegang" }, { status: 403 });
  }

  await prisma.fuelEntry.delete({ where: { id: fid } });
  return NextResponse.json({ ok: true });
}
