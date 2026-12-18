// Gedeelde side-effects ná het opslaan van een GPS-punt (audit D7).
//
// Deze drie stappen stonden drieëngekopieerd in het tracker-pad, het
// legacy-pad en het Teltonika-pad — en waren inmiddels niet meer synchroon
// (B3: regels kregen een verouderd object mee; B20: heading-normalisatie
// stond op een andere plek). Nu één implementatie:
//   1. regel-evaluatie (fire-and-forget) op de NET opgeslagen waarden;
//   2. SSE-publicatie met genormaliseerde snelheid/heading;
//   3. geofence-overgangen met de positie van VÓÓR deze update.
import type { IngestSource } from "@prisma/client";
import { processIngest } from "@/lib/rules/events";
import { publishVehiclePosition } from "@/lib/realtime";
import { computeSignalStatus, signalStatusLabel } from "@/lib/tracking-state";
import { checkGeofenceTransitions } from "@/lib/geofence-notify";
import { checkFuelDrop } from "@/lib/fuel-monitor";

export type IngestNextState = {
  latitude: number;
  longitude: number;
  /** Frame-snelheid; null als dit frame geen snelheid meebrengt (geen
   *  terugval op de vorige waarde — dan ziet de engine een eerlijke null). */
  speedMps: number | null;
  sampledAt: Date;
  receivedAt: Date;
  heading?: number | null;
};

/** Eén normalisatie voor opslag/voertuig-update/SSE (B20): [0,200] m/s. */
export function normalizeSpeedMps(v: number | null | undefined): number | null {
  if (v == null) return null;
  return Math.min(Math.max(v, 0), 200);
}

/** Heading naar [0,360) (B20): de kaarticoon-rotatie kreeg rauwe
 *  protocolwaarden tot 65535° mee. */
export function normalizeHeading(v: number | null | undefined): number | null {
  if (v == null) return null;
  return ((Math.round(v) % 360) + 360) % 360;
}

/**
 * Voert de gedeelde side-effects uit voor één verwerkte GPS-zending.
 *
 * @param prev   De rij VÓÓR deze update — prev-positie (geofence), naam,
 *               eigenaar en laatst bekende heading.
 * @param next   De net opgeslagen waarden van dit frame.
 */
export async function publishIngestSideEffects(input: {
  prev: IngestSource;
  next: IngestNextState;
}): Promise<void> {
  const { prev, next } = input;
  // Re-check ná async werk: zachte delete → geen regels/meldingen/SSE
  // (posities worden wél bijgehouden voor de GPS-geschiedenis).
  if (prev.deletedAt) return;

  const speedMps = normalizeSpeedMps(next.speedMps);
  const heading = normalizeHeading(next.heading) ?? prev.lastHeading ?? null;

  // 1. Regel-evaluatie + event-detectie (fire-and-forget; blokkeert ingest
  //    niet) op de NET opgeslagen waarden (B3).
  const refreshed: IngestSource = {
    ...prev,
    latitude: next.latitude,
    longitude: next.longitude,
    speedMps,
    sampledAt: next.sampledAt,
    receivedAt: next.receivedAt,
  };
  processIngest(refreshed).catch((err) => {
    console.error("Rule evaluation failed:", err);
  });

  // 1b. Brandstofmonitor (feature 4.4): "snelle daling"-diefstalalert
  // (fire-and-forget; slaat over als brandstof-IO niet geconfigureerd is).
  checkFuelDrop(prev).catch((err) => {
    console.error("Fuel monitor failed:", err);
  });

  // 2. Real-time: meld de nieuwe positie aan verbonden browsers (SSE).
  const trackingState = computeSignalStatus({ lastDataAt: next.receivedAt, hasFix: true });
  publishVehiclePosition({
    type: "vehicle-position",
    vehicleId: prev.id,
    latitude: next.latitude,
    longitude: next.longitude,
    speedKmh: speedMps != null ? Math.round(speedMps * 3.6 * 10) / 10 : null,
    moving: trackingState === "recent" && (speedMps ?? 0) >= 1,
    status: trackingState,
    statusLabel: signalStatusLabel(trackingState),
    sampledAt: next.sampledAt.toISOString(),
    receivedAt: next.receivedAt.toISOString(),
    heading,
    ownerUserId: prev.ownerUserId,
  });

  // 3. Geofence-overgangen → notificatie (fire-and-forget); `prev` is de
  //    pre-update-rij dus de vorige positie is correct voor de overgang.
  void checkGeofenceTransitions({
    vehicleName: prev.displayName ?? prev.name,
    ownerUserId: prev.ownerUserId,
    prev:
      prev.latitude != null && prev.longitude != null
        ? { latitude: prev.latitude, longitude: prev.longitude }
        : null,
    next: { latitude: next.latitude, longitude: next.longitude },
  }).catch(() => {});
}
