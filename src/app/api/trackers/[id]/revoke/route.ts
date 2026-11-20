// Tracker intrekken (admin): verificationStatus=revoked → data wordt geweigerd
// (hardware: device.status=revoked; mobiel: trackerKey-pad checkt revoked).
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAdmin, requireTrackerAccess } from "@/lib/api-helpers";
import { logAudit } from "@/lib/audit";

type Params = { params: Promise<{ id: string }> };

export async function POST(_req: NextRequest, { params }: Params) {
  const admin = await requireAdmin();
  if (admin.res) return admin.res;
  const { id } = await params;
  const { source, device, res } = await requireTrackerAccess(id);
  if (res) return res;

  // Apparaat-rij: intrekken → geen GPS-data meer accepteren (de ingest weigert
  // status=revoked met 403, de TCP-service sluit dan de verbinding).
  if (device) {
    if (device.status === "revoked") {
      return NextResponse.json({ ok: true, already: true, status: "revoked" });
    }
    await prisma.gpsDevice.update({
      where: { id: device.id },
      data: { status: "revoked", revokedAt: new Date() },
    });
    await logAudit(admin.auth.user.id, "tracker.revoked", "gps_device", device.id, {
      imei: device.imei,
    });
    return NextResponse.json({ ok: true, status: "revoked" });
  }

  const src = source!;
  if (src.verificationStatus === "revoked") {
    return NextResponse.json({ ok: true, already: true, status: "revoked" });
  }

  await prisma.ingestSource.update({
    where: { id: src.id },
    data: { verificationStatus: "revoked" },
  });
  await prisma.gpsDevice.updateMany({
    where: { vehicleId: src.id, deletedAt: null },
    data: { status: "revoked", revokedAt: new Date() },
  });

  await logAudit(admin.auth.user.id, "tracker.revoked", "tracker", src.id, {
    externalId: src.externalId,
    sourceType: src.sourceType,
  });
  return NextResponse.json({ ok: true, status: "revoked" });
}
