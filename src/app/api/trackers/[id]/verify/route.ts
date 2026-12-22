// Tracker verifiëren (admin-pairing): unverified → verified.
// Markeert ook de hardware-sidecar als geautoriseerd.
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

  // Apparaat-rij (ontdekte IMEI): "verifiëren" = activeren/heractiveren.
  // De status wordt pas `verified` zodra het apparaat aan een voertuig is
  // gekoppeld (zie PATCH /api/trackers/[id]).
  if (device) {
    if (device.status === "active") {
      return NextResponse.json({ ok: true, already: true, status: "active" });
    }
    await prisma.gpsDevice.update({
      where: { id: device.id },
      data: { status: "active", authorizedAt: device.authorizedAt ?? new Date(), revokedAt: null },
    });
    await logAudit(admin.auth.user.id, "tracker.verified", "gps_device", device.id, {
      imei: device.imei,
    });
    return NextResponse.json({ ok: true, status: "active" });
  }

  const src = source!;
  if (src.verificationStatus === "verified") {
    return NextResponse.json({ ok: true, already: true, status: "verified" });
  }

  await prisma.ingestSource.update({
    where: { id: src.id },
    data: { verificationStatus: "verified" },
  });
  // Hardware-sidecar meenemen (bestaande pending-apparaten → active).
  // Ook eerder ingetrokken apparaten heractiveren + revokedAt wissen:
  // verify is de expliciete admin-"un-revoke" op tracker-niveau en moet
  // symmetrisch zijn aan revoke (dat alle apparaten intrekt). Zonder dit
  // blijft de hardware na verify→revoke→verify permanent 403-geven
  // (zie docs/audits/CODE-REVIEW-2026-11-19.md #5).
  await prisma.gpsDevice.updateMany({
    where: { vehicleId: src.id, deletedAt: null },
    data: { status: "active", authorizedAt: new Date(), revokedAt: null },
  });

  await logAudit(admin.auth.user.id, "tracker.verified", "tracker", src.id, {
    externalId: src.externalId,
    sourceType: src.sourceType,
  });
  return NextResponse.json({ ok: true, status: "verified" });
}
