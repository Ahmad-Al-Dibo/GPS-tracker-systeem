import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";

const categoryUpdateSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    iconEmoji: z.string().trim().min(1).max(8).optional(),
    description: z.string().trim().max(300).nullable().optional(),
  })
  .refine((value) => Object.keys(value).length > 0);

type Params = { params: Promise<{ id: string }> };

export async function PATCH(req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id } = await params;
  const existing = await prisma.category.findFirst({
    where: { id, ownerUserId: auth!.user.id },
  });
  if (!existing) return NextResponse.json({ error: "Categorie niet gevonden" }, { status: 404 });

  const body: unknown = await req.json().catch(() => null);
  const parsed = categoryUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Ongeldige categorie" }, { status: 400 });
  }

  try {
    const category = await prisma.category.update({
      where: { id },
      data: parsed.data,
    });
    return NextResponse.json({ category });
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

export async function DELETE(_req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id } = await params;
  const result = await prisma.category.deleteMany({
    where: { id, ownerUserId: auth!.user.id },
  });
  if (result.count === 0) {
    return NextResponse.json({ error: "Categorie niet gevonden" }, { status: 404 });
  }

  return NextResponse.json({ ok: true });
}
