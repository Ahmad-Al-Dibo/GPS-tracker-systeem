import { NextRequest, NextResponse } from "next/server";
import { CategoryScope, Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";

const categorySchema = z.object({
  scope: z.nativeEnum(CategoryScope),
  name: z.string().trim().min(1).max(60),
  iconEmoji: z.string().trim().min(1).max(8).default("📁"),
  description: z.string().trim().max(300).nullable().optional(),
});

export async function GET(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const parsedScope = z.nativeEnum(CategoryScope).safeParse(req.nextUrl.searchParams.get("scope"));
  if (!parsedScope.success) {
    return NextResponse.json({ error: "Ongeldige categoriepagina" }, { status: 400 });
  }

  const categories = await prisma.category.findMany({
    where: { ownerUserId: auth!.user.id, scope: parsedScope.data },
    include: {
      _count: {
        select: {
          vehicleItems: true,
          personItems: true,
          trackerSourceItems: true,
          trackerDeviceItems: true,
        },
      },
    },
    orderBy: [{ name: "asc" }, { createdAt: "asc" }],
  });

  return NextResponse.json({
    categories: categories.map((category) => ({
      id: category.id,
      scope: category.scope,
      name: category.name,
      iconEmoji: category.iconEmoji,
      description: category.description,
      itemCount:
        category.scope === "vehicle"
          ? category._count.vehicleItems
          : category.scope === "person"
            ? category._count.personItems
            : category._count.trackerSourceItems + category._count.trackerDeviceItems,
    })),
  });
}

export async function POST(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const body: unknown = await req.json().catch(() => null);
  const parsed = categorySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Ongeldige categorie" }, { status: 400 });
  }

  try {
    const category = await prisma.category.create({
      data: { ...parsed.data, ownerUserId: auth!.user.id },
    });
    return NextResponse.json({ category }, { status: 201 });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      return NextResponse.json(
        { error: "Er bestaat al een categorie met deze naam op deze pagina" },
        { status: 409 }
      );
    }
    throw error;
  }
}
