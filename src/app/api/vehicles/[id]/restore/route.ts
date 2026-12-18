// POST /api/vehicles/[id]/restore — herstel uit de prullenbak
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth, requireUuid } from "@/lib/api-helpers";
import { restoreEntity } from "@/lib/soft-delete";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id } = await params;
  const badId = requireUuid(id);
  if (badId) return badId;
  const vehicle = await prisma.ingestSource.findUnique({ where: { id } });

  // D5: gedeelde restore-semantiek (404/400 + audit); eigenaarscontrole
  // (IDOR-fix) als authorize-closure — alleen eigen voertuigen (of admin).
  return restoreEntity({
    row: vehicle,
    authorize: (row) =>
      auth.user.role !== "admin" && row.ownerUserId !== auth.user.id
        ? NextResponse.json({ error: "Geen toegang tot dit voertuig" }, { status: 403 })
        : null,
    // Naam-uniekheid: het verwijderde record houdt zijn naam in de DB (unieke
    // constraint), dus er kan geen actief voertuig dezelfde naam voeren —
    // herstel kan hier nooit op een naam-conflict stuiten.
    apply: () =>
      prisma.ingestSource.update({ where: { id }, data: { deletedAt: null, deletedBy: null } }),
    actorId: auth.user.id,
    auditAction: "vehicle.restore",
    targetType: "vehicle",
    targetId: id,
    auditDetail: { name: vehicle?.name },
    response: (restored) =>
      NextResponse.json({
        ok: true,
        id: restored.id,
        name: restored.name,
        displayName: restored.displayName ?? restored.name,
        isActive: restored.isActive,
        createdAt: restored.createdAt.toISOString(),
        updatedAt: restored.updatedAt.toISOString(),
      }),
  });
}
