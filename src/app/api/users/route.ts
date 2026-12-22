// Users API: beheer (admin only)
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAdmin } from "@/lib/api-helpers";
import { logAudit } from "@/lib/audit";
import { invalidateCache } from "@/lib/ttl-cache";
import { z } from "zod";

// Validatie vóór de Prisma-write (B5-fix): niet-bestaand userId gaf P2025 →
// 500 i.p.v. 404; een body zonder role/isActive leverde "empty data" → 500.
const userUpdateSchema = z
  .object({
    userId: z.string().uuid(),
    role: z.enum(["user", "admin"]).optional(),
    isActive: z.boolean().optional(),
  })
  .refine((d) => d.role !== undefined || d.isActive !== undefined, {
    message: "role of isActive verplicht",
  });

export async function GET() {
  const { res } = await requireAdmin();
  if (res) return res;

  const users = await prisma.user.findMany({
    select: {
      id: true,
      email: true,
      username: true,
      role: true,
      isActive: true,
      createdAt: true,
      _count: { select: { sources: true, apiKeys: true } },
    },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json({
    users: users.map((u) => ({
      ...u,
      createdAt: u.createdAt.toISOString(),
    })),
  });
}

export async function PATCH(req: NextRequest) {
  const { auth, res } = await requireAdmin();
  if (res) return res;

  const body = await req.json().catch(() => null);
  const parsed = userUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ongeldige invoer", details: parsed.error.flatten() },
      { status: 400 }
    );
  }
  const { userId, role, isActive } = parsed.data;

  // Eigen account niet deactiveren
  if (userId === auth.user.id && isActive === false) {
    return NextResponse.json(
      { error: "Je kunt je eigen account niet deactiveren" },
      { status: 400 }
    );
  }

  const data: Record<string, unknown> = {};
  if (role) data.role = role;
  if (isActive !== undefined) data.isActive = isActive;

  // Niet-bestaande gebruiker → 404 (P2025 gaf eerst een 500).
  const target = await prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
  if (!target) {
    return NextResponse.json({ error: "Gebruiker niet gevonden" }, { status: 404 });
  }

  const updated = await prisma.user.update({
    where: { id: userId },
    data,
    select: { id: true, email: true, username: true, role: true, isActive: true },
  });
  // Rolwijziging → ontvangerslijst geofence-notificaties verversen (B26).
  if (role) invalidateCache("geofence-notify:admins");

  // Bij deactiveren: sessies intrekken
  if (isActive === false) {
    await prisma.session.updateMany({
      where: { userId },
      data: { revokedAt: new Date() },
    });
  }

  await logAudit(auth.user.id, "user.updated", "user", userId, data as Record<string, string | number | boolean>);

  return NextResponse.json(updated);
}
