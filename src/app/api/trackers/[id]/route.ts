// Tracker-detail (Phase 2 + 3): GET volledig profiel + GPS-history, PATCH
// beheersvelden (displayName/label, description, metadata, vehicleId-koppeling).
// Ondersteunt twee doel-rijen:
//   - `source` : IngestSource (voertuig mét tracker of mobiele tracker)
//   - `device` : GpsDevice zonder voertuigkoppeling (net via IMEI ontdekt)
// Auth: admin of eigenaar (geen IDOR).
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma, type GpsDevice, type IngestSource } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireTrackerAccess, jsonError, deviceVerificationStatus, findOwnedVehicle } from "@/lib/api-helpers";
import type { AuthContext } from "@/lib/auth-session";
import { trackerMetadataSchema } from "@/lib/tracker-identity";
import { logAudit } from "@/lib/audit";
import { sourceTrackingState, liveSpeedKmh, deviceConnectionState, lastKnownSpeedKmh } from "@/lib/tracking-state";

type Params = { params: Promise<{ id: string }> };

type DetailPoint = {
  latitude: number;
  longitude: number;
  speedMps: number | null;
  altitude: number | null;
  heading: number | null;
  accuracyMeters: number | null;
  sampledAt: string;
};

const patchSchema = z.object({
  displayName: z.string().trim().min(1).max(80).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  // Beheerders-metadata (wordt NOOIT door ingest overschreven)
  metadata: trackerMetadataSchema.nullable().optional(),
  // Voertuigkoppeling (alleen apparaat-rijen): null = ontkoppelen.
  vehicleId: z.string().uuid().nullable().optional(),
});

/**
 * Koppelt een GPS-apparaat aan een voertuig (of ontkoppelt het).
 * Regels: één actief apparaat per voertuig, geen koppeling aan een verwijderd
 * voertuig, geen koppeling aan een ingetrokken apparaat. Tenancy: het voertuig
 * moet van de gebruiker zijn (of admin).
 */
async function assignDevice(device: GpsDevice, vehicleId: string | null, auth: AuthContext) {
  if (!vehicleId) {
    const updated = await prisma.gpsDevice.update({
      where: { id: device.id },
      data: { vehicleId: null, assignedAt: null },
    });
    return { ok: true as const, device: updated };
  }
  if (device.status === "revoked") {
    return {
      ok: false as const,
      status: 409,
      error: "Dit apparaat is ingetrokken. Activeer het eerst voordat je het koppelt.",
    };
  }
  const vehicle = await findOwnedVehicle(vehicleId, auth);
  if (!vehicle) return { ok: false as const, status: 404, error: "Voertuig niet gevonden" };

  const other = await prisma.gpsDevice.findFirst({
    where: { vehicleId, deletedAt: null, id: { not: device.id } },
    select: { id: true, label: true, imei: true },
  });
  if (other) {
    return {
      ok: false as const,
      status: 409,
      error: `Dit voertuig heeft al een GPS-apparaat (${other.label ?? other.imei ?? other.id}). Ontkoppel dat eerst.`,
    };
  }

  const updated = await prisma.gpsDevice.update({
    where: { id: device.id },
    data: {
      vehicleId,
      assignedAt: new Date(),
      status: "active",
      authorizedAt: device.authorizedAt ?? new Date(),
      revokedAt: null,
    },
  });
  return { ok: true as const, device: updated };
}

