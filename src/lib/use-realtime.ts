"use client";

// Gedeelde SSE-verbinding (/api/stream) voor live voertuigposities.
//
// Eén EventSource wordt gedeeld door alle abonnees (dashboard, kaart, lijsten)
// via refcounting; de bestaande polling blijft draaien als fallback met een
// tragere interval zodra er een live verbinding staat. Bij verlies van de
// verbinding wordt na backoff opnieuw verbonden (EventSource herverbindt zelf
// bij netwerkfouten, maar niet na 401/gesloten verbindingen).
//
// LET OP: alleen `import type` van ./realtime — de server-module bevat
// node:events en mag niet in de browser-bundle terechtkomen.
import { useEffect, useRef, useState } from "react";
import type { VehiclePositionUpdate } from "./realtime";

type PositionListener = (update: VehiclePositionUpdate) => void;
type StatusListener = (connected: boolean) => void;

let source: EventSource | null = null;
let refCount = 0;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectDelayMs = 1_000;
const positionListeners = new Set<PositionListener>();
const statusListeners = new Set<StatusListener>();

function notifyStatus(connected: boolean) {
  for (const l of statusListeners) l(connected);
}

function open() {
  if (source) return;
  const es = new EventSource("/api/stream", { withCredentials: true });
  source = es;

  es.onopen = () => {
    reconnectDelayMs = 1_000;
    notifyStatus(true);
  };
  es.onmessage = (ev) => {
    let payload: unknown;
    try {
      payload = JSON.parse(ev.data);
    } catch {
      return;
    }
    const p = payload as { type?: string };
    if (p.type === "vehicle-position") {
      const update = payload as VehiclePositionUpdate;
      for (const l of positionListeners) l(update);
    }
    // "connected"/"heartbeat" houden de verbinding levend; verder niets nodig.
  };
  es.onerror = () => {
    // Klaar of gebroken: sluiten en met backoff opnieuw proberen.
    es.close();
    if (source === es) source = null;
    notifyStatus(false);
    if (refCount > 0 && !reconnectTimer) {
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        open();
      }, reconnectDelayMs);
      reconnectDelayMs = Math.min(reconnectDelayMs * 2, 30_000);
    }
  };
}

function subscribeShared(listener: PositionListener): () => void {
  positionListeners.add(listener);
  refCount++;
  open();
  return () => {
    positionListeners.delete(listener);
    refCount--;
    if (refCount <= 0 && source) {
      source.close();
      source = null;
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    }
  };
}

/** Abonneer op live positie-updates. `onUpdate` mag een wisselende closure zijn. */
export function useRealtimePositions(onUpdate: PositionListener): void {
  const ref = useRef(onUpdate);
  useEffect(() => {
    ref.current = onUpdate;
  }, [onUpdate]);
  useEffect(() => subscribeShared((u) => ref.current(u)), []);
}

/** Live-verbindingsstatus (voor indicator + tragere fallback-polling). */
export function useRealtimeConnected(): boolean {
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    statusListeners.add(setConnected);
    if (source && source.readyState === EventSource.OPEN) setConnected(true);
    return () => {
      statusListeners.delete(setConnected);
    };
  }, []);
  return connected;
}
