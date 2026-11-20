"use client";

// Dashboard — kaart-first overzicht: grote kaart met de voertuigen ernaast.
// Onder lg staat de kaart boven en scrollt de voertuigenlijst eronder.
import { useCallback, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import dynamic from "next/dynamic";
import MapFilterControl from "@/components/map-filters";
import { useMapFilters, applyLocationFilters } from "@/lib/map-filters";
import { toMapVehicles, type VehicleSourceRow } from "@/lib/map-data";
import { useVehicleList, useMapLayers, useOverview } from "@/lib/use-map-data";
import { ErrorBanner } from "@/components/ui";
import { formatDateTime, formatTime } from "@/lib/format";
import {
  SIGNAL_STATUS_TONE,
  signalStatusLabel,
  type SignalStatus,
} from "@/lib/tracking-state";

const TrackingMap = dynamic(() => import("@/components/tracking-map"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center rounded-xl bg-slate-100 text-slate-400">
      Kaart laden…
    </div>
  ),
});

/** /api/vehicles-rij met de dashboard-velden uit de centrale helper. */
type DashboardVehicle = VehicleSourceRow & {
  statusLabel?: string | null;
  lastUpdateAt?: string | null;
};

/** Kleurtoon → vaste klassen (één plek voor de statuskleuren). */
const TONE_CLASS: Record<
  "ok" | "warn" | "muted" | "info",
  { dot: string; pill: string }
> = {
  ok: { dot: "bg-emerald-500", pill: "bg-emerald-100 text-emerald-700" },
  warn: { dot: "bg-amber-500", pill: "bg-amber-100 text-amber-700" },
  muted: { dot: "bg-slate-400", pill: "bg-slate-100 text-slate-600" },
  info: { dot: "bg-sky-500", pill: "bg-sky-100 text-sky-700" },
};

/** Ruwe API-status → SignalStatus (veilig bij ontbrekende/oude waarden). */
function toSignalStatus(status: string): SignalStatus {
  return status === "recent" || status === "stale" || status === "no_fix"
    ? status
    : "offline";
}

/** Snelheid tonen alleen wanneer het voertuig beweegt; anders een streepje. */
function speedText(v: DashboardVehicle): string {
  return v.moving && v.speedKmh != null ? `${v.speedKmh} km/u` : "—";
}

/** Laatste update (voorkeur voor het door de API berekende lastUpdateAt). */
function lastUpdate(v: DashboardVehicle): string | null {
  return v.lastUpdateAt ?? v.receivedAt ?? v.sampledAt ?? null;
}

/** Gekleurde statuspil met stipje op basis van de centrale tonen-map. */
function StatusPill({ status, label }: { status: SignalStatus; label: string }) {
  const tone = TONE_CLASS[SIGNAL_STATUS_TONE[status]];
  return (
    <span
      className={`flex flex-none items-center gap-1.5 rounded-full px-2 py-0.5 text-[11px] font-medium ${tone.pill}`}
    >
      <span className={`h-1.5 w-1.5 rounded-full ${tone.dot}`} aria-hidden="true" />
      {label}
    </span>
  );
}

