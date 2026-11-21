"use client";

// Dashboard — kaart-first overzicht: grote kaart met de voertuigen ernaast.
// Onder lg staat de kaart boven en scrollt de voertuigenlijst eronder.
import { useCallback, useEffect, useMemo, useState } from "react";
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

/* KPI-iconen (single-path, 24×24, lijnstijl — design-spec "small icon") */
const KPI_PATHS = {
  car: "M5 11.5 6.6 6.8A2 2 0 0 1 8.5 5.5h7a2 2 0 0 1 1.9 1.3L19 11.5M3.5 11.5h17v7h-17zM6 18.6a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0M15 18.6a1.5 1.5 0 1 0 3 0 1.5 1.5 0 1 0-3 0",
  signal: "M12 20v-6M8.5 13.5a5 5 0 0 1 7 0M5 10a10 10 0 0 1 14 0",
  offline: "M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M9.5 9.5l5 5M14.5 9.5l-5 5",
  arrow: "M4 12h13M12.5 7l5 5-5 5",
  pause: "M9 5v14M15 5v14",
  warn: "M12 4 3 19h18L12 4ZM12 10v4M12 17h.01",
  check: "M4 4h16v16H4zM8 12.5l2.7 2.7L16 9.5",
};

function KpiIcon({ d, className }: { d: string; className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d={d} />
    </svg>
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

  // Onderhoudsbento: lopende taken (echte data uit /api/tasks)
  const [taskList, setTaskList] = useState<
    { id: string; title: string; status: string }[]
  >([]);
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/tasks");
        if (!res.ok) return;
        const d = await res.json();
        setTaskList(
          (d.tasks ?? [])
            .filter((t: { status: string }) => t.status !== "done" && t.status !== "cancelled")
            .slice(0, 6)
        );
      } catch {
        // netwerkfout — bento toont leeg
      }
    })();
  }, []);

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
          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            {[
              { label: "Totaal", value: overview.totalVehicles, d: KPI_PATHS.car, iconBg: "bg-blue-500/10", iconTone: "text-blue-400", badge: overview.totalVehicles > 0 ? "FLOOT" : "LEEG", badgeTone: "bg-blue-500/10 text-blue-400" },
              { label: "Online", value: overview.online, d: KPI_PATHS.signal, iconBg: "bg-emerald-500/10", iconTone: "text-emerald-500", badge: overview.totalVehicles > 0 && overview.online / overview.totalVehicles >= 0.9 ? "OPTIMAL" : "STABIEL", badgeTone: overview.totalVehicles > 0 && overview.online / overview.totalVehicles >= 0.9 ? "bg-emerald-500/10 text-emerald-500" : "bg-orange-500/10 text-orange-500" },
              { label: "Offline", value: overview.offline, d: KPI_PATHS.offline, iconBg: "bg-slate-500/10", iconTone: "text-slate-400", badge: overview.offline === 0 ? "CLEAR" : "LET OP", badgeTone: overview.offline === 0 ? "bg-emerald-500/10 text-emerald-500" : "bg-orange-500/10 text-orange-500" },
              { label: "Rijdt", value: overview.moving, d: KPI_PATHS.arrow, iconBg: "bg-blue-500/10", iconTone: "text-blue-400", badge: "ACTIEF", badgeTone: "bg-blue-500/10 text-blue-400" },
              { label: "Stilstand", value: overview.stationary, d: KPI_PATHS.pause, iconBg: "bg-slate-500/10", iconTone: "text-slate-400", badge: "IDLE", badgeTone: "bg-slate-500/10 text-slate-400" },
              { label: "Open alerts", value: overview.openEvents, d: KPI_PATHS.warn, iconBg: "bg-orange-500/10", iconTone: "text-orange-500", badge: overview.openEvents === 0 ? "GEEN" : "OPEN", badgeTone: overview.openEvents === 0 ? "bg-emerald-500/10 text-emerald-500" : "bg-red-500/10 text-red-400" },
              { label: "Open taken", value: overview.openTasks, d: KPI_PATHS.check, iconBg: "bg-violet-500/10", iconTone: "text-violet-400", badge: overview.openTasks === 0 ? "GEEN" : "OPEN", badgeTone: overview.openTasks === 0 ? "bg-emerald-500/10 text-emerald-500" : "bg-orange-500/10 text-orange-500" },
            ].map((k) => (
              <div key={k.label} className="glass-panel flex items-center gap-3 p-4">
                <span className={`flex h-10 w-10 flex-none items-center justify-center rounded-xl ${k.iconBg} ${k.iconTone}`}>
                  <KpiIcon d={k.d} className="h-5 w-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] uppercase tracking-wide text-slate-400">{k.label}</p>
                  <p className="font-mono text-2xl font-bold leading-tight text-slate-900">{k.value}</p>
                </div>
                <span
                  className={`flex-none rounded-full px-2 py-0.5 text-[9px] font-bold uppercase tracking-wide ${k.badgeTone}`}
                >
                  {k.badge}
                </span>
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
        <section className="relative h-[38vh] min-h-[220px] max-h-[360px] shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm lg:h-[540px] lg:max-h-none lg:min-h-0 lg:flex-1 lg:rounded-3xl">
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

        {/* Rechter utility-kolom (design-spec): Incident Pipeline + Unit Inspector */}
        <aside className="hidden w-[320px] flex-none flex-col gap-4 xl:flex">
          <section className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Incident Pipeline
              </h2>
              <a href="/app/alerts" className="text-[11px] text-blue-600 hover:underline">
                alle
              </a>
            </div>
            {overview && overview.recentEvents.length > 0 ? (
              <ul className="max-h-[220px] space-y-1.5 overflow-y-auto">
                {overview.recentEvents.slice(0, 6).map((e) => (
                  <li
                    key={e.id}
                    className="flex gap-2 rounded-lg border border-slate-200/70 bg-slate-50/60 p-2"
                  >
                    <span
                      className={`w-1 flex-none rounded-full ${
                        e.severity === "critical"
                          ? "bg-red-500"
                          : e.severity === "warning"
                            ? "bg-amber-500"
                            : "bg-slate-400"
                      }`}
                    />
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-slate-800">{e.ruleName}</p>
                      <p className="truncate text-[10px] text-slate-500">{e.vehicleName}</p>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-4 text-center text-xs text-slate-400">Geen incidenten.</p>
            )}
          </section>

          <section className="flex-1 rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
            <h2 className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Unit Inspector
            </h2>
            {selected ? (
              <div>
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate font-mono text-sm font-bold text-slate-900">
                    {selected.displayName || selected.name}
                  </p>
                  <StatusPill
                    status={toSignalStatus(selected.status)}
                    label={
                      selected.statusLabel ?? signalStatusLabel(toSignalStatus(selected.status))
                    }
                  />
                </div>
                <div className="mt-3 grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-lg bg-slate-50 p-2">
                    <p className="text-[9px] uppercase tracking-wide text-slate-400">Snelheid</p>
                    <p className="font-mono text-sm font-bold text-slate-900">{speedText(selected)}</p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2">
                    <p className="text-[9px] uppercase tracking-wide text-slate-400">Plaat</p>
                    <p className="truncate font-mono text-sm font-bold text-slate-900">
                      {selected.licensePlate ?? "—"}
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 p-2">
                    <p className="text-[9px] uppercase tracking-wide text-slate-400">Update</p>
                    <p className="font-mono text-sm font-bold text-slate-900">
                      {formatTime(lastUpdate(selected))}
                    </p>
                  </div>
                </div>
                <div className="mt-3 flex gap-2">
                  <a
                    href={`/app/vehicles/${selected.id}`}
                    className="flex-1 rounded-lg bg-blue-600 px-3 py-1.5 text-center text-xs font-semibold text-white hover:bg-blue-700"
                  >
                    Voertuig openen
                  </a>
                  <a
                    href="/app/alerts"
                    className="flex-1 rounded-lg border border-slate-300 px-3 py-1.5 text-center text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    Meldingen
                  </a>
                </div>
              </div>
            ) : (
              <p className="py-6 text-center text-xs text-slate-400">
                Klik een voertuig op de kaart om inspectie te openen.
              </p>
            )}
          </section>
        </aside>
      </div>

      {/* Bento-grid (design-spec) — echte data: taken links, meldingen rechts */}
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Onderhoudsverwachting</h2>
            <a href="/app/tasks" className="text-xs text-blue-600 hover:underline">
              Alle taken
            </a>
          </div>
          {taskList.length === 0 ? (
            <p className="py-4 text-center text-xs text-slate-400">Geen open taken.</p>
          ) : (
            <>
              <ul className="space-y-1.5">
                {taskList.slice(0, 4).map((t) => (
                  <li key={t.id} className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate text-slate-700">{t.title}</span>
                    <span
                      className={`flex-none rounded-full px-2 py-0.5 text-[9px] font-bold uppercase ${
                        t.status === "overdue"
                          ? "bg-red-500/10 text-red-400"
                          : t.status === "in_progress"
                            ? "bg-orange-500/10 text-orange-500"
                            : "bg-blue-500/10 text-blue-400"
                      }`}
                    >
                      {t.status === "overdue" ? "te laat" : t.status === "in_progress" ? "bezig" : "open"}
                    </span>
                  </li>
                ))}
              </ul>
              {/* Staafjes: verdeling van lopende taken (echte data) */}
              <div className="mt-4 flex h-20 items-end gap-3">
                {(() => {
                  const counts = { open: 0, in_progress: 0, overdue: 0 };
                  for (const t of taskList) {
                    if (t.status === "open" || t.status === "in_progress" || t.status === "overdue") {
                      counts[t.status as "open" | "in_progress" | "overdue"]++;
                    }
                  }
                  const max = Math.max(1, counts.open, counts.in_progress, counts.overdue);
                  return [
                    { k: "Open", v: counts.open, c: "#3b82f6" },
                    { k: "Bezig", v: counts.in_progress, c: "#f97316" },
                    { k: "Te laat", v: counts.overdue, c: "#ef4444" },
                  ].map((b) => (
                    <div key={b.k} className="flex flex-1 flex-col items-center gap-1">
                      <div
                        className="w-full rounded-t"
                        style={{ height: `${(b.v / max) * 56}px`, minHeight: 4, background: b.c }}
                      />
                      <span className="text-[9px] uppercase text-slate-400">
                        {b.k} · {b.v}
                      </span>
                    </div>
                  ));
                })()}
              </div>
            </>
          )}
        </section>

        <section className="rounded-3xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Meldingen &amp; incidenten</h2>
            <a href="/app/alerts" className="text-xs text-blue-600 hover:underline">
              Alle alerts
            </a>
          </div>
          {overview && (
            <>
              <div className="flex h-20 items-end gap-3">
                {(() => {
                  const sev = { critical: 0, warning: 0, info: 0 };
                  for (const e of overview.recentEvents) {
                    if (e.severity === "critical" || e.severity === "warning" || e.severity === "info") {
                      sev[e.severity as "critical" | "warning" | "info"]++;
                    }
                  }
                  const max = Math.max(1, sev.critical, sev.warning, sev.info);
                  return [
                    { k: "Kritiek", v: sev.critical, c: "#ef4444" },
                    { k: "Waarschuwing", v: sev.warning, c: "#f97316" },
                    { k: "Info", v: sev.info, c: "#3b82f6" },
                  ].map((b) => (
                    <div key={b.k} className="flex flex-1 flex-col items-center gap-1">
                      <div
                        className="w-full rounded-t"
                        style={{ height: `${(b.v / max) * 56}px`, minHeight: 4, background: b.c }}
                      />
                      <span className="text-[9px] uppercase text-slate-400">
                        {b.k} · {b.v}
                      </span>
                    </div>
                  ));
                })()}
              </div>
              <div className="mt-4 grid grid-cols-2 gap-3">
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[10px] uppercase tracking-wide text-slate-400">Open alerts</p>
                  <p className="font-mono text-xl font-bold text-slate-900">{overview.openEvents}</p>
                </div>
                <div className="rounded-2xl border border-slate-200 bg-slate-50 p-3">
                  <p className="text-[10px] uppercase tracking-wide text-slate-400">Open taken</p>
                  <p className="font-mono text-xl font-bold text-slate-900">{overview.openTasks}</p>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
