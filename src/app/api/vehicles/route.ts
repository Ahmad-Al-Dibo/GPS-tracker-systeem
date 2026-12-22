// Voertuigen API: GET (lijst) + POST (aanmaken)
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";
import { computeSignalStatus, signalStatusLabel } from "@/lib/tracking-state";
import { vehicleBaseSchema } from "@/lib/validation";
import { isOperationalStatus, operationalStatusLabel } from "@/lib/vehicle-status";

// Paginatie-standaard; bestaande callers sturen geen params en krijgen
// dezelfde lijst als voorheen (limit is ruim genoeg voor hele vloten).
const DEFAULT_LIMIT = 200;
const MAX_LIMIT = 1000;

function parseLimit(raw: string | null): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return DEFAULT_LIMIT;
  return Math.min(Math.floor(n), MAX_LIMIT);
}

function parseOffset(raw: string | null): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return 0;
  return Math.floor(n);
}

export async function GET(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const limit = parseLimit(req.nextUrl.searchParams.get("limit"));
  const offset = parseOffset(req.nextUrl.searchParams.get("offset"));
  const operationalStatus = req.nextUrl.searchParams.get("operationalStatus");

  // Filter op operationele status (feature 4.1); ongeldige waarde → 400.
  if (operationalStatus !== null && !isOperationalStatus(operationalStatus)) {
    return NextResponse.json({ error: "Ongeldige operationele status" }, { status: 400 });
  }

  // Soft delete: verwijderde voertuigen en gekoppelde verwijderde personen tonen
  const where = {
    deletedAt: null,
    // Multi-tenancy: admin alles, gebruiker alleen eigen voertuigen
    ...(auth!.user.role === "admin" ? {} : { ownerUserId: auth!.user.id }),
    ...(operationalStatus ? { operationalStatus } : {}),
  };

  const [vehicles, total] = await Promise.all([
    prisma.ingestSource.findMany({
      where,
      include: {
        persons: {
          where: { person: { deletedAt: null } },
          include: {
            person: { select: { id: true, name: true } },
          },
        },
        // Eén actief apparaat per voertuig (laatste communicatie/positie)
        devices: { where: { deletedAt: null }, take: 1 },
        vehicleCategories: {
          where: { category: { ownerUserId: auth!.user.id } },
          include: {
            category: { select: { id: true, name: true, iconEmoji: true, description: true } },
          },
        },
      },
      orderBy: { createdAt: "desc" },
      take: limit,
      skip: offset,
    }),
    prisma.ingestSource.count({ where }),
  ]);

  const mapped = vehicles.map((v) => {
    const device = v.devices[0] ?? null;
    // Laatste data = meest recente van voertuig-record en apparaat
    const lastDataAt =
      device?.lastSeenAt && device.lastSeenAt.getTime() > v.receivedAt.getTime()
        ? device.lastSeenAt
        : v.receivedAt;
    // Fix zowel op het voertuig- als op het apparaatrecord
    const hasFix = v.latitude != null || device?.lastLat != null;
    const trackingState = computeSignalStatus({ lastDataAt, hasFix });

    return {
      id: v.id,
      name: v.name,
      // `||` i.p.v. `??`: een lege string (oudere UI-schrijfwijze) valt
      // anders niet terug op de interne naam → lege lijstregel + niet
      // vindbaar via het zoekveld.
      displayName: v.displayName || v.name,
      licensePlate: v.licensePlate,
      brand: v.brand,
      vehicleType: v.vehicleType,
      color: v.color,
      yearOfBuild: v.yearOfBuild,
      chassisNumber: v.chassisNumber,
      startingKm: v.startingKm,
      currentKm: v.currentKm,
      totalDistanceKm: v.totalDistanceKm,
      vehicleGroup: v.vehicleGroup,
      description: v.description,
      notes: v.notes,
      iconEmoji: v.iconEmoji,
      isActive: v.isActive,
      // Operationele status (feature 4.1) — náást de signaalstatus `status`.
      operationalStatus: v.operationalStatus,
      operationalStatusLabel: operationalStatusLabel(v.operationalStatus),
      trackerSerial: v.trackerSerial,
      trackerBrand: v.trackerBrand,
      trackerType: v.trackerType,
      simCardNumber: v.simCardNumber,
      trackerSource: v.trackerSource,
      latitude: v.latitude,
      longitude: v.longitude,
      speedMps: v.speedMps,
      speedKmh: v.speedMps != null ? Math.round(v.speedMps * 3.6 * 10) / 10 : null,
      // Signaalstatus (dashboard): centraal berekend + NL-label
      trackingState,
      status: trackingState,
      statusLabel: signalStatusLabel(trackingState),
      moving: trackingState === "recent" && (v.speedMps ?? 0) >= 1,
      lastUpdateAt: lastDataAt.toISOString(),
      sampledAt: v.sampledAt?.toISOString() ?? null,
      receivedAt: v.receivedAt.toISOString(),
      persons: v.persons.map((p) => ({
        id: p.person.id,
        name: p.person.name,
      })),
      categories: v.vehicleCategories.map((entry) => entry.category),
      createdAt: v.createdAt.toISOString(),
    };
  });

  // Backwards compatible: bovenop de vertrouwde `vehicles`-array nu ook
  // paginatie-metadata (bestaande callers negeren die).
  return NextResponse.json({
    vehicles: mapped,
    total,
    limit,
    offset,
    hasMore: offset + mapped.length < total,
  });
}

