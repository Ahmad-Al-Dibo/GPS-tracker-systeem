// Ritdetectie-job (feature 4.3): segmenteert de GPS-stroom per voertuig in
// ritten. Betrouwbaarder dan ingest-hook (planning-optie): een job mist geen
// punten bij herstarten en sluit open ritten ook als de tracker stopt.
//
// Staatsmachine per voertuig (chronologisch, idempotent via lastTripAt):
//  - beweging (≥ MIN_MOVEMENT_M binnen MAX_GAP_M/MAX_TIME_GAP_S) → rit open/
//    doorgaan;  - grote sprong → huidige rit sluiten, nieuwe starten bij beweging;
//  - stilstand → rit blijft open; na MAX_TIME_GAP_S zonder beweging sluiten.
import { prisma } from "@/lib/db";
import {
  haversineDistance,
  calculateDistanceDelta,
  MIN_MOVEMENT_M,
  MAX_GAP_M,
  MAX_TIME_GAP_S,
} from "@/lib/distance";

export type TripCheckResult = {
  vehiclesProcessed: number;
  pointsProcessed: number;
  tripsOpened: number;
  tripsClosed: number;
};

type Point = {
  latitude: number;
  longitude: number;
  speedMps: number | null;
  sampledAt: Date;
};

/** Sluit alle open ritten waarvan de stilstand-timer (MAX_TIME_GAP_S) voorbij is. */
async function closeIdleTrips(now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - MAX_TIME_GAP_S * 1000);
  const idle = await prisma.trip.findMany({
    where: { endedAt: null, lastMovingAt: { lte: cutoff } },
    select: { id: true, startedAt: true, lastMovingAt: true },
    take: 200,
  });
  for (const t of idle) {
    const endedAt = t.lastMovingAt ?? t.startedAt;
    await prisma.trip.update({
      where: { id: t.id },
      data: {
        endedAt,
        durationS: Math.max(0, Math.round((endedAt.getTime() - t.startedAt.getTime()) / 1000)),
      },
    });
  }
  return idle.length;
}

