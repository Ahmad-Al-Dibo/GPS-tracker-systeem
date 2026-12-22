import { NextRequest, NextResponse } from "next/server";
import { CategoryScope } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";

const assignmentSchema = z.object({
  scope: z.nativeEnum(CategoryScope),
  categoryId: z.string().uuid(),
  action: z.enum(["add", "remove"]),
  items: z.array(
    z.object({
      id: z.string().uuid(),
      recordType: z.enum(["source", "device"]).optional(),
    })
  ).min(1).max(500),
});

export async function POST(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const body: unknown = await req.json().catch(() => null);
  const parsed = assignmentSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Ongeldige categorie-toewijzing" }, { status: 400 });
  }

  const { scope, categoryId, action } = parsed.data;
  const items = [...new Map(parsed.data.items.map((item) => [`${item.recordType ?? ""}:${item.id}`, item])).values()];
  const category = await prisma.category.findFirst({
    where: { id: categoryId, ownerUserId: auth!.user.id, scope },
    select: { id: true },
  });
  if (!category) {
    return NextResponse.json({ error: "Categorie niet gevonden" }, { status: 404 });
  }

  const ownerFilter = auth!.user.role === "admin" ? {} : { ownerUserId: auth!.user.id };
  const valid = await prisma.$transaction(async (tx) => {
    if (scope === "vehicle") {
      if (items.some((item) => item.recordType)) return false;
      const ids = items.map((item) => item.id);
      const count = await tx.ingestSource.count({
        where: { id: { in: ids }, deletedAt: null, ...ownerFilter },
      });
      if (count !== ids.length) return false;
      if (action === "add") {
        await tx.vehicleCategory.createMany({
          data: ids.map((vehicleId) => ({ categoryId, vehicleId })),
          skipDuplicates: true,
        });
      } else {
        await tx.vehicleCategory.deleteMany({ where: { categoryId, vehicleId: { in: ids } } });
      }
      return true;
    }

    if (scope === "person") {
      if (items.some((item) => item.recordType)) return false;
      const ids = items.map((item) => item.id);
      const count = await tx.person.count({ where: { id: { in: ids }, deletedAt: null } });
      if (count !== ids.length) return false;
      if (action === "add") {
        await tx.personCategory.createMany({
          data: ids.map((personId) => ({ categoryId, personId })),
          skipDuplicates: true,
        });
      } else {
        await tx.personCategory.deleteMany({ where: { categoryId, personId: { in: ids } } });
      }
      return true;
    }

    if (items.some((item) => !item.recordType)) return false;
    const sourceIds = items.filter((item) => item.recordType === "source").map((item) => item.id);
    const deviceIds = items.filter((item) => item.recordType === "device").map((item) => item.id);
    const [sourceCount, deviceCount] = await Promise.all([
      sourceIds.length
        ? tx.ingestSource.count({ where: { id: { in: sourceIds }, deletedAt: null, ...ownerFilter } })
        : Promise.resolve(0),
      deviceIds.length
        ? tx.gpsDevice.count({ where: { id: { in: deviceIds }, deletedAt: null, ...ownerFilter } })
        : Promise.resolve(0),
    ]);
    if (sourceCount !== sourceIds.length || deviceCount !== deviceIds.length) return false;

    if (action === "add") {
      await Promise.all([
        sourceIds.length
          ? tx.trackerSourceCategory.createMany({
              data: sourceIds.map((trackerId) => ({ categoryId, trackerId })),
              skipDuplicates: true,
            })
          : Promise.resolve(),
        deviceIds.length
          ? tx.trackerDeviceCategory.createMany({
              data: deviceIds.map((deviceId) => ({ categoryId, deviceId })),
              skipDuplicates: true,
            })
          : Promise.resolve(),
      ]);
    } else {
      await Promise.all([
        sourceIds.length
          ? tx.trackerSourceCategory.deleteMany({ where: { categoryId, trackerId: { in: sourceIds } } })
          : Promise.resolve(),
        deviceIds.length
          ? tx.trackerDeviceCategory.deleteMany({ where: { categoryId, deviceId: { in: deviceIds } } })
          : Promise.resolve(),
      ]);
    }
    return true;
  });

  if (!valid) {
    return NextResponse.json({ error: "Een of meer items zijn niet beschikbaar" }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
