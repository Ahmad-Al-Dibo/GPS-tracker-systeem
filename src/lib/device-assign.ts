// Gedeelde apparaat↔voertuig-koppeling (audit D4/B9): één implementatie voor
// /api/trackers/[id] én /api/devices/[id], zodat de regels "één actief
// apparaat per voertuig", "geen koppeling van ingetrokken apparaten" en de
// tenancy-check overal exact gelijk zijn.
import type { GpsDevice } from "@prisma/client";
import { prisma } from "@/lib/db";
import { findOwnedVehicle } from "@/lib/api-helpers";
import type { AuthContext } from "@/lib/auth-session";

export type AssignResult =
  | { ok: true; device: GpsDevice }
  | { ok: false; status: number; error: string };

/**
 * Koppelt een GPS-apparaat aan een voertuig (of ontkoppelt het).
 * Regels: één actief apparaat per voertuig, geen koppeling aan een verwijderd
 * voertuig, geen koppeling aan een ingetrokken apparaat. Tenancy: het voertuig
 * moet van de gebruiker zijn (of admin).
 */
export async function assignDevice(
  device: GpsDevice,
  vehicleId: string | null,
  auth: AuthContext
): Promise<AssignResult> {
  if (!vehicleId) {
    const updated = await prisma.gpsDevice.update({
      where: { id: device.id },
      data: { vehicleId: null, assignedAt: null },
    });
    return { ok: true, device: updated };
  }
  if (device.status === "revoked") {
    return {
      ok: false,
      status: 409,
      error: "Dit apparaat is ingetrokken. Activeer het eerst voordat je het koppelt.",
    };
  }
  const vehicle = await findOwnedVehicle(vehicleId, auth);
  if (!vehicle) return { ok: false, status: 404, error: "Voertuig niet gevonden" };

  const other = await prisma.gpsDevice.findFirst({
    where: { vehicleId, deletedAt: null, id: { not: device.id } },
    select: { id: true, label: true, imei: true },
  });
  if (other) {
    return {
      ok: false,
      status: 409,
      error: `Dit voertuig heeft al een GPS-apparaat (${other.label ?? other.imei ?? other.id}). Ontkoppel dat eerst.`,
    };
  }

  const updated = await prisma.gpsDevice.update({
    where: { id: device.id },
    data: {
      vehicleId,
      assignedAt: new Date(),
      status: "active",
      authorizedAt: device.authorizedAt ?? new Date(),
      revokedAt: null,
    },
  });
  return { ok: true, device: updated };
}
