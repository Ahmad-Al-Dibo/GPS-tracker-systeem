// Tracker-beheer (Phase 2 + 3): één uniforme lijst voor hardware + mobiel.
// Twee bronnen worden samengevoegd:
//   1. IngestSource-rijen met identiteit (externalId) — voertuig mét tracker of
//      mobiele tracker;
//   2. GpsDevice-rijen ZONDER voertuigkoppeling — een apparaat dat via IMEI is
//      ontdekt en waarvoor (bewust) geen fictief voertuig is aangemaakt.
// GET ondersteunt zoeken/filter/paginatie; POST blijft de optionele handmatige
// aanmaak (auto-discovery is de default).
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth, deviceVerificationStatus } from "@/lib/api-helpers";
import { z } from "zod";
import { sourceTrackingState, liveSpeedKmh, deviceConnectionState } from "@/lib/tracking-state";

const trackerCreateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  serialNumber: z.string().trim().min(1).max(80),
  brand: z.string().trim().max(60).nullable().optional(),
  trackerType: z.string().trim().max(60).nullable().optional(),
  simCardNumber: z.string().trim().max(30).nullable().optional(),
  sourceType: z.enum(["physical", "app"]).default("physical"),
  vehicleId: z.string().uuid().nullable().optional(),
});

/** Zoekvelden over identiteit + admin- én apparaat-metadata. */
function searchFilter(q: string) {
  const contains = (v: string) => ({ contains: v, mode: "insensitive" as const });
  // Json path-filters ondersteunen geen `mode` (case-sensitive `string_contains`).
  const json = (path: string[]) => ({ path, string_contains: q });
  return {
    OR: [
      { name: contains(q) },
      { displayName: contains(q) },
      { externalId: contains(q) },
      { licensePlate: contains(q) },
      { trackerSerial: contains(q) },
      { brand: contains(q) },
      { metadata: json(["driver"]) },
      { metadata: json(["vehicle_registration"]) },
      { deviceMetadata: json(["driver"]) },
      { deviceMetadata: json(["vehicle_registration"]) },
      { deviceMetadata: json(["company"]) },
    ],
  };
}

/** Apparaat-velden in hetzelfde shape als een source-tracker. */
function deviceToTracker(d: {
  id: string;
  imei: string | null;
  label: string | null;
  brand: string | null;
  model: string | null;
  protocol: string | null;
  status: string;
  vehicleId: string | null;
  lastSeenAt: Date | null;
  lastFixAt: Date | null;
  createdAt: Date;
  lastLat: number | null;
  lastLon: number | null;
  lastSpeedMps: number | null;
  lastRecordCount: number;
  trackerCategories: {
    category: { id: string; name: string; iconEmoji: string; description: string | null };
  }[];
  vehicle: { id: string; name: string; displayName: string | null; licensePlate: string | null } | null;
}) {
  const state = deviceConnectionState(d.lastSeenAt, d.status);
  const verificationStatus = deviceVerificationStatus(d);
  const label = d.label?.trim() || (d.imei ? `Apparaat ${d.imei.slice(-6)}` : "Onbekend apparaat");
  const lastSeen = d.lastSeenAt ?? d.createdAt;
  return {
    id: d.id,
    recordType: "device" as const,
    name: label,
    displayName: label,
    externalId: d.imei,
    sourceType: "hardware",
    verificationStatus,
    connectionState: state,
    lastSeen: lastSeen.toISOString(),
    firstSeenAt: d.createdAt.toISOString(),
    latitude: d.lastLat,
    longitude: d.lastLon,
    speedKmh: liveSpeedKmh(state, d.lastSpeedMps),
    metadata: null,
    deviceMetadata: null,
    licensePlate: d.vehicle?.licensePlate ?? null,
    description: null,
    iconEmoji: "📡",
    vehicleId: d.vehicle?.id ?? null,
    vehicleName: d.vehicle ? (d.vehicle.displayName ?? d.vehicle.name) : null,
    hardware: {
      id: d.id,
      imei: d.imei,
      status: d.status,
      brand: d.brand,
      model: d.model,
      protocol: d.protocol,
      label: d.label,
      lastRecordCount: d.lastRecordCount,
      lastFixAt: d.lastFixAt?.toISOString() ?? null,
    },
    categories: d.trackerCategories.map((entry) => entry.category),
  };
}