function deviceDetail(device: GpsDevice, vehicle: IngestSource | null) {
  const state = deviceConnectionState(device.lastSeenAt, device.status);
  const lastRecord = (device.lastRecord ?? null) as Record<string, unknown> | null;
  const label =
    device.label?.trim() ||
    (device.imei ? `Apparaat ${device.imei.slice(-6)}` : "Onbekend apparaat");
  const lastSeen = device.lastSeenAt ?? device.createdAt;
  return {
    id: device.id,
    recordType: "device" as const,
    name: label,
    displayName: label,
    externalId: device.imei,
    sourceType: "hardware",
    verificationStatus: deviceVerificationStatus(device),
    connectionState: state,
    firstSeenAt: device.createdAt.toISOString(),
    lastSeen: lastSeen.toISOString(),
    createdAt: device.createdAt.toISOString(),
    updatedAt: device.updatedAt.toISOString(),
    latitude: device.lastLat,
    longitude: device.lastLon,
    speedKmh: liveSpeedKmh(state, device.lastSpeedMps),
    lastKnownSpeedKmh: lastKnownSpeedKmh(device.lastSpeedMps),
    lastFixAt: device.lastFixAt?.toISOString() ?? null,
    lastAltitude: typeof lastRecord?.altitude === "number" ? lastRecord.altitude : null,
    lastHeading: typeof lastRecord?.heading === "number" ? lastRecord.heading : null,
    lastSatellites: typeof lastRecord?.satellites === "number" ? lastRecord.satellites : null,
    lastBatteryLevel: null,
    accuracyMeters: null,
    lastRecord,
    metadata: null,
    deviceMetadata: null,
    description: null,
    vehicleId: vehicle?.id ?? null,
    vehicleName: vehicle ? (vehicle.displayName ?? vehicle.name) : null,
    licensePlate: vehicle?.licensePlate ?? null,
    brand: vehicle?.brand ?? null,
    vehicleType: vehicle?.vehicleType ?? null,
    trackerSerial: null,
    iconEmoji: "📡",
    hardware: {
      id: device.id,
      imei: device.imei,
      deviceType: device.deviceType,
      status: device.status,
      brand: device.brand,
      model: device.model,
      protocol: device.protocol,
      simCardNumber: device.simCardNumber,
      firmware: device.firmware,
      label: device.label,
      lastSeenAt: device.lastSeenAt?.toISOString() ?? null,
      lastRecordCount: device.lastRecordCount,
      lastFixAt: device.lastFixAt?.toISOString() ?? null,
      lastLat: device.lastLat,
      lastLon: device.lastLon,
      lastSpeedMps: device.lastSpeedMps,
      assignedAt: device.assignedAt?.toISOString() ?? null,
      createdAt: device.createdAt.toISOString(),
    },
    recentPoints: [] as DetailPoint[],
  };
}

function sourceDetail(source: IngestSource, device: GpsDevice | null) {
  const state = device
    ? deviceConnectionState(source.receivedAt, device.status)
    : sourceTrackingState(source);
  return {
    id: source.id,
    recordType: "source" as const,
    name: source.name,
    displayName: source.displayName,
    externalId: source.externalId,
    sourceType: source.sourceType,
    verificationStatus: source.verificationStatus,
    connectionState: state,
    firstSeenAt: (source.firstSeenAt ?? source.createdAt).toISOString(),
    lastSeen: source.receivedAt.toISOString(),
    createdAt: source.createdAt.toISOString(),
    updatedAt: source.updatedAt.toISOString(),
    latitude: source.latitude,
    longitude: source.longitude,
    speedKmh: liveSpeedKmh(state, source.speedMps),
    lastFixAt: null,
    lastAltitude: source.lastAltitude,
    lastHeading: source.lastHeading,
    lastSatellites: null,
    lastBatteryLevel: source.lastBatteryLevel,
    accuracyMeters: source.accuracyMeters,
    lastRecord: null,
    metadata: source.metadata ?? null,
    deviceMetadata: source.deviceMetadata ?? null,
    description: source.description,
    vehicleId: source.sourceType === "mobile" ? null : source.id,
    vehicleName: source.sourceType === "mobile" ? null : (source.displayName ?? source.name),
    // Voertuig-facade (dezelfde rij; voertuigvelden blijven gescheiden)
    licensePlate: source.licensePlate,
    brand: source.brand,
    vehicleType: source.vehicleType,
    trackerSerial: source.trackerSerial,
    iconEmoji: source.iconEmoji,
    hardware: device
      ? {
          id: device.id,
          imei: device.imei,
          deviceType: device.deviceType,
          status: device.status,
          brand: device.brand,
          model: device.model,
          protocol: device.protocol,
          simCardNumber: device.simCardNumber,
          firmware: device.firmware,
          label: device.label,
          lastSeenAt: device.lastSeenAt?.toISOString() ?? null,
          lastRecordCount: device.lastRecordCount,
          lastFixAt: device.lastFixAt?.toISOString() ?? null,
          lastLat: device.lastLat,
          lastLon: device.lastLon,
          lastSpeedMps: device.lastSpeedMps,
          assignedAt: device.assignedAt?.toISOString() ?? null,
          createdAt: device.createdAt.toISOString(),
        }
      : null,
    recentPoints: [] as DetailPoint[],
  };
}

