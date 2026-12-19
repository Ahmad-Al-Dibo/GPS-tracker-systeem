// Publieke API v1 — events (read-only, feature 4.9).
// GET /api/v1/events?cursor=&limit=&severity=&vehicleId=&status=
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import {
  requireV1Key,
  v1Error,
  parseV1Limit,
  decodeCursor,
  v1Page,
} from "../shared";

const SEVERITIES = ["info", "warning", "critical"] as const;
const STATUSES = ["new", "under_review", "resolved", "dismissed"] as const;

export async function GET(req: NextRequest) {
  const authn = await requireV1Key(req, "events:read");
  if ("res" in authn) return authn.res;
  const { key } = authn;

  const url = new URL(req.url);
  const limit = parseV1Limit(url.searchParams.get("limit"));
  const cursor = decodeCursor(url.searchParams.get("cursor"));
  const severity = url.searchParams.get("severity");
  const status = url.searchParams.get("status");
  const vehicleId = url.searchParams.get("vehicleId");

  if (severity && !(SEVERITIES as readonly string[]).includes(severity)) {
    return v1Error("bad_request", "Ongeldige severity (info|warning|critical)", 400);
  }
  if (status && !(STATUSES as readonly string[]).includes(status)) {
    return v1Error("bad_request", "Ongeldige status", 400);
  }
  if (vehicleId && !/^[0-9a-f-]{36}$/i.test(vehicleId)) {
    return v1Error("bad_request", "Ongeldige vehicleId", 400);
  }

  const where = {
    // Tenancy via het voertuig van het event.
    vehicle: {
      deletedAt: null,
      ...(key.user.role === "admin" ? {} : { ownerUserId: key.userId }),
    },
    ...(severity ? { severity: severity as never } : {}),
    ...(status ? { status: status as never } : {}),
    ...(vehicleId ? { vehicleId } : {}),
    ...(cursor
      ? {
          OR: [
            { startTime: { lt: cursor.createdAt } },
            { startTime: cursor.createdAt, id: { lt: cursor.id } },
          ],
        }
      : {}),
  };

  const rows = await prisma.event.findMany({
    where,
    orderBy: [{ startTime: "desc" }, { id: "desc" }],
    take: limit + 1,
    include: {
      rule: { select: { name: true } },
      vehicle: { select: { id: true, name: true, displayName: true } },
    },
  });

  const page = v1Page(
    rows.map((r) => ({ ...r, createdAt: r.startTime })),
    limit
  );

  return NextResponse.json({
    data: page.data.map((e) => ({
      id: e.id,
      severity: e.severity,
      status: e.status,
      startTime: e.startTime instanceof Date ? e.startTime.toISOString() : e.startTime,
      endTime: (e as { endTime?: Date | null }).endTime?.toISOString() ?? null,
      measuredValue: e.measuredValue,
      threshold: e.threshold,
      latitude: e.latitude,
      longitude: e.longitude,
      durationSec: e.durationSec,
      ruleName: (e as { rule?: { name: string } }).rule?.name ?? null,
      vehicle: {
        id: e.vehicle.id,
        name: e.vehicle.name,
        displayName: e.vehicle.displayName,
      },
      createdAt: e.createdAt,
    })),
    nextCursor: page.nextCursor,
  });
}
