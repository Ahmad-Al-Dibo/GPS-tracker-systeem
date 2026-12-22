// Publieke API v1 — voertuigen (read-only, feature 4.9).
// GET /api/v1/vehicles?cursor=&limit= — cursor-paginatie over createdAt.
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import {
  requireV1Key,
  parseV1Limit,
  decodeCursor,
  v1Page,
} from "../shared";
import { operationalStatusLabel } from "@/lib/vehicle-status";

export async function GET(req: NextRequest) {
  const authn = await requireV1Key(req, "vehicles:read");
  if ("res" in authn) return authn.res;
  const { key } = authn;

  const url = new URL(req.url);
  const limit = parseV1Limit(url.searchParams.get("limit"));
  const cursor = decodeCursor(url.searchParams.get("cursor"));

  const where = {
    deletedAt: null,
    // Tenancy: admin ziet alles, gebruiker alleen eigen voertuigen.
    ...(key.user.role === "admin" ? {} : { ownerUserId: key.userId }),
    ...(cursor
      ? {
          OR: [
            { createdAt: { lt: cursor.createdAt } },
            { createdAt: cursor.createdAt, id: { lt: cursor.id } },
          ],
        }
      : {}),
  };

  const rows = await prisma.ingestSource.findMany({
    where,
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: limit + 1, // +1 om "meer" te detecteren
  });

  const page = v1Page(rows, limit);
  return NextResponse.json({
    data: page.data.map((v) => ({
      id: v.id,
      name: v.name,
      displayName: v.displayName,
      licensePlate: v.licensePlate,
      brand: v.brand,
      vehicleType: v.vehicleType,
      operationalStatus: v.operationalStatus,
      operationalStatusLabel: operationalStatusLabel(v.operationalStatus),
      isActive: v.isActive,
      latitude: v.latitude,
      longitude: v.longitude,
      speedMps: v.speedMps,
      currentKm: v.currentKm,
      totalDistanceKm: v.totalDistanceKm,
      lastSeenAt: v.receivedAt.toISOString(),
      createdAt: v.createdAt,
    })),
    nextCursor: page.nextCursor,
  });
}

export async function OPTIONS() {
  // Preflight voor browser-gebruik van derden.
  return new NextResponse(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, OPTIONS",
      "Access-Control-Allow-Headers": "X-API-Key, Content-Type",
      "Access-Control-Max-Age": "86400",
    },
  });
}
