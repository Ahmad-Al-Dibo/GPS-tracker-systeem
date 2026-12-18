// POST /api/persons/[id]/restore — herstel uit de prullenbak
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";
import { restoreEntity } from "@/lib/soft-delete";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id } = await params;
  const person = await prisma.person.findUnique({ where: { id } });

  // D5: gedeelde restore-semantiek (404/400 + audit) in lib/soft-delete.
  return restoreEntity({
    row: person,
    // Alleen zichtbaarheid terugzetten; er verandert verder niets
    // (geen rechten/tracker-status die gewijzigd zijn bij verwijderen).
    apply: () =>
      prisma.person.update({ where: { id }, data: { deletedAt: null, deletedBy: null } }),
    actorId: auth.user.id,
    auditAction: "person.restore",
    targetType: "person",
    targetId: id,
    auditDetail: { name: person?.name },
    response: (restored) =>
      NextResponse.json({
        ok: true,
        id: restored.id,
        name: restored.name,
        createdAt: restored.createdAt.toISOString(),
        updatedAt: restored.updatedAt.toISOString(),
      }),
  });
}