export async function GET(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const url = new URL(req.url);
  // Zoekterm begrenzen: de 11-clause contains/JSON-zoekopdracht wordt anders
  // misbruikbaar met megabytes aan invoer.
  const q = (url.searchParams.get("q") ?? "").trim().slice(0, 100);
  const sourceType = url.searchParams.get("sourceType") ?? "";
  const verification = url.searchParams.get("verificationStatus") ?? "";
  const connection = url.searchParams.get("connection") ?? "";
  const categoryId = url.searchParams.get("categoryId") ?? "";
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit") ?? 50) || 50, 1), 100);
  const offset = Math.max(Number(url.searchParams.get("offset") ?? 0) || 0, 0);

  const isAdmin = auth!.user.role === "admin";
  const ownerFilter = isAdmin ? {} : { ownerUserId: auth!.user.id };
  if (categoryId) {
    const category = await prisma.category.findFirst({
      where: { id: categoryId, ownerUserId: auth!.user.id, scope: "tracker" },
      select: { id: true },
    });
    if (!category) {
      return NextResponse.json({ error: "Categorie niet gevonden" }, { status: 404 });
    }
  }

  const where = {
    deletedAt: null,
    ...ownerFilter,
    ...(sourceType && sourceType !== "all" ? { sourceType } : {}),
    ...(verification ? { verificationStatus: verification } : {}),
    ...(q ? searchFilter(q) : {}),
    ...(categoryId ? { trackerCategories: { some: { categoryId } } } : {}),
  };

  // Apparaat-rijen zonder voertuig: alleen relevant als we hardware tonen.
  const includeDevices =
    !sourceType || sourceType === "all" || sourceType === "hardware";

  const deviceAnd: Array<Record<string, unknown>> = [
    // Alleen apparaten zonder (geldige) voertuigkoppeling: gekoppelde
    // apparaten horen bij hun IngestSource-rij en worden daar getoond.
    { OR: [{ vehicleId: null }, { vehicle: { deletedAt: { not: null } } }] },
  ];
  if (q) {
    deviceAnd.push({
      OR: [
        { imei: { contains: q } },
        { label: { contains: q, mode: "insensitive" } },
        { brand: { contains: q, mode: "insensitive" } },
        { model: { contains: q, mode: "insensitive" } },
      ],
    });
  }
  // Zelfde verificatiefilter als bij sources (afgeleid uit status + koppeling).
  if (verification === "verified") {
    deviceAnd.push({ AND: [{ status: { not: "revoked" } }, { vehicleId: { not: null } }] });
  } else if (verification === "revoked") {
    deviceAnd.push({ status: "revoked" });
  } else if (verification === "unverified") {
    deviceAnd.push({ AND: [{ status: { not: "revoked" } }, { vehicleId: null }] });
  }
  const deviceWhere = {
    deletedAt: null,
    ...ownerFilter,
    AND: deviceAnd,
    ...(categoryId ? { trackerCategories: { some: { categoryId } } } : {}),
  };

  const [sourceTotal, rows, deviceTotal, deviceRows] = await Promise.all([
    prisma.ingestSource.count({ where }),
    prisma.ingestSource.findMany({
      where,
      orderBy: { receivedAt: "desc" },
      take: limit + offset,
      include: {
        devices: { where: { deletedAt: null }, take: 1 },
        trackerCategories: {
          where: { category: { ownerUserId: auth!.user.id } },
          include: {
            category: { select: { id: true, name: true, iconEmoji: true, description: true } },
          },
        },
      },
    }),
    includeDevices
      ? prisma.gpsDevice.count({ where: deviceWhere })
      : Promise.resolve(0),
    includeDevices
      ? prisma.gpsDevice.findMany({
          where: deviceWhere,
          orderBy: [{ lastSeenAt: { sort: "desc", nulls: "last" } }, { createdAt: "desc" }],
          take: limit + offset,
          include: {
            vehicle: { select: { id: true, name: true, displayName: true, licensePlate: true } },
            trackerCategories: {
              where: { category: { ownerUserId: auth!.user.id } },
              include: {
                category: { select: { id: true, name: true, iconEmoji: true, description: true } },
              },
            },
          },
        })
      : Promise.resolve([]),
  ]);

  const sourceItems = rows.map((t) => {
    const device = t.devices[0] ?? null;
    const state = device
      ? deviceConnectionState(t.receivedAt, device.status)
      : sourceTrackingState(t);
    return {
      id: t.id,
      recordType: "source" as const,
      name: t.name,
      displayName: t.displayName,
      externalId: t.externalId,
      sourceType: t.sourceType,
      verificationStatus: t.verificationStatus,
      connectionState: state,
      lastSeen: t.receivedAt.toISOString(),
      firstSeenAt: (t.firstSeenAt ?? t.createdAt).toISOString(),
      latitude: t.latitude,
      longitude: t.longitude,
      speedKmh: liveSpeedKmh(state, t.speedMps),
      metadata: t.metadata ?? null,
      deviceMetadata: t.deviceMetadata ?? null,
      licensePlate: t.licensePlate,
      description: t.description,
      iconEmoji: t.iconEmoji,
      vehicleId: t.sourceType === "mobile" ? null : t.id,
      vehicleName: t.sourceType === "mobile" ? null : (t.displayName ?? t.name),
      hardware: device
        ? {
            id: device.id,
            imei: device.imei,
            status: device.status,
            brand: device.brand,
            model: device.model,
            protocol: device.protocol,
            label: device.label,
            lastRecordCount: device.lastRecordCount,
            lastFixAt: device.lastFixAt?.toISOString() ?? null,
          }
        : null,
      categories: t.trackerCategories.map((entry) => entry.category),
    };
  });

  const deviceItems = deviceRows.map(deviceToTracker);

  // Samenvoegen + serverse paginatie: beide bronnen klein (wagenpark 10-40),
  // vóór het samenvoegen beperkt opgehaald tot limit+offset.
  const merged = [...sourceItems, ...deviceItems]
    .sort((a, b) => (a.lastSeen < b.lastSeen ? 1 : a.lastSeen > b.lastSeen ? -1 : 0));

  const filtered = merged.filter((t) => {
    if (!connection || connection === "all") return true;
    if (connection === "online") return t.connectionState === "online";
    if (connection === "offline") return t.connectionState === "offline" || t.connectionState === "revoked";
    if (connection === "stale") return t.connectionState === "stale" || t.connectionState === "unknown";
    return true;
  });
  const items = filtered.slice(offset, offset + limit);

  // B28-fix: total/hasMore werden vóór de connection-filter berekend — met
  // een actief verbindingsfilter klopte de paginering niet. Nu tellen we
  // ná filtering; zonder verfilter blijven de DB-tellingen (exact, ook boven
  // de fetch-cap).
  const connectionFiltered = !!connection && connection !== "all";
  const total = connectionFiltered ? filtered.length : sourceTotal + deviceTotal;

  return NextResponse.json({
    trackers: items,
    total,
    limit,
    offset,
    hasMore: offset + items.length < total,
  });
}

