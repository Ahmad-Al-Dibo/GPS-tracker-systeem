// Geofence-overgangsdetectie + notificaties met eigen meldingstekst.
//
// Detectie is STATELESS: de overgang wordt afgeleid uit twee opeenvolgende
// posities (vorige vs. nieuwe). Zo is er geen aparte toestandstab nodig en
// werkt het betrouwbaar bij herverzending (dedupe vangt dezelfde punten al).
//   buiten → binnen = betreden   (notifyOnEnter)
//   binnen → buiten = verlaten   (notifyOnExit)
// Notificaties gaan naar alle admins + de eigenaar van het voertuig.
// Wordt fire-and-forget aangeroepen vanuit de ingest-paden.
import { prisma } from "@/lib/db";

export type GeoPoint = { latitude: number; longitude: number };

/** Ray-casting point-in-polygon op [[lat,lon],...]-polygons. */
export function pointInPolygon(point: GeoPoint, polygon: GeoPoint[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const yi = polygon[i].latitude;
    const xi = polygon[i].longitude;
    const yj = polygon[j].latitude;
    const xj = polygon[j].longitude;
    const intersect =
      yi > point.latitude !== yj > point.latitude &&
      point.longitude < ((xj - xi) * (point.latitude - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function parsePolygon(coordinates: string): GeoPoint[] | null {
  try {
    const arr = JSON.parse(coordinates) as number[][];
    if (!Array.isArray(arr) || arr.length < 3) return null;
    return arr.map(([latitude, longitude]) => ({ latitude, longitude }));
  } catch {
    return null;
  }
}

/**
 * Controleert alle actieve geofences op overgangen tussen twee opeenvolgende
 * posities en maakt notificaties aan (eigen meldingstekst indien ingesteld).
 * Zonder vorige positie (eerste punt ooit) wordt er NIET gemeld — dat zou
 * bij elke nieuwe auto direct "betreden"-meldingen genereren.
 */
export async function checkGeofenceTransitions(input: {
  vehicleName: string;
  ownerUserId: string | null;
  prev: GeoPoint | null;
  next: GeoPoint;
}): Promise<void> {
  const { vehicleName, ownerUserId, prev, next } = input;
  if (!prev || (prev.latitude === next.latitude && prev.longitude === next.longitude)) return;

  const geofences = await prisma.geofence.findMany({
    where: {
      isActive: true,
      OR: [{ notifyOnEnter: true }, { notifyOnExit: true }],
    },
    select: {
      id: true,
      name: true,
      coordinates: true,
      notificationMessage: true,
      notifyOnEnter: true,
      notifyOnExit: true,
    },
  });
  if (geofences.length === 0) return;

  // Ontvangers: alle admins + eigenaar (uniek).
  const admins = await prisma.user.findMany({
    where: { role: "admin" },
    select: { id: true },
  });
  const recipients = new Set(admins.map((a) => a.id));
  if (ownerUserId) recipients.add(ownerUserId);
  if (recipients.size === 0) return;

  for (const g of geofences) {
    const polygon = parsePolygon(g.coordinates);
    if (!polygon) continue;
    const wasInside = pointInPolygon(prev, polygon);
    const isInside = pointInPolygon(next, polygon);
    const entered = !wasInside && isInside;
    const exited = wasInside && !isInside;
    if ((entered && g.notifyOnEnter) || (exited && g.notifyOnExit)) {
      const action = entered ? "betreden" : "verlaten";
      const body =
        g.notificationMessage?.trim() ||
        `Voertuig ${vehicleName} heeft geofence "${g.name}" ${action}.`;
      await prisma.notification.createMany({
        data: [...recipients].map((userId) => ({
          userId,
          title: `Geofence: ${g.name}`,
          body,
          severity: "warning",
        })),
      });
    }
  }
}
