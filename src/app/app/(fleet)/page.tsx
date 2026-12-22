"use client";

// Dashboard — KPI-overzicht + Incident Pipeline + bento (geen kaart/voertuigenlijst).
import { useEffect, useState } from "react";
import { useVehicleList, useOverview } from "@/lib/use-map-data";
import { ErrorBanner } from "@/components/ui";
import { BentoCard } from "@/components/bento-card";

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
  // Vloot-telling + foutbanner via gedeelde hooks; de kaart/voertuigenlijst
  // zijn bewust van het dashboard gehaald (aparte pagina's: Kaart/Voertuigen).
  const { vehicles, loading, error: vehiclesError } = useVehicleList(10_000);
  const { overview } = useOverview(15_000);

  const rows = vehicles;
  const error = vehiclesError;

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
    <div className="flex flex-col p-4 lg:min-h-[calc(100dvh-64px)] lg:p-6">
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

      {/* Operationele KPI's + recente meldingen */}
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
              <BentoCard
                key={k.label}
                className="glass-panel flex items-center gap-3 p-4"
                glowColor="59, 130, 246"
                particleCount={6}
                spotlightRadius={220}
              >
                <div className="relative z-10 flex w-full items-center gap-3">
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
              </BentoCard>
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

      {/* Bento-grid (design-spec) — echte data: taken, meldingen, incidenten */}
      <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <BentoCard
          className="rounded-3xl border border-slate-200 bg-white p-4"
          glowColor="59, 130, 246"
          particleCount={8}
        >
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
        </BentoCard>

        <BentoCard
          className="rounded-3xl border border-slate-200 bg-white p-4"
          glowColor="59, 130, 246"
          particleCount={8}
        >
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
        </BentoCard>

        {/* Incident Pipeline (voorheen rechter kolom; Unit Inspector weggevallen
            omdat die alleen via kaartselectie gevuld werd) */}
        <BentoCard
          className="rounded-3xl border border-slate-200 bg-white p-4 md:col-span-2 xl:col-span-1"
          glowColor="59, 130, 246"
          particleCount={8}
        >
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Incident Pipeline</h2>
            <a href="/app/alerts" className="text-xs text-blue-600 hover:underline">
              alle
            </a>
          </div>
          {overview && overview.recentEvents.length > 0 ? (
            <ul className="space-y-1.5">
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
        </BentoCard>
      </div>
    </div>
  );
}
