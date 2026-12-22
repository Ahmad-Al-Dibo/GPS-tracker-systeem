// Geofences API: PATCH + DELETE
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAdmin } from "@/lib/api-helpers";
import { logAudit } from "@/lib/audit";
import { invalidateCache } from "@/lib/ttl-cache";
import { z } from "zod";

// Validatie vóór de Prisma-write (B5-fix): `coordinates` werd ongevalideerd
// doorgeschoven (POST /api/geofences valideert wél) → corrupte polygon die de
// engine later stilzwijgend negeert; overige velden konden elke type krijgen.
const geofenceUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    description: z.string().trim().max(300).nullable().optional(),
    color: z.string().regex(/^#[0-9a-fA-F]{6}$/, "Hex-kleur (#RRGGBB) verwacht").optional(),
    coordinates: z.string().min(2).optional(),
    isActive: z.boolean().optional(),
    notificationMessage: z.string().trim().max(200).nullable().optional(),
    notifyOnEnter: z.boolean().optional(),
    notifyOnExit: z.boolean().optional(),
  })
  .refine((d) => Object.keys(d).length > 0, { message: "Geen wijzigingen opgegeven" });

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAdmin();
  if (res) return res;

  const { id } = await params;
  const existing = await prisma.geofence.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });

  const body = await req.json().catch(() => null);
  const parsed = geofenceUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ongeldige invoer", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  // Zelfde polygon-validatie als POST (minimaal 3 punten, geldige JSON).
  if (parsed.data.coordinates !== undefined) {
    try {
      const coords = JSON.parse(parsed.data.coordinates);
      if (!Array.isArray(coords) || coords.length < 3) {
        return NextResponse.json(
          { error: "Polygon moet minimaal 3 punten hebben" },
          { status: 400 }
        );
      }
    } catch {
      return NextResponse.json({ error: "Ongeldige coördinaten" }, { status: 400 });
    }
  }

  const updated = await prisma.geofence.update({ where: { id }, data: parsed.data });
  invalidateCache("geofence-notify:geofences"); // B26-cache verversen
  await logAudit(auth.user.id, "geofence.updated", "geofence", id);

  return NextResponse.json({
    ...updated,
    createdAt: updated.createdAt.toISOString(),
    updatedAt: updated.updatedAt.toISOString(),
  });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAdmin();
  if (res) return res;

  const { id } = await params;
  const existing = await prisma.geofence.findUnique({ where: { id } });
  if (!existing) return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });

  await prisma.geofence.delete({ where: { id } });
  invalidateCache("geofence-notify:geofences"); // B26-cache verversen
  await logAudit(auth.user.id, "geofence.deleted", "geofence", id, { name: existing.name });

  return NextResponse.json({ ok: true });
}
