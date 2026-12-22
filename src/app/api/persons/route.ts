// Personen API: GET (lijst) + POST (aanmaken)
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";
import { personBaseSchema } from "@/lib/validation";

export async function GET() {
  const { auth, res } = await requireAuth();
  if (res) return res;

  // Soft delete: verwijderde personen en gekoppelde verwijderde voertuigen tonen
  const persons = await prisma.person.findMany({
    where: { deletedAt: null },
    // B28: sane cap i.p.v. onbeperkte findMany.
    take: 1000,
    include: {
      categories: {
        where: { category: { ownerUserId: auth!.user.id } },
        include: {
          category: { select: { id: true, name: true, iconEmoji: true, description: true } },
        },
      },
      vehicles: {
        where: { vehicle: { deletedAt: null } },
        include: { vehicle: { select: { id: true, displayName: true, name: true, licensePlate: true } } },
      },
    },
    orderBy: { name: "asc" },
  });

  return NextResponse.json({
    persons: persons.map((p) => ({
      ...p,
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
      categories: p.categories.map((entry) => entry.category),
      vehicles: p.vehicles.map((v) => ({
        id: v.vehicle.id,
        displayName: v.vehicle.displayName ?? v.vehicle.name,
        licensePlate: v.vehicle.licensePlate,
      })),
    })),
  });
}

export async function POST(req: NextRequest) {
  const { res } = await requireAuth();
  if (res) return res;

  const body = await req.json().catch(() => null);
  const parsed = personBaseSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ongeldige invoer", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  const person = await prisma.person.create({ data: parsed.data });
  return NextResponse.json(
    { ...person, createdAt: person.createdAt.toISOString(), updatedAt: person.updatedAt.toISOString() },
    { status: 201 }
  );
}
