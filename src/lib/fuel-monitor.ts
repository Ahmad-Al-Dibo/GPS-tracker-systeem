// Brandstofmonitor (feature 4.4) — "snelle daling brandstof"-diefstalalert.
//
// Draait fire-and-forget na elke opgeslagen GPS-zending (ingest-effects):
// leest de laatste IO-metingen voor het geconfigureerde brandstof-IO-ID en
// meldt een snelle daling. Idempotentie: maximaal één melding per voertuig
// per DEDUPE_WINDOW (eigen venster-check voor in_app).
import { prisma } from "@/lib/db";
import { fuelSeries, detectFuelDrop } from "@/lib/fuel";
import { dispatchNotification } from "@/lib/notify/dispatch";

const DEDUPE_WINDOW_MS = 30 * 60_000;

export type FuelMonitorResult = {
  checked: boolean;
  detected: boolean;
};

/** Check één voertuig op een snelle brandstofdaling. */
export async function checkFuelDrop(vehicle: {
  id: string;
  name: string;
  displayName: string | null;
  ownerUserId: string | null;
}): Promise<FuelMonitorResult> {
  const settings = await prisma.settings.findUnique({
    where: { orgKey: "default" },
    select: { fuelIoId: true },
  });
  if (settings?.fuelIoId == null) return { checked: false, detected: false };

  const points = await prisma.ingestPoint.findMany({
    where: { sourceId: vehicle.id },
    orderBy: { sampledAt: "desc" },
    take: 50,
    select: { sampledAt: true, ioData: true },
  });
  const series = fuelSeries(points, settings.fuelIoId);
  const drop = detectFuelDrop(series);
  if (!drop) return { checked: true, detected: false };

  // Idempotentie: geen herhaalde melding binnen het venster.
  const dedupeKey = `fuel-drop:${vehicle.id}`;
  const recent = await prisma.notification.findFirst({
    where: {
      dedupeKey,
      createdAt: { gte: new Date(Date.now() - DEDUPE_WINDOW_MS) },
    },
    select: { id: true },
  });
  if (recent) return { checked: true, detected: false };

  const vehicleName = vehicle.displayName ?? vehicle.name;
  const recipients = await prisma.user.findMany({
    where: {
      OR: [
        { role: "admin" },
        ...(vehicle.ownerUserId ? [{ id: vehicle.ownerUserId }] : []),
      ],
      isActive: true,
    },
    select: { id: true },
  });
  if (recipients.length === 0) return { checked: true, detected: false };

  await dispatchNotification({
    title: `Mogelijke brandstofdaling: ${vehicleName}`,
    body: `Brandstofniveau daalde ${drop.dropPct}% in ${drop.minutes} min (${Math.round(drop.from.value)} → ${Math.round(drop.to.value)}). Controleer of dit tanken is of diefstal.`,
    severity: "warning",
    userIds: recipients.map((r) => r.id),
    channels: ["in_app"],
    dedupeKey,
    meta: {
      vehicleId: vehicle.id,
      kind: "fuel_drop",
      dropPct: drop.dropPct,
      minutes: drop.minutes,
    },
  });

  return { checked: true, detected: true };
}