export default function OverviewPage() {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Voertuigen (10s) + kaartlagen (10s) via gedeelde hooks; het dashboard
  // toont geen eigen statistieken meer — de kaart is de kern.
  const { vehicles, loading, error: vehiclesError } = useVehicleList(10_000);
  const { zones, locations: layerLocations, error: layersError } = useMapLayers(10_000);
  const { overview } = useOverview(15_000);

  const rows: DashboardVehicle[] = vehicles;
  const selected = selectedId ? (rows.find((v) => v.id === selectedId) ?? null) : null;

  // Kaartfilters: dashboard toont voertuigen + geofences + actieve locaties
  const { state: filterState, visible, toggle } = useMapFilters(
    {},
    {
      vehicles: true,
      zones: true,
      locationsPermanent: true,
      locationsTemporary: true,
      locationsExpired: false,
    }
  );

  const visibleLocations = useMemo(
    () => applyLocationFilters(layerLocations, visible),
    [layerLocations, visible]
  );

  const mapVehicles = useMemo(() => {
    const byId = new Map(rows.map((r) => [r.id, r]));
    return toMapVehicles(rows).map((m) => {
      // Popup/label: naam + kenteken, en laatste update uit de API
      const row = byId.get(m.id);
      const plate = row?.licensePlate;
      const updated = row ? lastUpdate(row) : null;
      return {
        ...m,
        name: plate ? `${m.name} · ${plate}` : m.name,
        observedAt: updated ?? m.observedAt,
      };
    });
  }, [rows]);

  /** Rechtermuisknop → navigeer naar Locaties-module met selectie. */
  const onSaveAsLocation = useCallback(
    (sel: { pos: [number, number]; label: string }) => {
      const params = new URLSearchParams({
        selLat: String(sel.pos[0]),
        selLon: String(sel.pos[1]),
        selLabel: sel.label,
      });
      router.push(`/app/locations?${params}`);
    },
    [router]
  );

  const error = vehiclesError ?? layersError;

  return (
    <div className="flex h-full flex-col p-4 lg:h-[calc(100dvh-64px)] lg:p-6">
      {/* Kop */}
      <div className="mb-3 flex items-baseline justify-between gap-3 lg:mb-4">
        <h1 className="text-xl font-bold lg:text-2xl">Dashboard</h1>
        <p className="text-xs text-slate-500">
          {loading ? "…" : `${rows.length} voertuigen`}
        </p>
      </div>

      {error && (
        <ErrorBanner>
          {error} — getoonde gegevens zijn mogelijk verouderd.
        </ErrorBanner>
      )}

      {/* Operationele KPI's + recente meldingen (Phase 4) */}
      {overview && (
        <div className="mb-3 space-y-2 lg:mb-4">
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-7">
            {[
              { label: "Totaal", value: overview.totalVehicles, tone: "text-slate-800" },
              { label: "Online", value: overview.online, tone: "text-emerald-600" },
              { label: "Offline", value: overview.offline, tone: "text-slate-400" },
              { label: "Rijdt", value: overview.moving, tone: "text-blue-600" },
              { label: "Stilstand", value: overview.stationary, tone: "text-slate-600" },
              { label: "Open alerts", value: overview.openEvents, tone: "text-amber-600" },
              { label: "Open taken", value: overview.openTasks, tone: "text-violet-600" },
            ].map((k) => (
              <div key={k.label} className="rounded-lg border border-slate-200 bg-white px-3 py-2 shadow-sm">
                <div className="text-[10px] uppercase tracking-wide text-slate-400">{k.label}</div>
                <div className={`text-lg font-semibold leading-tight ${k.tone}`}>{k.value}</div>
              </div>
            ))}
          </div>

          {overview.recentEvents.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs shadow-sm">
              <span className="font-semibold text-slate-500">Recente meldingen:</span>
              {overview.recentEvents.slice(0, 3).map((e) => (
                <a
                  key={e.id}
                  href="/app/alerts"
                  className="flex items-center gap-1.5 text-slate-600 hover:text-slate-900"
                  title={`${e.ruleName} — ${e.vehicleName}`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      e.severity === "critical" ? "bg-red-500" : e.severity === "warning" ? "bg-amber-500" : "bg-slate-400"
                    }`}
                  />
                  <span className="max-w-[160px] truncate">{e.vehicleName}</span>
                  <span className="text-slate-400">· {e.ruleName}</span>
                </a>
              ))}
              <a href="/app/alerts" className="ml-auto text-blue-600 hover:underline">
                Alle alerts
              </a>
            </div>
          )}
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col gap-4 lg:flex-row lg:gap-6">
        {/* Kaart — vult op lg+, vaste hoogte onder lg */}
        <section className="relative h-[38vh] min-h-[220px] max-h-[360px] shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm lg:h-auto lg:min-h-0 lg:max-h-none lg:flex-1 lg:shrink">
          <TrackingMap
            vehicles={visible.vehicles ? mapVehicles : []}
            zones={visible.zones ? zones : []}
            locations={visibleLocations}
            selectedId={selectedId}
            onSelect={setSelectedId}
            onMapClick={() => setSelectedId(null)}
            showNames={true}
            showSpeed={true}
            onSaveAsLocation={onSaveAsLocation}
            showLegend
          />
          <MapFilterControl
            state={filterState}
            available={{
              vehicles: true,
              zones: true,
              locationsPermanent: true,
              locationsTemporary: true,
              locationsExpired: false,
            }}
            onToggle={toggle}
          />
        </section>

        {/* Voertuigenlijst — rechts op lg+, eronder op mobiel */}
        <aside className="flex h-[65vh] min-h-[320px] w-full flex-none flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm lg:h-full lg:min-h-0 lg:w-[320px] lg:flex-none">
          <div className="border-b border-slate-200 px-3 py-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Voertuigen
            </p>
          </div>

          {/* Compacte strip met de geselecteerde auto */}
          {selected && (
            <div className="border-b border-slate-200 bg-slate-100 px-3 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-sm font-semibold text-slate-900">
                  {selected.displayName || selected.name}
                </p>
                <StatusPill
                  status={toSignalStatus(selected.status)}
                  label={selected.statusLabel ?? signalStatusLabel(toSignalStatus(selected.status))}
                />
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                {selected.licensePlate && (
                  <span className="rounded bg-slate-200/70 px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
                    {selected.licensePlate}
                  </span>
                )}
                <span className={selected.moving ? "font-medium text-slate-700" : ""}>
                  {speedText(selected)}
                </span>
                <span title={formatDateTime(lastUpdate(selected))}>
                  {formatTime(lastUpdate(selected))}
                </span>
              </div>
            </div>
          )}

          <div className="min-h-0 flex-1 overflow-y-auto p-2 " aria-busy={loading}>
            {loading ? (
              <div className="flex flex-col gap-1.5" aria-hidden="true">
                {[0, 1, 2, 3, 4].map((i) => (
                  <div key={i} className="h-[62px] animate-pulse rounded-lg bg-slate-100" />
                ))}
              </div>
            ) : rows.length === 0 ? (
              <p className="p-6 text-center text-sm text-slate-400 ">Geen voertuigen.</p>
            ) : (
              <ul className="flex flex-col gap-1.5 scrollbar-thin scrollbar-track-slate-100 scrollbar-thumb-slate-300 scrollbar-thumb-rounded-full">
                {rows.map((v) => {
                  const status = toSignalStatus(v.status);
                  const label = v.statusLabel ?? signalStatusLabel(status);
                  const updated = lastUpdate(v);
                  return (
                    <li key={v.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedId(v.id)}
                        className={`w-full rounded-lg border p-2.5 text-left transition-colors ${
                          selectedId === v.id
                            ? "border-blue-400 bg-blue-50/60 ring-2 ring-blue-100"
                            : "border-slate-200 bg-white hover:border-blue-200 hover:bg-slate-50"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-[13px] font-medium text-slate-800">
                              {v.displayName || v.name}
                            </p>
                            {v.licensePlate && (
                              <p className="truncate font-mono text-[10px] text-slate-500">
                                {v.licensePlate}
                              </p>
                            )}
                          </div>
                          <StatusPill status={status} label={label} />
                        </div>
                        <div className="mt-1.5 flex items-center justify-between text-[11px] text-slate-500">
                          <span className={v.moving ? "font-medium text-slate-700" : ""}>
                            {speedText(v)}
                          </span>
                          <span title={formatDateTime(updated)}>{formatTime(updated)}</span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
