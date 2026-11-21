// In-process real-time eventbus voor GPS-updates (server-side only).
//
// Architectuur (zie docs/audits/PHASE-0-TECHNISCHE-BEOORDELING.md, A1/A2):
// de ingest-routes publiceren hier na een succesvolle positieverwerking; de
// SSE-route (/api/stream) abonneert browser-sessies op dezelfde bus. Omdat de
// AVL-ingest via HTTP in ditzelfde Next.js-proces binnenkomt (gps-tcp doet een
// POST), volstaat een in-process emitter — geen Redis/Postgres-pubsub nodig
// tot er meerdere instances draaien.
//
// LET OP: client-code mag alleen `import type` gebruiken van dit bestand
// (node:events hoort niet in de browser-bundle).
import { EventEmitter } from "node:events";

export type VehiclePositionUpdate = {
  type: "vehicle-position";
  vehicleId: string;
  latitude: number;
  longitude: number;
  speedKmh: number | null;
  /** GPS-richting in graden (0–360); null = niet bekend */
  heading: number | null;
  moving: boolean;
  /** Afgeleide signaalstatus (zelfde logica als /api/vehicles). */
  status: string;
  statusLabel: string;
  sampledAt: string;
  receivedAt: string;
  /** Eigenaar van het voertuig; t.b.v. tenancy-filtering in de SSE-route. */
  ownerUserId: string | null;
};

const bus = new EventEmitter();
// Onbegrensd aantal gelijktijdige SSE-sessies (één listener per sessie).
bus.setMaxListeners(0);

export function publishVehiclePosition(update: VehiclePositionUpdate): void {
  bus.emit("vehicle-position", update);
}

export function subscribeVehiclePositions(
  listener: (update: VehiclePositionUpdate) => void
): () => void {
  bus.on("vehicle-position", listener);
  return () => {
    bus.off("vehicle-position", listener);
  };
}
