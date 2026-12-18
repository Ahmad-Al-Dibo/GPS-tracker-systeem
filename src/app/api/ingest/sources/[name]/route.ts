// PATCH/DELETE /api/ingest/sources/[name] — beheren of verwijderen (soft delete)
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";
import { softDeleteEntity } from "@/lib/soft-delete";
import { updateSourceSchema } from "@/lib/validation";

type Params = { params: Promise<{ name: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { name } = await params;
  const source = await prisma.ingestSource.findUnique({ where: { name } });
  if (!source || source.deletedAt) {
    return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });
  }
  if (source.ownerUserId !== auth.user.id && auth.user.role !== "admin") {
    return NextResponse.json({ error: "Geen toegang" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = updateSourceSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Ongeldige invoer" }, { status: 400 });
  }

  const updated = await prisma.ingestSource.update({
    where: { id: source.id },
    data: {
      ...(parsed.data.iconEmoji != null ? { iconEmoji: parsed.data.iconEmoji } : {}),
      ...(parsed.data.displayName !== undefined ? { displayName: parsed.data.displayName } : {}),
      ...(parsed.data.description !== undefined ? { description: parsed.data.description } : {}),
    },
  });

  return NextResponse.json({
    id: updated.id,
    name: updated.name,
    displayName: updated.displayName ?? updated.name,
    iconEmoji: updated.iconEmoji,
    description: updated.description,
  });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { name } = await params;
  const source = await prisma.ingestSource.findUnique({ where: { name } });
  if (!source) return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });
  if (source.ownerUserId !== auth.user.id && auth.user.role !== "admin") {
    return NextResponse.json({ error: "Geen toegang" }, { status: 403 });
  }

  // Soft delete: record blijft in DB (prullenbak), GPS-geschiedenis behouden.
  // D5: gedeelde semantiek (409 + audit + response) in lib/soft-delete.
  return softDeleteEntity({
    existing: source,
    apply: () =>
      prisma.ingestSource.update({
        where: { id: source.id },
        data: { deletedAt: new Date(), deletedBy: auth.user.id },
      }),
    actorId: auth.user.id,
    auditAction: "vehicle.delete",
    targetType: "vehicle",
    targetId: source.id,
    auditDetail: { name: source.name, via: "ingest-sources" },
  });
}

// GET trail
export async function GET(req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { name } = await params;
  const source = await prisma.ingestSource.findUnique({ where: { name } });
  if (!source || source.deletedAt) {
    return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });
  }
  if (source.ownerUserId !== auth.user.id && auth.user.role !== "admin") {
    return NextResponse.json({ error: "Geen toegang" }, { status: 403 });
  }

  const url = new URL(req.url);
  const rawLimit = Number(url.searchParams.get("limit") ?? 300);
  // Niet-numerieke waarden (bv. ?limit=abc) gaven NaN → Prisma-fout (500).
  const limit = Number.isFinite(rawLimit) ? Math.min(2000, Math.max(10, rawLimit)) : 300;

  // Tijdsvenster (geschiedenisfilter): ?from=...&to=... (ISO-datetimes).
  const from = url.searchParams.get("from");
  const to = url.searchParams.get("to");
  const fromDate = from ? new Date(from) : null;
  const toDate = to ? new Date(to) : null;

  const points = await prisma.ingestPoint.findMany({
    where: {
      sourceId: source.id,
      ...(fromDate || toDate
        ? {
            sampledAt: {
              ...(fromDate && !Number.isNaN(fromDate.getTime()) ? { gte: fromDate } : {}),
              ...(toDate && !Number.isNaN(toDate.getTime()) ? { lte: toDate } : {}),
            },
          }
        : {}),
    },
    orderBy: { sampledAt: "desc" },
    take: limit,
    select: { latitude: true, longitude: true, speedMps: true, sampledAt: true },
  });

  return NextResponse.json({
    name: source.name,
    trail: points.reverse().map((p) => ({
      latitude: p.latitude,
      longitude: p.longitude,
      speedMps: p.speedMps,
      sampledAt: p.sampledAt.toISOString(),
    })),
  });
}
