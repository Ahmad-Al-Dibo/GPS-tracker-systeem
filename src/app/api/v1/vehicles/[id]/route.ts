// Publieke API v1 — voertuig-detail (read-only, feature 4.9).
// GET /api/v1/vehicles/[id]
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireV1Key, v1Error } from "../../shared";
import { operationalStatusLabel } from "@/lib/vehicle-status";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const authn = await requireV1Key(req, "vehicles:read");
  if ("res" in authn) return authn.res;
  const { key } = authn;

  const { id } = await params;

  const vehicle = await prisma.ingestSource.findFirst({
    where: {
      id,
      deletedAt: null,
      ...(key.user.role === "admin" ? {} : { ownerUserId: key.userId }),
    },
    include: {
      persons: {
        where: { person: { deletedAt: null } },
        include: { person: { select: { id: true, name: true } } },
      },
    },
  });
  if (!vehicle) {
    return v1Error("not_found", "Voertuig niet gevonden", 404);
  }

  return NextResponse.json({
    id: vehicle.id,
    name: vehicle.name,
    displayName: vehicle.displayName,
    licensePlate: vehicle.licensePlate,
    brand: vehicle.brand,
    vehicleType: vehicle.vehicleType,
    color: vehicle.color,
    operationalStatus: vehicle.operationalStatus,
    operationalStatusLabel: operationalStatusLabel(vehicle.operationalStatus),
    isActive: vehicle.isActive,
    latitude: vehicle.latitude,
    longitude: vehicle.longitude,
    speedMps: vehicle.speedMps,
    accuracyMeters: vehicle.accuracyMeters,
    currentKm: vehicle.currentKm,
    totalDistanceKm: vehicle.totalDistanceKm,
    vehicleGroup: vehicle.vehicleGroup,
    lastSeenAt: vehicle.receivedAt.toISOString(),
    lastSampledAt: vehicle.sampledAt?.toISOString() ?? null,
    persons: vehicle.persons.map((p) => ({
      id: p.person.id,
      name: p.person.name,
    })),
    createdAt: vehicle.createdAt.toISOString(),
  });
}
