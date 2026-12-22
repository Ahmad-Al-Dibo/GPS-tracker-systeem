// GET /api/stream — Server-Sent Events met live voertuigposities.
//
// Abonnement op de in-process eventbus (lib/realtime.ts); gepubliceerd door de
// ingest-routes na elke succesvolle positieverwerking. Kenmerken:
//   - sessie-authenticatie (requireAuth) + tenancy-filter (admin = alles,
//     overige gebruikers alleen eigen voertuigen);
//   - heartbeat elke 25 s zodat proxies/firewalls de verbinding niet sluiten;
//   - coalescing: max. 1 positie-update per seconde per client (Plan 07.6),
//     waarbij de LAATSTE update telt;
//   - nette cleanup bij disconnect (AbortSignal) — geen gelekte listeners;
//   - X-Accel-Buffering: no zodat nginx niet buffert (SSE blijft live).
// De client houdt polling als fallback (lib/use-realtime.ts).
import type { NextRequest } from "next/server";
import { requireAuth } from "@/lib/api-helpers";
import {
  subscribeVehiclePositions,
  type VehiclePositionUpdate,
} from "@/lib/realtime";

export const dynamic = "force-dynamic";

const HEARTBEAT_MS = 25_000;
const MIN_EVENT_INTERVAL_MS = 1_000;

type SsePayload =
  | { type: "connected"; serverTime: string }
  | { type: "heartbeat" }
  | Omit<VehiclePositionUpdate, "ownerUserId">;

export async function GET(req: NextRequest) {
  const result = await requireAuth();
  if (result.res) return result.res;
  const auth = result.auth!;
  const isAdmin = auth.user.role === "admin";

  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      let lastSentAt = 0;
      let pending: SsePayload | null = null;
      let flushTimer: ReturnType<typeof setTimeout> | null = null;

      const send = (payload: SsePayload) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        } catch {
          // Stream al gesloten door de browser; cleanup volgt via abort.
        }
      };

      const cleanup = () => {
        if (closed) return;
        closed = true;
        clearInterval(heartbeat);
        if (flushTimer) clearTimeout(flushTimer);
        unsubscribe();
        try {
          controller.close();
        } catch {
          // al gesloten
        }
      };

      // Coalescing: updates binnen de interval worden samengevoegd tot de
      // nieuwste; die gaat uit zodra de interval is verstreken.
      const enqueuePosition = (payload: SsePayload) => {
        const now = Date.now();
        const wait = MIN_EVENT_INTERVAL_MS - (now - lastSentAt);
        if (wait <= 0) {
          lastSentAt = now;
          send(payload);
          return;
        }
        pending = payload;
        if (!flushTimer) {
          flushTimer = setTimeout(() => {
            flushTimer = null;
            if (pending) {
              const p = pending;
              pending = null;
              lastSentAt = Date.now();
              send(p);
            }
          }, wait);
        }
      };

      const unsubscribe = subscribeVehiclePositions((u) => {
        if (!isAdmin && u.ownerUserId !== auth.user.id) return;
        // Expliciet publiek veldpakket: ownerUserId is server-intern.
        enqueuePosition({
          type: u.type,
          vehicleId: u.vehicleId,
          latitude: u.latitude,
          longitude: u.longitude,
          speedKmh: u.speedKmh,
          heading: u.heading,
          moving: u.moving,
          status: u.status,
          statusLabel: u.statusLabel,
          sampledAt: u.sampledAt,
          receivedAt: u.receivedAt,
        });
      });

      const heartbeat = setInterval(() => send({ type: "heartbeat" }), HEARTBEAT_MS);

      send({ type: "connected", serverTime: new Date().toISOString() });

      req.signal.addEventListener("abort", cleanup);
    },
    cancel() {
      // Browser heeft de verbinding gesloten; listeners zijn al opgeruimd via
      // abort, dit dekt directe cancel zonder abort.
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