export async function runTripCheck(now: Date = new Date()): Promise<TripCheckResult> {
  const result: TripCheckResult = {
    vehiclesProcessed: 0,
    pointsProcessed: 0,
    tripsOpened: 0,
    tripsClosed: 0,
  };

  // 1) Open ritten die te lang stilstaan → sluiten.
  result.tripsClosed += await closeIdleTrips(now);

  // 2) Voertuigen met onverwerkte punten (ná lastTripAt).
  const vehicles = await prisma.ingestSource.findMany({
    where: { deletedAt: null },
    select: { id: true, lastTripAt: true },
    take: 1000,
  });

  for (const vehicle of vehicles) {
    result.vehiclesProcessed++;
    const since = vehicle.lastTripAt;

    // Nieuwe punten (chronologisch); max500 per run om de tick kort te houden.
    const points = await prisma.ingestPoint.findMany({
      where: {
        sourceId: vehicle.id,
        ...(since ? { sampledAt: { gt: since } } : {}),
      },
      orderBy: { sampledAt: "asc" },
      take: 500,
      select: { latitude: true, longitude: true, speedMps: true, sampledAt: true },
    });
    if (points.length === 0) continue;

    // Vorige verwerkte punt (anker voor de eerste afstand).
    let prev: Point | null = since
      ? await prisma.ingestPoint.findFirst({
          where: { sourceId: vehicle.id, sampledAt: { lte: since } },
          orderBy: { sampledAt: "desc" },
          select: { latitude: true, longitude: true, speedMps: true, sampledAt: true },
        })
      : null;

    // Open rit van dit voertuig (of null).
    let openTrip = await prisma.trip.findFirst({
      where: { vehicleId: vehicle.id, endedAt: null },
      orderBy: { startedAt: "desc" },
    });

    for (const p of points) {
      // Out-of-order/dubbel punt: overslaan.
      if (prev && p.sampledAt.getTime() <= prev.sampledAt.getTime()) continue;
      result.pointsProcessed++;

      const speedKmh = p.speedMps != null ? Math.round(p.speedMps * 3.6 * 10) / 10 : null;
      const delta = prev
        ? calculateDistanceDelta(prev.latitude, prev.longitude, prev.sampledAt, p.latitude, p.longitude, p.sampledAt)
        : { distanceM: 0, isMoving: false };
      // Kale afstand voor het OPENEN van een nieuwe rit: een rit mag na een
      // lange pauze beginnen (tijdsgrens geldt alleen voor "doorgaan").
      const rawGapM = prev
        ? haversineDistance(prev.latitude, prev.longitude, p.latitude, p.longitude)
        : 0;

      if (openTrip) {
        // Te grote sprong in tijd/afstand → huidige rit sluiten op het vorige punt.
        const gapS = prev ? (p.sampledAt.getTime() - prev.sampledAt.getTime()) / 1000 : Infinity;
        const gapM = prev
          ? haversineDistance(prev.latitude, prev.longitude, p.latitude, p.longitude)
          : Infinity;
        if (gapS > MAX_TIME_GAP_S || gapM > MAX_GAP_M) {
          const endedAt = prev ? prev.sampledAt : p.sampledAt;
          await prisma.trip.update({
            where: { id: openTrip.id },
            data: {
              endedAt,
              endLat: prev ? prev.latitude : p.latitude,
              endLon: prev ? prev.longitude : p.longitude,
              durationS: Math.max(
                0,
                Math.round((endedAt.getTime() - openTrip.startedAt.getTime()) / 1000)
              ),
            },
          });
          result.tripsClosed++;
          openTrip = null;
        } else if (delta.distanceM >= MIN_MOVEMENT_M) {
          // Beweging binnen de rit → afstand/snelheid bijwerken. Belangrijk:
          // openTrip LOCAL updaten — anders wordt elke stap opnieuw vanaf de
          // beginstand berekend en telt de afstand niet op.
          const newDistance = openTrip.distanceM + delta.distanceM;
          const newMax =
            speedKmh != null && speedKmh > (openTrip.maxSpeedKmh ?? 0)
              ? speedKmh
              : openTrip.maxSpeedKmh;
          await prisma.trip.update({
            where: { id: openTrip.id },
            data: {
              distanceM: newDistance,
              lastMovingAt: p.sampledAt,
              endLat: p.latitude,
              endLon: p.longitude,
              ...(newMax != null ? { maxSpeedKmh: newMax } : {}),
            },
          });
          openTrip = { ...openTrip, distanceM: newDistance, maxSpeedKmh: newMax };
        }
      }

      // Geen open rit + duidelijke beweging → nieuwe rit openen.
      // De rit begint bij het vóór-gepunt (waar de stilstand eindigde).
      // Tijdsgrens telt hier niet: na een pauze mag een nieuwe rit starten,
      // zolang de sprong in afstand maar binnen MAX_GAP_M blijft.
      if (!openTrip && prev && rawGapM >= MIN_MOVEMENT_M && rawGapM <= MAX_GAP_M) {
        const maxSpeedKmh =
          speedKmh != null
            ? speedKmh
            : Math.round(
                ((delta.distanceM > 0
                  ? delta.distanceM / Math.max(1, (p.sampledAt.getTime() - prev.sampledAt.getTime()) / 1000)
                  : rawGapM / Math.max(1, (p.sampledAt.getTime() - prev.sampledAt.getTime()) / 1000)) * 3.6) * 10
              ) / 10;
        openTrip = await prisma.trip.create({
          data: {
            vehicleId: vehicle.id,
            startedAt: prev.sampledAt,
            distanceM: rawGapM,
            maxSpeedKmh,
            startLat: prev.latitude,
            startLon: prev.longitude,
            endLat: p.latitude,
            endLon: p.longitude,
            lastMovingAt: p.sampledAt,
          },
        });
        result.tripsOpened++;
      }

      prev = p;
    }

    // Voortgang vastleggen (anker voor de volgende run — idempotent).
    const last = points[points.length - 1];
    await prisma.ingestSource.update({
      where: { id: vehicle.id },
      data: { lastTripAt: last.sampledAt },
    });
  }

  // 3) Na de batch: ritten die inmiddels stilgestaan hebben ook sluiten.
  result.tripsClosed += await closeIdleTrips(now);

  return result;
}
