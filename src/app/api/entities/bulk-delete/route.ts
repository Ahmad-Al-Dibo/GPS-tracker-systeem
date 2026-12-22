import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";
import { logAudit } from "@/lib/audit";

const requestSchema = z.object({
  scope: z.enum(["vehicle", "person", "tracker"]),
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
  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Ongeldige selectie" }, { status: 400 });
  }

  const { scope } = parsed.data;
  const items = [...new Map(parsed.data.items.map((item) => [`${item.recordType ?? ""}:${item.id}`, item])).values()];
  const ids = [...new Set(items.map((item) => item.id))];
  const ownerFilter = auth!.user.role === "admin" ? {} : { ownerUserId: auth!.user.id };
  const deletedAt = new Date();

  if (scope === "vehicle") {
    if (items.some((item) => item.recordType)) {
      return NextResponse.json({ error: "Ongeldige voertuigselectie" }, { status: 400 });
    }
    // D5-noot: deze bulk-variant is bewust transactioneel (findMany +
    // updateMany in één $transaction met all-or-nothing) en past daardoor
    // niet in de enkelvoudige softDeleteEntity-helper uit lib/soft-delete —
    // de semantiek (deletedAt/deletedBy + audit per record) is wel gelijk.
    const result = await prisma.$transaction(async (tx) => {
      const records = await tx.ingestSource.findMany({
        where: { id: { in: ids }, deletedAt: null, ...ownerFilter },
        select: { id: true, name: true },
      });
      if (records.length !== ids.length) return null;
      const updated = await tx.ingestSource.updateMany({
        where: { id: { in: ids }, deletedAt: null, ...ownerFilter },
        data: { deletedAt, deletedBy: auth!.user.id },
      });
      return updated.count === ids.length ? records : null;
    });
    if (!result) {
      return NextResponse.json({ error: "Een of meer voertuigen zijn niet beschikbaar" }, { status: 404 });
    }
    await Promise.all(result.map((vehicle) =>
      logAudit(auth!.user.id, "vehicle.delete", "vehicle", vehicle.id, { name: vehicle.name, bulk: true })
    ));
    return NextResponse.json({ ok: true, deletedCount: result.length });
  }

  if (scope === "person") {
    if (items.some((item) => item.recordType)) {
      return NextResponse.json({ error: "Ongeldige personenselectie" }, { status: 400 });
    }
    const result = await prisma.$transaction(async (tx) => {
      const records = await tx.person.findMany({
        where: { id: { in: ids }, deletedAt: null },
        select: { id: true, name: true },
      });
      if (records.length !== ids.length) return null;
      const updated = await tx.person.updateMany({
        where: { id: { in: ids }, deletedAt: null },
        data: { deletedAt, deletedBy: auth!.user.id },
      });
      return updated.count === ids.length ? records : null;
    });
    if (!result) {
      return NextResponse.json({ error: "Een of meer personen zijn niet beschikbaar" }, { status: 404 });
    }
    await Promise.all(result.map((person) =>
      logAudit(auth!.user.id, "person.delete", "person", person.id, { name: person.name, bulk: true })
    ));
    return NextResponse.json({ ok: true, deletedCount: result.length });
  }

  if (items.some((item) => !item.recordType)) {
    return NextResponse.json({ error: "Ongeldige GPS-apparaatselectie" }, { status: 400 });
  }
  const sourceIds = items.filter((item) => item.recordType === "source").map((item) => item.id);
  const deviceIds = items.filter((item) => item.recordType === "device").map((item) => item.id);
  const result = await prisma.$transaction(async (tx) => {
    const [sources, devices] = await Promise.all([
      sourceIds.length
        ? tx.ingestSource.findMany({
            where: { id: { in: sourceIds }, deletedAt: null, ...ownerFilter },
            select: { id: true, name: true },
          })
        : Promise.resolve([]),
      deviceIds.length
        ? tx.gpsDevice.findMany({
            where: { id: { in: deviceIds }, deletedAt: null, ...ownerFilter },
            select: { id: true, label: true, imei: true },
          })
        : Promise.resolve([]),
    ]);
    if (sources.length !== sourceIds.length || devices.length !== deviceIds.length) return null;

    const [updatedSources, updatedDevices] = await Promise.all([
      sourceIds.length
        ? tx.ingestSource.updateMany({
            where: { id: { in: sourceIds }, deletedAt: null, ...ownerFilter },
            data: { deletedAt, deletedBy: auth!.user.id },
          })
        : Promise.resolve({ count: 0 }),
      deviceIds.length
        ? tx.gpsDevice.updateMany({
            where: { id: { in: deviceIds }, deletedAt: null, ...ownerFilter },
            data: { deletedAt, status: "revoked", revokedAt: deletedAt },
          })
        : Promise.resolve({ count: 0 }),
    ]);
    if (updatedSources.count !== sourceIds.length || updatedDevices.count !== deviceIds.length) return null;
    return { sources, devices };
  });

  if (!result) {
    return NextResponse.json({ error: "Een of meer GPS-apparaten zijn niet beschikbaar" }, { status: 404 });
  }
  await Promise.all([
    ...result.sources.map((source) =>
      logAudit(auth!.user.id, "tracker.delete", "tracker", source.id, { name: source.name, bulk: true })
    ),
    ...result.devices.map((device) =>
      logAudit(auth!.user.id, "tracker.delete", "gps_device", device.id, {
        label: device.label,
        imei: device.imei,
        bulk: true,
      })
    ),
  ]);
  return NextResponse.json({
    ok: true,
    deletedCount: result.sources.length + result.devices.length,
  });
}
