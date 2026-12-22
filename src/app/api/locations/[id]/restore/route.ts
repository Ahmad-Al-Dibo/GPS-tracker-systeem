// POST /api/locations/[id]/restore — herstel uit prullenbak van de module
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";
import { restoreEntity } from "@/lib/soft-delete";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id } = await params;
  const location = await prisma.managedLocation.findUnique({ where: { id } });

  // D5: gedeelde restore-semantiek (404/400 + audit); ownership-guard (B10)
  // als authorize-closure.
  return restoreEntity({
    row: location,
    authorize: (row) =>
      auth.user.role !== "admin" && row.createdById !== auth.user.id
        ? NextResponse.json({ error: "Geen toegang tot deze locatie" }, { status: 403 })
        : null,
    apply: () => prisma.managedLocation.update({ where: { id }, data: { deletedAt: null } }),
    actorId: auth.user.id,
    auditAction: "location.restored",
    targetType: "location",
    targetId: id,
    auditDetail: { name: location?.name },
    response: (restored) =>
      NextResponse.json({ ok: true, id: restored.id, name: restored.name }),
  });
}
