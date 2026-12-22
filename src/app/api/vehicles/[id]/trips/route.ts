// Ritten per voertuig (feature 4.3).
// GET /api/vehicles/[id]/trips?limit= — meest recente ritten eerst.
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth, requireUuid } from "@/lib/api-helpers";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id } = await params;
  const badId = requireUuid(id);
  if (badId) return badId;

  const vehicle = await prisma.ingestSource.findFirst({
    where: {
      id,
      deletedAt: null,
      ...(auth!.user.role === "admin" ? {} : { ownerUserId: auth!.user.id }),
    },
    select: { id: true },
  });
  if (!vehicle) {
    return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });
  }

  const rawLimit = Number(req.nextUrl.searchParams.get("limit"));
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(Math.floor(rawLimit), 100) : 20;

  const trips = await prisma.trip.findMany({
    where: { vehicleId: id },
    orderBy: { startedAt: "desc" },
    take: limit,
  });

  return NextResponse.json({
    trips: trips.map((t) => ({
      id: t.id,
      startedAt: t.startedAt.toISOString(),
      endedAt: t.endedAt?.toISOString() ?? null,
      durationS: t.durationS,
      distanceM: Math.round(t.distanceM * 10) / 10,
      distanceKm: Math.round((t.distanceM / 1000) * 100) / 100,
      maxSpeedKmh: t.maxSpeedKmh,
      start: t.startLat != null && t.startLon != null ? { lat: t.startLat, lon: t.startLon } : null,
      end: t.endLat != null && t.endLon != null ? { lat: t.endLat, lon: t.endLon } : null,
      status: t.endedAt ? "afgerond" : "rijdt nog",
    })),
  });
}
