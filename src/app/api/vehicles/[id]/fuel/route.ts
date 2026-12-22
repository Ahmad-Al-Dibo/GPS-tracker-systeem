// Tankbeurten (feature 4.4).
// GET  /api/vehicles/[id]/fuel — lijst + verbruiksstatistiek
// POST /api/vehicles/[id]/fuel — tankbeurt registreren
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth, requireUuid } from "@/lib/api-helpers";
import { fuelStats } from "@/lib/fuel";
import { z } from "zod";

type Params = { params: Promise<{ id: string }> };

const createSchema = z.object({
  liters: z.number().positive().max(1000),
  price: z.number().min(0).max(100_000).nullable().optional(),
  km: z.number().min(0).max(10_000_000),
  at: z.string().datetime({ offset: true }),
  note: z.string().trim().max(500).nullable().optional(),
});

async function requireOwnedVehicle(id: string, userId: string, role: string) {
  const vehicle = await prisma.ingestSource.findUnique({
    where: { id },
    select: { id: true, ownerUserId: true, deletedAt: true },
  });
  if (!vehicle || vehicle.deletedAt) {
    return { error: NextResponse.json({ error: "Niet gevonden" }, { status: 404 }) };
  }
  if (role !== "admin" && vehicle.ownerUserId !== userId) {
    return { error: NextResponse.json({ error: "Geen toegang" }, { status: 403 }) };
  }
  return { vehicle };
}

export async function GET(_req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id } = await params;
  const badId = requireUuid(id);
  if (badId) return badId;

  const owned = await requireOwnedVehicle(id, auth!.user.id, auth!.user.role);
  if (owned.error) return owned.error;

  const entries = await prisma.fuelEntry.findMany({
    where: { vehicleId: id },
    orderBy: { at: "desc" },
    include: { creator: { select: { username: true } } },
  });

  return NextResponse.json({
    entries: entries.map((e) => ({
      id: e.id,
      liters: e.liters,
      price: e.price,
      km: e.km,
      at: e.at.toISOString(),
      note: e.note,
      createdBy: e.creator.username,
      createdAt: e.createdAt.toISOString(),
    })),
    stats: fuelStats(entries),
  });
}

export async function POST(req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id } = await params;
  const badId = requireUuid(id);
  if (badId) return badId;

  const owned = await requireOwnedVehicle(id, auth!.user.id, auth!.user.role);
  if (owned.error) return owned.error;

  const body = await req.json().catch(() => null);
  const parsed = createSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ongeldige invoer", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const entry = await prisma.fuelEntry.create({
    data: {
      vehicleId: id,
      liters: parsed.data.liters,
      price: parsed.data.price ?? null,
      km: parsed.data.km,
      at: new Date(parsed.data.at),
      note: parsed.data.note ?? null,
      createdBy: auth!.user.id,
    },
  });

  return NextResponse.json(
    {
      id: entry.id,
      liters: entry.liters,
      price: entry.price,
      km: entry.km,
      at: entry.at.toISOString(),
      note: entry.note,
    },
    { status: 201 }
  );
}
