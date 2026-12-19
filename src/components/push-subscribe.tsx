"use client";

// Web Push-opt-in (feature 4.7): registreert de service worker en schakelt
// push in/uit per apparaat. De endpoint staat in localStorage zodat logout
// de juiste subscription kan verwijderen (zie layout.logout).
import { useCallback, useEffect, useState } from "react";
import { apiRequest, jsonRequest } from "@/lib/http";

const ENDPOINT_KEY = "gps-push-endpoint";

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(base64);
  const output = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) output[i] = raw.charCodeAt(i);
  return output;
}

/** Verwijder de eigen push-subscription (gebruikt door logout). */
export async function unsubscribePush(): Promise<void> {
  try {
    const endpoint = localStorage.getItem(ENDPOINT_KEY);
    if (!endpoint) return;
    await apiRequest("/api/push/subscribe", jsonRequest("DELETE", { endpoint }));
    localStorage.removeItem(ENDPOINT_KEY);
    const reg = await navigator.serviceWorker?.getRegistration();
    const sub = await reg?.pushManager?.getSubscription();
    await sub?.unsubscribe();
  } catch {
    // Niet-fataal: logout moet altijd slagen.
  }
}

export default function PushSubscribe() {
  const [state, setState] = useState<"unsupported" | "off" | "on" | "busy">("off");

  const refresh = useCallback(async () => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) {
      setState("unsupported");
      return;
    }
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        localStorage.setItem(ENDPOINT_KEY, sub.toJSON().endpoint ?? "");
        setState("on");
      } else {
        setState("off");
      }
    } catch {
      setState("off");
    }
  }, []);

  useEffect(() => {
    void (async () => {
      if (!("serviceWorker" in navigator)) return;
      try {
        await navigator.serviceWorker.register("/sw.js");
      } catch {
        // SW registratie mislukt → push blijft uit.
      }
      await refresh();
    })();
  }, [refresh]);

  async function enable() {
    setState("busy");
    try {
      const keyRes = await apiRequest<{ publicKey: string }>("/api/push/subscribe");
      if (!keyRes.ok) {
        setState("off");
        return;
      }
      const permission = await Notification.requestPermission();
      if (permission !== "granted") {
        setState("off");
        return;
      }
      const reg = await navigator.serviceWorker.register("/sw.js");
      const sub = await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(keyRes.data.publicKey) as unknown as BufferSource,
      });
      const json = sub.toJSON();
      const r = await apiRequest(
        "/api/push/subscribe",
        jsonRequest("POST", {
          endpoint: json.endpoint,
          keys: { p256dh: json.keys?.p256dh ?? "", auth: json.keys?.auth ?? "" },
        })
      );
      if (!r.ok) {
        await sub.unsubscribe();
        setState("off");
        return;
      }
      localStorage.setItem(ENDPOINT_KEY, json.endpoint ?? "");
      setState("on");
    } catch {
      setState("off");
    }
  }

  if (state === "unsupported") return null;

  return (
    <button
      type="button"
      onClick={() => void (state === "on" ? unsubscribePush().then(refresh) : enable())}
      disabled={state === "busy"}
      title={
        state === "on"
          ? "Push-meldingen uitzetten op dit apparaat"
          : "Push-meldingen inschakelen (ook als de tab dicht is)"
      }
      aria-label={state === "on" ? "Push uit" : "Push aan"}
      className={`rounded-full p-1.5 text-sm leading-none transition-colors ${
        state === "on"
          ? "bg-emerald-100 text-emerald-700 hover:bg-emerald-200"
          : "text-slate-500 hover:bg-slate-100"
      }`}
    >
      {state === "busy" ? "…" : state === "on" ? "🔔" : "🔕"}
    </button>
  );
}
