// Gedeelde tracker-DTO-bouwstenen (audit D13): de label-afleiding en de
// hardware-objecten stonden gekopieerd in de lijst-route (trackers) én de
// detail-route (trackers/[id]) — met stille verschillen tot gevolg.
import type { GpsDevice } from "@prisma/client";

/**
 * Apparaatlabel: eigen label, anders "Apparaat <imei-staart>", anders
 * "Onbekend apparaat". Stond gekopieerd in trackers/route en trackers/[id].
 */
export function trackerLabel(label: string | null, imei: string | null): string {
  const trimmed = label?.trim();
  if (trimmed) return trimmed;
  return imei ? `Apparaat ${imei.slice(-6)}` : "Onbekend apparaat";
}

/** Compact hardware-object (9 velden) voor lijst-responses.
 * Structureel getypt zodat ook de losse device-shape van deviceToTracker past. */
export function hardwareInfo(device: {
  id: string;
  imei: string | null;
  status: string;
  brand: string | null;
  model: string | null;
  protocol: string | null;
  label: string | null;
  lastRecordCount: number;
  lastFixAt: Date | null;
}) {
  return {
    id: device.id,
    imei: device.imei,
    status: device.status,
    brand: device.brand,
    model: device.model,
    protocol: device.protocol,
    label: device.label,
    lastRecordCount: device.lastRecordCount,
    lastFixAt: device.lastFixAt?.toISOString() ?? null,
  };
}

/** Rijk hardware-object (18 velden) voor detail-responses. */
export function hardwareDetail(device: GpsDevice) {
  return {
    id: device.id,
    imei: device.imei,
    deviceType: device.deviceType,
    status: device.status,
    brand: device.brand,
    model: device.model,
    protocol: device.protocol,
    simCardNumber: device.simCardNumber,
    firmware: device.firmware,
    label: device.label,
    lastSeenAt: device.lastSeenAt?.toISOString() ?? null,
    lastRecordCount: device.lastRecordCount,
    lastFixAt: device.lastFixAt?.toISOString() ?? null,
    lastLat: device.lastLat,
    lastLon: device.lastLon,
    lastSpeedMps: device.lastSpeedMps,
    assignedAt: device.assignedAt?.toISOString() ?? null,
    createdAt: device.createdAt.toISOString(),
  };
}
