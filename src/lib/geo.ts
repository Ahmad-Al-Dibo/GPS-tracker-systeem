// Gedeelde geometrie-helpers (audit D3): pointInPolygon bestond in twee
// kopieën — een tuple-vorm in src/lib/rules/engine.ts en een object-vorm in
// src/lib/geofence-notify.ts. Hier is één implementatie; de tuple-vorm wordt
// via tuplesToPoints gemapt.

export type GeoPoint = { latitude: number; longitude: number };

/** Ray-casting point-in-polygon op [{latitude,longitude},...]-polygons. */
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

/** Map [[lat,lon],...]-tuples (zoals geofence.coordinates) naar GeoPoint[]. */
export function tuplesToPoints(polygon: [number, number][]): GeoPoint[] {
  return polygon.map(([latitude, longitude]) => ({ latitude, longitude }));
}
