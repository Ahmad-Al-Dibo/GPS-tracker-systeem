"use client";

// Instellingen-pagina: iedereen mag bekijken; alleen admin wijzigt
import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest, jsonRequest } from "@/lib/http";

type Settings = {
  timezone: string;
  unitSpeed: string;
  telemetryIntervalS: number;
  offlineThresholdS: number;
  eventRetentionDays: number;
  pointRetentionDays: number;
  notifyInApp: boolean;
  orgName: string;
  // Meldcentrale (feature 4.6)
  webhookUrl: string | null;
  webhookSecretSet?: boolean;
  escalationMinutes: number;
  // Brandstof-IO (feature 4.4)
  fuelIoId: number | null;
  // APK-check (feature 4.14)
  apkCheckHour: number;
  apkWarnDays: number;
};

export default function SettingsPage() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [me, setMe] = useState<{ role: string } | null>(null);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Secret alleen meesturen als de beheerder iets intypt (anders zou het
  // gewist worden — de API geeft het nooit terug).
  const [secretInput, setSecretInput] = useState("");
  // Timer bijhouden zodat hij bij unmount wordt opgeruimd (anders setState
  // na verlaten pagina).
  const savedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    };
  }, []);

  const load = useCallback(async () => {
    try {
      const [meRes, sRes] = await Promise.all([
        fetch("/api/me"),
        fetch("/api/settings"),
      ]);
      if (meRes.ok) setMe(await meRes.json());
      if (sRes.ok) setSettings(await sRes.json());
      else setError("Instellingen laden mislukt");
    } catch {
      setError("Netwerkfout bij laden");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (!settings) {
    return (
      <div className="p-6">
        {error ? (
          <p className="rounded-lg bg-red-50 px-4 py-2 text-sm text-red-600">{error}</p>
        ) : (
          <p className="text-slate-400">Laden…</p>
        )}
      </div>
    );
  }
  const isAdmin = me?.role === "admin";

  async function save() {
    setError(null);
    const payload: Record<string, unknown> = { ...settings };
    if (secretInput) payload.webhookSecret = secretInput;
    const r = await apiRequest("/api/settings", jsonRequest("PATCH", payload));
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setSecretInput("");
    setSaved(true);
    if (savedTimerRef.current) clearTimeout(savedTimerRef.current);
    savedTimerRef.current = setTimeout(() => setSaved(false), 2000);
  }

  return (
    <div className="p-6">
      <h1 className="mb-1 text-2xl font-bold">Instellingen</h1>
      <p className="mb-6 text-sm text-slate-400">
        Centrale configuratie voor het platform
        {!isAdmin && " · alleen-lezen"}
      </p>

      {error && (
        <p className="mb-4 rounded-lg bg-red-50 px-4 py-2 text-sm text-red-600">{error}</p>
      )}

      <div className="max-w-2xl rounded-xl border border-slate-200 bg-white p-6">
        <div className="grid gap-5 sm:grid-cols-2">
          <label className="text-sm">
            Organisatienaam
            <input
              value={settings.orgName}
              onChange={(e) => setSettings({ ...settings, orgName: e.target.value })}
              disabled={!isAdmin}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:opacity-50"
            />
          </label>
          <label className="text-sm">
            Tijdzone
            <select
              value={settings.timezone}
              onChange={(e) => setSettings({ ...settings, timezone: e.target.value })}
              disabled={!isAdmin}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:opacity-50"
            >
              <option value="Europe/Amsterdam">Europe/Amsterdam</option>
              <option value="UTC">UTC</option>
              <option value="Europe/Brussels">Europe/Brussels</option>
              <option value="Europe/Berlin">Europe/Berlin</option>
            </select>
          </label>
          <label className="text-sm">
            Snelheidseenheid
            <select
              value={settings.unitSpeed}
              onChange={(e) => setSettings({ ...settings, unitSpeed: e.target.value })}
              disabled={!isAdmin}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:opacity-50"
            >
              <option value="kmh">km/u</option>
              <option value="mph">mph</option>
            </select>
          </label>
          <label className="text-sm">
            Telemetry-interval (sec)
            <input
              type="number"
              value={settings.telemetryIntervalS}
              onChange={(e) => setSettings({ ...settings, telemetryIntervalS: Number(e.target.value) })}
              disabled={!isAdmin}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:opacity-50"
            />
          </label>
          <label className="text-sm">
            Offline-drempel (sec)
            <input
              type="number"
              value={settings.offlineThresholdS}
              onChange={(e) => setSettings({ ...settings, offlineThresholdS: Number(e.target.value) })}
              disabled={!isAdmin}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:opacity-50"
            />
          </label>
          <label className="text-sm">
            Event-bewaartermijn (dagen)
            <input
              type="number"
              value={settings.eventRetentionDays}
              onChange={(e) => setSettings({ ...settings, eventRetentionDays: Number(e.target.value) })}
              disabled={!isAdmin}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:opacity-50"
            />
          </label>
          <label className="text-sm">
            GPS-punt-bewaartermijn (dagen)
            <input
              type="number"
              value={settings.pointRetentionDays}
              onChange={(e) => setSettings({ ...settings, pointRetentionDays: Number(e.target.value) })}
              disabled={!isAdmin}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:opacity-50"
            />
          </label>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={settings.notifyInApp}
              onChange={(e) => setSettings({ ...settings, notifyInApp: e.target.checked })}
              disabled={!isAdmin}
              className="accent-sky-500 disabled:opacity-50"
            />
            In-app notificaties
          </label>
          <label className="text-sm">
            Escalatie critical → webhook (min)
            <input
              type="number"
              min={0}
              max={1440}
              value={settings.escalationMinutes ?? 15}
              onChange={(e) =>
                setSettings({ ...settings, escalationMinutes: Number(e.target.value) })
              }
              disabled={!isAdmin}
              title="Critical events die na X minuten niet erkend worden, gaan naar de webhook. 0 = uit."
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:opacity-50"
            />
          </label>
          <label className="text-sm sm:col-span-2">
            Webhook-URL (meldcentrale)
            <input
              value={settings.webhookUrl ?? ""}
              onChange={(e) =>
                setSettings({ ...settings, webhookUrl: e.target.value || null })
              }
              disabled={!isAdmin}
              placeholder="https://meldsysteem.example.com/hook"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:opacity-50"
            />
          </label>
          <label className="text-sm sm:col-span-2">
            Webhook-secret (HMAC-handtekening)
            <input
              type="password"
              value={secretInput}
              onChange={(e) => setSecretInput(e.target.value)}
              disabled={!isAdmin}
              placeholder={
                settings.webhookSecretSet
                  ? "•••••••• (ingesteld — laat leeg om te behouden)"
                  : "Nog niet ingesteld"
              }
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:opacity-50"
            />
          </label>
          <label className="text-sm">
            Brandstof-IO-ID (FMC920)
            <input
              type="number"
              min={0}
              max={65535}
              value={settings.fuelIoId ?? ""}
              onChange={(e) =>
                setSettings({
                  ...settings,
                  fuelIoId: e.target.value === "" ? null : Number(e.target.value),
                })
              }
              disabled={!isAdmin}
              title="IO-ID van het brandstofniveau-element in de GPS-zendingen; leeg = brandstofmonitor uit"
              placeholder="bijv. 2"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:opacity-50"
            />
          </label>
          <label className="text-sm">
            APK-check uitvoeren om (uur)
            <input
              type="number"
              min={0}
              max={23}
              value={settings.apkCheckHour ?? 7}
              onChange={(e) =>
                setSettings({ ...settings, apkCheckHour: Number(e.target.value) })
              }
              disabled={!isAdmin}
              title="Uitgevoerd in de tijdzone van de organisatie; max één keer per dag"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:opacity-50"
            />
          </label>
          <label className="text-sm">
            APK-melding bij (dagen vooraf)
            <input
              type="number"
              min={1}
              max={365}
              value={settings.apkWarnDays ?? 30}
              onChange={(e) =>
                setSettings({ ...settings, apkWarnDays: Number(e.target.value) })
              }
              disabled={!isAdmin}
              title="Melding zodra de APK binnen dit aantal dagen vervalt; vervallen APK's worden altijd gemeld"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:opacity-50"
            />
          </label>
        </div>

        <p className="mt-4 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-500">
          Meldcentrale: e-mail via SMTP configureer je server-side in{" "}
          <code className="rounded bg-slate-200 px-1">.env</code> (SMTP_HOST,
          SMTP_PORT, SMTP_USER, SMTP_PASSWORD, SMTP_FROM); webhook en escalatie
          lopen via deze pagina. Verzendingen zijn te volgen onder{" "}
          <code className="rounded bg-slate-200 px-1">/api/notifications/deliveries</code>.
        </p>

        {isAdmin && (
          <div className="mt-6 flex items-center gap-3">
            <button
              onClick={save}
              className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold hover:bg-blue-700"
            >
              Opslaan
            </button>
            {saved && (
              <span className="text-sm text-emerald-400">✓ Opgeslagen</span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