export async function POST(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const body = await req.json().catch(() => null);
  const parsed = trackerCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ongeldige invoer", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const d = parsed.data;

  // Unieke serienummer controleren
  const existingSerial = await prisma.ingestSource.findFirst({
    where: { trackerSerial: d.serialNumber },
  });
  if (existingSerial) {
    return NextResponse.json({ error: "Serienummer bestaat al" }, { status: 409 });
  }

  // Unieke naam controleren (ook in prullenbak)
  const existingName = await prisma.ingestSource.findUnique({ where: { name: d.name } });
  if (existingName) {
    if (existingName.deletedAt) {
      return NextResponse.json(
        { error: "Naam staat in de prullenbak — herstel of verwijder dat record eerst definitief" },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: "Naam bestaat al" }, { status: 409 });
  }

  // B14-fix: check-then-create racet (unieke naam + serienummer) — P2002 → 409.
  let tracker;
  try {
    tracker = await prisma.ingestSource.create({
      data: {
        name: d.name,
        trackerSerial: d.serialNumber,
        trackerBrand: d.brand,
        trackerType: d.trackerType,
        simCardNumber: d.simCardNumber,
        trackerSource: d.sourceType,
        ownerUserId: auth.user.id,
      },
    });
  } catch (err) {
    if ((err as { code?: string })?.code === "P2002") {
      return NextResponse.json(
        { error: "Naam of serienummer bestaat al" },
        { status: 409 }
      );
    }
    throw err;
  }

  return NextResponse.json(
    {
      id: tracker.id,
      name: tracker.name,
      serialNumber: tracker.trackerSerial,
      sourceType: tracker.trackerSource,
      createdAt: tracker.createdAt.toISOString(),
    },
    { status: 201 }
  );
}
