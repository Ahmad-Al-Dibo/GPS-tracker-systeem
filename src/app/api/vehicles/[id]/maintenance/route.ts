// Onderhouds-regels per voertuig (feature 4.2).
// GET  /api/vehicles/[id]/maintenance         — lijst met status-berekening
// POST /api/vehicles/[id]/maintenance         — aanmaken (interval km en/of dagen)
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth, requireUuid } from "@/lib/api-helpers";
import { scheduleState, nextDueFrom } from "@/lib/maintenance";
import { z } from "zod";

type Params = { params: Promise<{ id: string }> };

const createSchema = z
  .object({
    type: z.string().trim().min(1, "Type is verplicht").max(80),
    intervalKm: z.number().positive().max(1_000_000).nullable().optional(),
    intervalDays: z.number().int().min(1).max(3650).nullable().optional(),
    enabled: z.boolean().optional(),
  })
  .refine((d) => d.intervalKm != null || d.intervalDays != null, {
    message: "Minstens één interval vereist (km en/of dagen)",
  });

/** Eigen voertuig-check (zelfde patroon als vehicles/[id]) — 404/403. */
async function requireOwnedVehicle(id: string, userId: string, role: string) {
  const vehicle = await prisma.ingestSource.findUnique({
    where: { id },
    select: { id: true, name: true, displayName: true, currentKm: true, ownerUserId: true, deletedAt: true },
  });
  if (!vehicle || vehicle.deletedAt) {
    return { error: NextResponse.json({ error: "Niet gevonden" }, { status: 404 }) };
  }
  if (role !== "admin" && vehicle.ownerUserId !== userId) {
    return { error: NextResponse.json({ error: "Geen toegang tot dit voertuig" }, { status: 403 }) };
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

  const schedules = await prisma.maintenanceSchedule.findMany({
    where: { vehicleId: id },
    orderBy: { createdAt: "asc" },
  });

  const now = new Date();
  return NextResponse.json({
    schedules: schedules.map((s) => {
      const evalResult = scheduleState(s, owned.vehicle!.currentKm, now);
      return {
        id: s.id,
        type: s.type,
        intervalKm: s.intervalKm,
        intervalDays: s.intervalDays,
        nextDueKm: s.nextDueKm,
        nextDueAt: s.nextDueAt?.toISOString() ?? null,
        lastDoneAt: s.lastDoneAt?.toISOString() ?? null,
        notifiedAt: s.notifiedAt?.toISOString() ?? null,
        enabled: s.enabled,
        ...evalResult,
        createdAt: s.createdAt.toISOString(),
      };
    }),
    currentKm: owned.vehicle!.currentKm,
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

  const now = new Date();
  const due = nextDueFrom(
    parsed.data.intervalKm ?? null,
    parsed.data.intervalDays ?? null,
    owned.vehicle!.currentKm,
    now
  );

  const schedule = await prisma.maintenanceSchedule.create({
    data: {
      vehicleId: id,
      type: parsed.data.type,
      intervalKm: parsed.data.intervalKm ?? null,
      intervalDays: parsed.data.intervalDays ?? null,
      nextDueKm: due.nextDueKm,
      nextDueAt: due.nextDueAt,
      enabled: parsed.data.enabled ?? true,
    },
  });

  return NextResponse.json(
    {
      id: schedule.id,
      type: schedule.type,
      intervalKm: schedule.intervalKm,
      intervalDays: schedule.intervalDays,
      nextDueKm: schedule.nextDueKm,
      nextDueAt: schedule.nextDueAt?.toISOString() ?? null,
      enabled: schedule.enabled,
      ...scheduleState(schedule, owned.vehicle!.currentKm, now),
    },
    { status: 201 }
  );
}