export async function POST(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const body = await req.json().catch(() => null);
  const parsed = vehicleBaseSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ongeldige invoer", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const d = parsed.data;
  // Unieke naam controleren (DB-uniek; ook in prullenbak geldt de naam nog)
  const existing = await prisma.ingestSource.findUnique({ where: { name: d.name } });
  if (existing) {
    if (existing.deletedAt) {
      return NextResponse.json(
        { error: "Naam staat in de prullenbak — herstel of verwijder dat voertuig eerst definitief" },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: "Voertuignaam bestaat al" }, { status: 409 });
  }

  // B14-fix: de check-then-create racet — bij een gelijktijdige aanroep gaf
  // de unique-constraint P2002 een 500. Nu netjes 409.
  let vehicle;
  try {
    vehicle = await prisma.ingestSource.create({
      data: {
        name: d.name,
        // Lege string → null: anders blijft "" staan en valt de weergave
        // (die terugvalt op `?? name`) leeg uit in lijst én detail.
        displayName: d.displayName || null,
        licensePlate: d.licensePlate,
        brand: d.brand,
        vehicleType: d.vehicleType,
        color: d.color,
        yearOfBuild: d.yearOfBuild,
        chassisNumber: d.chassisNumber,
        startingKm: d.startingKm,
        currentKm: d.startingKm,
        vehicleGroup: d.vehicleGroup,
        description: d.description,
        notes: d.notes,
        iconEmoji: d.iconEmoji,
        trackerSerial: d.trackerSerial,
        trackerBrand: d.trackerBrand,
        trackerType: d.trackerType,
        simCardNumber: d.simCardNumber,
        trackerSource: d.trackerSource,
        ...(d.operationalStatus ? { operationalStatus: d.operationalStatus } : {}),
        // RDW-velden (feature 4.13)
        apkExpiresAt: d.apkExpiresAt ? new Date(d.apkExpiresAt) : null,
        fuelType: d.fuelType ?? null,
        ownerUserId: auth.user.id,
      },
    });
  } catch (err) {
    if ((err as { code?: string })?.code === "P2002") {
      return NextResponse.json({ error: "Voertuignaam bestaat al" }, { status: 409 });
    }
    throw err;
  }

  return NextResponse.json(
    { ...vehicle, createdAt: vehicle.createdAt.toISOString() },
    { status: 201 }
  );
}