export async function GET(_req: NextRequest, { params }: Params) {
  const { id } = await params;
  const { source, device, res } = await requireTrackerAccess(id);
  if (res) return res;

  if (device) {
    const vehicle = device.vehicleId
      ? await prisma.ingestSource.findFirst({ where: { id: device.vehicleId, deletedAt: null } })
      : null;
    return NextResponse.json(deviceDetail(device, vehicle));
  }

  const src = source!;
  const [linkedDevice, recentPoints] = await Promise.all([
    prisma.gpsDevice.findFirst({
      where: { vehicleId: src.id, deletedAt: null },
      orderBy: { createdAt: "desc" },
    }),
    prisma.ingestPoint.findMany({
      where: { sourceId: src.id },
      orderBy: { sampledAt: "desc" },
      take: 100,
    }),
  ]);

  const detail = sourceDetail(src, linkedDevice);
  detail.recentPoints = recentPoints.map((p) => ({
    latitude: p.latitude,
    longitude: p.longitude,
    speedMps: p.speedMps,
    altitude: p.altitude,
    heading: p.heading,
    accuracyMeters: p.accuracyMeters,
    sampledAt: p.sampledAt.toISOString(),
  }));
  return NextResponse.json(detail);
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const { id } = await params;
  const { auth, source, device, res } = await requireTrackerAccess(id);
  if (res) return res;

  const body = await req.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return jsonError("Ongeldige invoer", 400);
  }
  const d = parsed.data;
  if (Object.keys(d).length === 0) {
    return NextResponse.json({ ok: true, unchanged: true });
  }
  const userId = auth!.user.id;

  // ── Apparaat-rij (ontdekte IMEI zonder voertuigkoppeling) ─────────────
  if (device) {
    // displayName apart van vehicleId afhandelen: eerder werd displayName
    // stilzwijgend genegeerd als vehicleId in dezelfde PATCH zat (CODE-REVIEW #17).
    if (d.displayName !== undefined) {
      await prisma.gpsDevice.update({
        where: { id: device.id },
        data: { label: d.displayName },
      });
    }
    if (d.vehicleId !== undefined) {
      const result = await assignDevice(device, d.vehicleId, auth!);
      if (!result.ok) return jsonError(result.error, result.status);
      await logAudit(userId, "tracker.linked", "gps_device", device.id, {
        vehicleId: d.vehicleId,
      });
      const vehicle = d.vehicleId ? await findOwnedVehicle(d.vehicleId, auth!) : null;
      return NextResponse.json({ ok: true, ...deviceDetail(result.device, vehicle) });
    }

    const updated = await prisma.gpsDevice.findUniqueOrThrow({ where: { id: device.id } });
    await logAudit(userId, "tracker.updated", "gps_device", device.id, {
      fields: Object.keys(d),
    });
    const vehicle = updated.vehicleId
      ? await findOwnedVehicle(updated.vehicleId, auth!)
      : null;
    return NextResponse.json({ ok: true, ...deviceDetail(updated, vehicle) });
  }

  // ── Source-rij ────────────────────────────────────────────────────────
  const src = source!;
  if (d.vehicleId !== undefined) {
    return jsonError("Koppelen gebeurt via het GPS-apparaat", 400);
  }

  const updated = await prisma.ingestSource.update({
    where: { id: src.id },
    data: {
      ...(d.displayName !== undefined ? { displayName: d.displayName } : {}),
      ...(d.description !== undefined ? { description: d.description } : {}),
      // Beheerders-metadata: alleen admin mag dit veld wijzigen (CODE-REVIEW #17).
      ...(d.metadata !== undefined && auth!.user.role === "admin"
        ? { metadata: d.metadata === null ? Prisma.DbNull : d.metadata }
        : {}),
    },
  });

  await logAudit(userId, "tracker.updated", "tracker", src.id, {
    fields: Object.keys(d),
  });

  return NextResponse.json({
    ok: true,
    id: updated.id,
    displayName: updated.displayName,
    metadata: updated.metadata ?? null,
  });
}
