// Locaties API: GET (lijst met filters) + POST (aanmaken)
// Actief-beleid: temporary locaties zijn actief zolang startsAt <= nu < expiresAt
// (verval is EXCLUSIEF: expiresAt <= nu = verlopen). Backend bepaalt dit —
// niet alleen een frontend-timer.
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";
import { logAudit } from "@/lib/audit";
import { locationBaseSchema } from "@/lib/validation";
import { validateLocationWindow } from "@/lib/locations/window";
import { serializeLocation } from "@/lib/locations/serialize";
import type { Prisma } from "@prisma/client";

// D11: POST-variant = base direct (create met verplichte naam/adres/coords).
const locationSchema = locationBaseSchema;

/** Actieve filter: permanent; temporary met venster dat nu overlapt. */
function activeLocationWhere(now: Date): Prisma.ManagedLocationWhereInput {
  return {
    OR: [
      { type: "permanent" },
      {
        type: "temporary",
        AND: [
          { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
          { expiresAt: { gt: now } },
        ],
      },
    ],
  };
}

export async function GET(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const url = new URL(req.url);
  const type = url.searchParams.get("type"); // permanent|temporary
  const status = url.searchParams.get("status") ?? "active"; // active|expired|all|deleted
  const q = url.searchParams.get("q")?.trim();

  const now = new Date();
  const where: Prisma.ManagedLocationWhereInput = {};
  // Tenancy (B10): niet-admin ziet alleen eigen locaties; legacy-rijen zonder
  // eigenaar (createdById null) zijn voorbehouden aan admins.
  if (auth.user.role !== "admin") where.createdById = auth.user.id;
  // B28: offset-ondersteuning naast de bestaande take(500).
  const offset = Math.max(0, Number(url.searchParams.get("offset") ?? 0) || 0);

  if (status === "deleted") {
    where.deletedAt = { not: null };
  } else {
    where.deletedAt = null;
    // AND-semantiek: actief-venster EN zoekterm moeten beide kloppen
    const and: Prisma.ManagedLocationWhereInput[] = [];
    if (status === "active") {
      and.push(activeLocationWhere(now));
    } else if (status === "expired") {
      and.push({
        type: "temporary",
        OR: [
          { expiresAt: { lte: now } },
          { startsAt: { gt: now } }, // toekomstig = nog niet actief
        ],
      });
    }
    if (q) {
      and.push({
        OR: [
          { name: { contains: q, mode: "insensitive" } },
          { address: { contains: q, mode: "insensitive" } },
        ],
      });
    }
    if (type && (type === "permanent" || type === "temporary")) {
      where.type = type;
    }
    if (and.length > 0) where.AND = and;
  }

  const locations = await prisma.managedLocation.findMany({
    where,
    orderBy: { updatedAt: "desc" },
    take: 500,
    skip: offset,
  });

  return NextResponse.json({
    locations: locations.map((l) => serializeLocation(l, now)),
    serverTime: now.toISOString(),
  });
}

export async function POST(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const body = await req.json().catch(() => null);
  const parsed = locationSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ongeldige invoer", details: parsed.error.flatten() },
      { status: 400 }
    );
  }
  const d = parsed.data;

  // Backend-regels: temporary vereist expiresAt; venster-consistentie (D8)
  const windowError = validateLocationWindow(
    {
      type: d.type,
      startsAt: d.startsAt ? new Date(d.startsAt) : null,
      expiresAt: d.expiresAt ? new Date(d.expiresAt) : null,
    },
    { requireFutureExpiry: true }
  );
  if (windowError) {
    return NextResponse.json({ error: windowError }, { status: 400 });
  }

  const location = await prisma.managedLocation.create({
    data: {
      name: d.name,
      address: d.address,
      latitude: d.latitude,
      longitude: d.longitude,
      geocodeProvider: d.geocodeProvider ?? "manual",
      geocodeLabel: d.geocodeLabel ?? null,
      type: d.type,
      startsAt: d.startsAt ? new Date(d.startsAt) : null,
      expiresAt: d.expiresAt ? new Date(d.expiresAt) : null,
      notes: d.notes ?? null,
      color: d.color ?? null,
      createdById: auth.user.id,
    },
  });

  await logAudit(auth.user.id, "location.created", "location", location.id, {
    name: location.name,
    type: location.type,
  });

  return NextResponse.json(
    {
      ...location,
      startsAt: location.startsAt?.toISOString() ?? null,
      expiresAt: location.expiresAt?.toISOString() ?? null,
      createdAt: location.createdAt.toISOString(),
      updatedAt: location.updatedAt.toISOString(),
    },
    { status: 201 }
  );
}
