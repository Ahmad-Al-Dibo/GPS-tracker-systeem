"use client";

// Developer-pagina (admin-only): server-metrics, API-fouten en terminal-logs.
// Databronnen: /api/dev/overview + /api/dev/logs (journalctl/nginx op de
// Linux-server; in-app foutenring als fallback overal). Alleen-lezen hulpmiddel
// voor beheer en debugging — geen wijzigende acties.
import { useCallback, useEffect, useMemo, useState } from "react";
import { ErrorBanner, fieldClass, primaryButtonClass, thClass, tdClass } from "@/components/ui";
import { createZipBlob, downloadBlob } from "@/lib/zip";

type Metrics = {
  collectedAt: string;
  hostname: string;
  platform: string;
  nodeVersion: string;
  uptimeS: number;
  loadAvg: number[] | null;
  cpu: { model: string; cores: number; usagePercent: number | null };
  memory: {
    totalMb: number;
    usedMb: number;
    freeMb: number;
    usagePercent: number;
    processRssMb: number;
  };
  disk: { totalGb: number; usedGb: number; usagePercent: number } | null;
  services: Record<string, string>;
  gpsTcp: { status: string; openConnections?: number; knownDevices?: number } | null;
};

type LogLine = { at: string | null; source: string; level: string | null; message: string };
type ApiErrorLine = { at: string | null; method: string; path: string; status: number; detail: string };
type AppErrorEntry = {
  at: string;
  level: "warn" | "error";
  message: string;
  fields: Record<string, unknown>;
};

const POLL_METRICS_MS = 5_000;
const POLL_ERRORS_MS = 15_000;
const POLL_LOGS_MS = 10_000;

async function fetchJson(path: string): Promise<unknown> {
  const res = await fetch(path, { cache: "no-store" });
  if (res.status === 403) throw new Error("FORBIDDEN");
  if (!res.ok) throw new Error(`Verzoek mislukt (${res.status})`);
  return res.json();
}

function fmtUptime(s: number): string {
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  return d > 0 ? `${d}d ${h}u ${m}m` : h > 0 ? `${h}u ${m}m` : `${m}m`;
}

/** Meters: glaspaneel + mono-waarde + gradient-balk (min. 3% zodat een
 *  lage waarde een streepje blijft en geen cirkel/dot). */
function Meter({ label, percent, detail }: { label: string; percent: number; detail: string }) {
  const safe = Number.isFinite(percent) ? Math.max(0, Math.min(percent, 100)) : 0;
  const tone =
    safe >= 90
      ? "from-red-500 to-orange-400"
      : safe >= 75
        ? "from-amber-500 to-orange-400"
        : "from-emerald-500 to-emerald-400";
  return (
    <div className="glass-panel p-4">
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[11px] uppercase tracking-wide text-slate-400">{label}</span>
        <span className="font-mono text-xl font-bold text-slate-900">{Math.round(safe)}%</span>
      </div>
      <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-zinc-800 ring-1 ring-inset ring-zinc-700/60">
        <div
          className={`h-full rounded-r-full bg-gradient-to-r ${tone} transition-[width] duration-500 ease-out`}
          style={{ width: `${safe}%` }}
        />
      </div>
      <p className="mt-2 truncate text-xs text-slate-400" title={detail}>
        {detail}
      </p>
    </div>
  );
}

/** Gecombineerde foutenrij (nginx + app-log) voor filteren en tonen. */
type ErrorRow = {
  key: string;
  at: string;
  method: string;
  path: string;
  status: number | null;
  statusLabel: string;
  detail: string;
  level: "error" | "warn" | null;
};

function toRows(d: {
  nginx: { available: boolean; errors: ApiErrorLine[] };
  app: { available: boolean; errors: AppErrorEntry[] };
}): ErrorRow[] {
  const nginx: ErrorRow[] = d.nginx.errors.map((e, i) => ({
    key: `n${i}`,
    at: e.at ?? "—",
    method: e.method,
    path: e.path,
    status: e.status,
    statusLabel: String(e.status),
    detail: e.detail,
    level: null,
  }));
  const app: ErrorRow[] = d.app.errors.map((e, i) => ({
    key: `a${i}`,
    at: e.at,
    method: "—",
    path: "app-log",
    status: null,
    statusLabel: e.level,
    detail:
      e.message +
      (Object.keys(e.fields).length > 0
        ? ` · ${JSON.stringify(e.fields).slice(0, 120)}`
        : ""),
    level: e.level,
  }));
  return [...nginx, ...app];
}

export default function DevPage() {
  const [metrics, setMetrics] = useState<Metrics | null>(null);
  const [errors, setErrors] = useState<{
    nginx: { available: boolean; reason?: string; errors: ApiErrorLine[] };
    app: { available: boolean; errors: AppErrorEntry[] };
  } | null>(null);
  const [logs, setLogs] = useState<{
    available: boolean;
    reason?: string;
    lines: LogLine[];
  } | null>(null);
  const [unit, setUnit] = useState("all");
  const [lineCount, setLineCount] = useState(200);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [showApiErrors, setShowApiErrors] = useState(true);

  // Filter-popup voor API-fouten (wijzigen werkt direct door op de tabel)
  const [filterOpen, setFilterOpen] = useState(false);
  const [fSource, setFSource] = useState<"all" | "nginx" | "app">("all");
  const [fMethod, setFMethod] = useState("all");
  const [fStatus, setFStatus] = useState<"all" | "4xx" | "5xx">("all");
  const [fQuery, setFQuery] = useState("");

  const loadMetrics = useCallback(async () => {
    try {
      const d = (await fetchJson("/api/dev/overview")) as { metrics: Metrics };
      setMetrics(d.metrics);
      setError(null);
    } catch (err) {
      if (err instanceof Error && err.message === "FORBIDDEN") setForbidden(true);
      else setError(err instanceof Error ? err.message : "Netwerkfout");
    }
  }, []);

  const loadErrors = useCallback(async () => {
    try {
      const d = (await fetchJson("/api/dev/logs?source=errors&lines=200")) as {
        nginx: { available: boolean; reason?: string; errors: ApiErrorLine[] };
        app: { available: boolean; errors: AppErrorEntry[] };
      };
      setErrors(d);
    } catch {
      // foutmelding staat al bij metrics
    }
  }, []);

  const loadLogs = useCallback(async () => {
    try {
      const d = (await fetchJson(
        `/api/dev/logs?source=journal&unit=${encodeURIComponent(unit)}&lines=${lineCount}`
      )) as { available: boolean; reason?: string; lines: LogLine[] };
      setLogs(d);
    } catch {
      // foutmelding staat al bij metrics
    }
  }, [unit, lineCount]);

  useEffect(() => {
    void loadMetrics();
    void loadErrors();
    void loadLogs();
  }, [loadMetrics, loadErrors, loadLogs]);

  useEffect(() => {
    if (!autoRefresh) return;
    const t1 = setInterval(() => void loadMetrics(), POLL_METRICS_MS);
    const t2 = setInterval(() => void loadErrors(), POLL_ERRORS_MS);
    const t3 = setInterval(() => void loadLogs(), POLL_LOGS_MS);
    return () => {
      clearInterval(t1);
      clearInterval(t2);
      clearInterval(t3);
    };
  }, [autoRefresh, loadMetrics, loadErrors, loadLogs]);

  // ── Gefilterde foutenrijen (actief zodra een filterwijziging binnenkomt) ──
  const rows = useMemo(() => (errors ? toRows(errors) : []), [errors]);
  const filteredRows = useMemo(() => {
    const q = fQuery.trim().toLowerCase();
    return rows.filter((r) => {
      if (fSource === "nginx" && r.level !== null) return false;
      if (fSource === "app" && r.level === null) return false;
      if (fMethod !== "all" && r.method !== fMethod) return false;
      if (fStatus !== "all") {
        if (r.status == null) return false; // app-log heeft geen HTTP-status
        if (fStatus === "4xx" && (r.status < 400 || r.status >= 500)) return false;
        if (fStatus === "5xx" && r.status < 500) return false;
      }
      if (q && !`${r.method} ${r.path} ${r.statusLabel} ${r.detail}`.toLowerCase().includes(q))
        return false;
      return true;
    });
  }, [rows, fSource, fMethod, fStatus, fQuery]);

  const availableMethods = useMemo(
    () => [...new Set(rows.map((r) => r.method))].sort(),
    [rows]
  );
  const activeFilterCount =
    (fSource !== "all" ? 1 : 0) +
    (fMethod !== "all" ? 1 : 0) +
    (fStatus !== "all" ? 1 : 0) +
    (fQuery.trim() ? 1 : 0);

  function clearFilters() {
    setFSource("all");
    setFMethod("all");
    setFStatus("all");
    setFQuery("");
  }

  /** Alles wat nu geladen is als ZIP downloaden. */
  function downloadZip() {
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    const files: { name: string; content: string }[] = [];

    if (metrics) {
      files.push({
        name: "metrics.json",
        content: JSON.stringify(metrics, null, 2),
      });
      files.push({
        name: "services.txt",
        content: Object.entries(metrics.services)
          .map(([k, v]) => `${k}: ${v}`)
          .join("\n"),
      });
    }
    if (errors) {
      files.push({
        name: "api-errors.json",
        content: JSON.stringify(errors, null, 2),
      });
      files.push({
        name: "api-errors-filtered.csv",
        content: [
          "tijd;methode;pad;status;detail",
          ...filteredRows.map(
            (r) =>
              `${r.at};${r.method};${r.path};${r.statusLabel};${r.detail.replace(/"/g, "'")}`
          ),
        ].join("\n"),
      });
    }
    if (logs) {
      files.push({
        name: `serverlogs-${unit}.txt`,
        content: logs.lines
          .map((l) => `${l.at ?? ""}  [${l.source}/${l.level ?? "-"}] ${l.message}`)
          .join("\n"),
      });
    }
    files.push({
      name: "README.txt",
      content: [
        "GPS Manager — Developer export",
        `Gegenereerd: ${new Date().toISOString()}`,
        `Server: ${metrics?.hostname ?? "onbekend"}`,
        "",
        "metrics.json          Servermetrics (CPU/geheugen/schijf/services)",
        "services.txt          Dienstenlijst (plat)",
        "api-errors.json       Ruwe API-fouten (nginx + app-log)",
        "api-errors-filtered.csv  Gefilterde fouten zoals getoond op de pagina",
        `serverlogs-${unit}.txt  Terminal-logs (bron: ${unit}, ${lineCount} regels)`,
      ].join("\n"),
    });

    if (files.length === 0) {
      setError("Nog niets geladen om te downloaden.");
      return;
    }
    downloadBlob(createZipBlob(files), `gps-dev-export-${stamp}.zip`);
  }

  if (forbidden) {
    return (
      <div className="p-6">
        <h1 className="mb-2 text-lg font-semibold">Developer</h1>
        <ErrorBanner>Geen toegang — deze pagina is alleen voor beheerders.</ErrorBanner>
      </div>
    );
  }

  return (
    <div className="space-y-5 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-800">Developer</h1>
          <p className="text-xs text-slate-500">
            Servermetrics, API-fouten en terminal-logs — alleen-lezen.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-xs text-slate-500">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
            />
            Auto-verversen
          </label>
          <button
            type="button"
            className={primaryButtonClass}
            onClick={() => {
              void loadMetrics();
              void loadErrors();
              void loadLogs();
            }}
          >
            Vernieuwen
          </button>
          <button
            type="button"
            onClick={downloadZip}
            title="Metrics, fouten en logs als ZIP downloaden"
            className="rounded-lg border border-zinc-700/60 bg-[#18181B] px-3 py-2 text-xs font-semibold text-zinc-200 transition-colors hover:border-blue-500/60 hover:text-white"
          >
            ⬇ Download ZIP
          </button>
        </div>
      </div>

      {error && <ErrorBanner>{error}</ErrorBanner>}

      {/* ── Metrics ── */}
      {metrics && (
        <section aria-label="Servermetrics" className="space-y-3">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Meter
              label="CPU"
              percent={metrics.cpu.usagePercent ?? 0}
              detail={
                metrics.cpu.usagePercent == null
                  ? "niet beschikbaar"
                  : `${metrics.cpu.cores} cores${metrics.loadAvg ? ` · load ${metrics.loadAvg.join(" / ")}` : ""}`
              }
            />
            <Meter
              label="Werkgeheugen"
              percent={metrics.memory.usagePercent}
              detail={`${metrics.memory.usedMb} / ${metrics.memory.totalMb} MB`}
            />
            <Meter
              label="Schijf"
              percent={metrics.disk?.usagePercent ?? 0}
              detail={metrics.disk ? `${metrics.disk.usedGb} / ${metrics.disk.totalGb} GB` : "niet beschikbaar"}
            />
            <div className="glass-panel p-4">
              <div className="text-[11px] uppercase tracking-wide text-slate-400">Server</div>
              <div className="mt-1 font-mono text-sm font-medium text-slate-900">
                {metrics.hostname}
              </div>
              <div className="text-xs text-slate-400">
                {metrics.platform} · Node {metrics.nodeVersion}
              </div>
              <div className="mt-1 font-mono text-xs text-slate-500">
                Uptime {fmtUptime(metrics.uptimeS)} · proces {metrics.memory.processRssMb} MB
              </div>
            </div>
          </div>

          <div className="flex flex-wrap gap-2">
            {Object.entries(metrics.services).map(([name, status]) => (
              <span
                key={name}
                className={`rounded-full px-2.5 py-1 text-xs ${
                  status === "active"
                    ? "bg-emerald-500/12 text-emerald-500"
                    : status.startsWith("n.v.t")
                      ? "bg-slate-500/15 text-slate-400"
                      : "bg-red-500/12 text-red-400"
                }`}
              >
                {name}: {status}
              </span>
            ))}
            {metrics.gpsTcp && (
              <span className="rounded-full bg-slate-500/15 px-2.5 py-1 text-xs text-slate-400">
                gps-tcp: {metrics.gpsTcp.status}
                {typeof metrics.gpsTcp.openConnections === "number" &&
                  ` · ${metrics.gpsTcp.openConnections} verbinding(en)`}
                {typeof metrics.gpsTcp.knownDevices === "number" &&
                  ` · ${metrics.gpsTcp.knownDevices} appara(a)t(en)`}
              </span>
            )}
          </div>
        </section>
      )}

      {/* ── API-fouten (met filter-popup) ── */}
      <section aria-label="API-fouten" className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-700">
            API-fouten (status ≥ 400)
            {showApiErrors && (
              <span className="ml-2 font-mono text-[11px] font-normal text-slate-400">
                {filteredRows.length}/{rows.length}
              </span>
            )}
          </h2>
          <div className="flex items-center gap-2">
            {/* Filter-popup */}
            <div className="relative">
              <button
                type="button"
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors ${
                  activeFilterCount > 0
                    ? "border-blue-500/60 bg-blue-500/10 text-blue-400"
                    : "border-zinc-700/60 bg-[#18181B] text-zinc-300 hover:text-white"
                }`}
                aria-expanded={filterOpen}
                onClick={() => setFilterOpen((o) => !o)}
              >
                ⚙ Filter{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
              </button>
              {filterOpen && (
                <div className="absolute right-0 top-full z-30 mt-1 w-72 rounded-xl border border-zinc-700/60 bg-[#18181B] p-3 shadow-2xl shadow-black/50">
                  <div className="mb-2 flex items-center justify-between">
                    <p className="text-xs font-semibold text-zinc-100">Filters</p>
                    <button
                      type="button"
                      className="text-[11px] text-blue-400 hover:underline"
                      onClick={clearFilters}
                    >
                      Wis alles
                    </button>
                  </div>
                  <label className="mb-2 block">
                    <span className="mb-1 block text-[10px] uppercase tracking-wide text-zinc-500">
                      Bron
                    </span>
                    <select
                      className={`${fieldClass} w-full`}
                      value={fSource}
                      onChange={(e) => setFSource(e.target.value as "all" | "nginx" | "app")}
                    >
                      <option value="all">Alle bronnen</option>
                      <option value="nginx">Nginx (HTTP)</option>
                      <option value="app">App-log</option>
                    </select>
                  </label>
                  <label className="mb-2 block">
                    <span className="mb-1 block text-[10px] uppercase tracking-wide text-zinc-500">
                      Methode
                    </span>
                    <select
                      className={`${fieldClass} w-full`}
                      value={fMethod}
                      onChange={(e) => setFMethod(e.target.value)}
                    >
                      <option value="all">Alle methoden</option>
                      {availableMethods.map((m) => (
                        <option key={m} value={m}>
                          {m}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="mb-2 block">
                    <span className="mb-1 block text-[10px] uppercase tracking-wide text-zinc-500">
                      Status
                    </span>
                    <select
                      className={`${fieldClass} w-full`}
                      value={fStatus}
                      onChange={(e) => setFStatus(e.target.value as "all" | "4xx" | "5xx")}
                    >
                      <option value="all">Alle statussen</option>
                      <option value="4xx">4xx (client)</option>
                      <option value="5xx">5xx (server)</option>
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-[10px] uppercase tracking-wide text-zinc-500">
                      Zoeken
                    </span>
                    <input
                      type="text"
                      className={`${fieldClass} w-full`}
                      placeholder="Pad, detail, tijd…"
                      value={fQuery}
                      onChange={(e) => setFQuery(e.target.value)}
                    />
                  </label>
                  <button
                    type="button"
                    className="mt-3 w-full rounded-lg bg-blue-600 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                    onClick={() => setFilterOpen(false)}
                  >
                    Klaar
                  </button>
                </div>
              )}
            </div>
            <button
              type="button"
              className="rounded-lg border border-zinc-700/60 bg-[#18181B] px-3 py-1.5 text-xs text-zinc-300 transition-colors hover:text-white"
              onClick={() => {
                setShowApiErrors(!showApiErrors);
                if (!showApiErrors) {
                  void loadErrors();
                } else {
                  setErrors(null);
                }
              }}
            >
              {showApiErrors ? "Verberg" : "Toon"}
            </button>
          </div>
        </div>
        {showApiErrors && (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-left text-xs">
              <thead>
                <tr>
                  <th className={thClass}>Tijd</th>
                  <th className={thClass}>Methode</th>
                  <th className={thClass}>Pad</th>
                  <th className={thClass}>Status</th>
                  <th className={thClass}>Details</th>
                </tr>
              </thead>
              <tbody>
                {filteredRows.map((r) => (
                  <tr key={r.key}>
                    <td className={tdClass}>{r.at}</td>
                    <td className={tdClass}>{r.method}</td>
                    <td className={`${tdClass} font-mono`}>{r.path}</td>
                    <td
                      className={`${tdClass} ${
                        r.level === "warn"
                          ? "text-amber-600"
                          : r.status != null && r.status < 500
                            ? "text-orange-600"
                            : "text-red-600"
                      }`}
                    >
                      {r.statusLabel}
                    </td>
                    <td className={tdClass}>{r.detail}</td>
                  </tr>
                ))}
                {rows.length > 0 && filteredRows.length === 0 && (
                  <tr>
                    <td className={`${tdClass} text-slate-400`} colSpan={5}>
                      Geen fouten die aan de filters voldoen.
                    </td>
                  </tr>
                )}
                {rows.length === 0 && (
                  <tr>
                    <td className={`${tdClass} text-slate-400`} colSpan={5}>
                      Geen fouten gevonden.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
        {errors && !errors.nginx.available && (
          <p className="text-xs text-slate-400">
            Nginx access-log niet beschikbaar ({errors.nginx.reason}) — alleen de in-app foutenring
            (sinds laatste herstart).
          </p>
        )}
      </section>

      {/* ── Serverlogs ── */}
      <section aria-label="Serverlogs" className="space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-sm font-semibold text-slate-700">Serverlogs</h2>
          <select
            className={`${fieldClass} w-auto`}
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            aria-label="Logbron"
          >
            <option value="all">Alle services</option>
            <option value="gps-web">gps-web</option>
            <option value="gps-tcp">gps-tcp</option>
            <option value="gps-jobs">gps-jobs</option>
          </select>
          <select
            className={`${fieldClass} w-auto`}
            value={lineCount}
            onChange={(e) => setLineCount(Number(e.target.value))}
            aria-label="Aantal regels"
          >
            <option value={50}>50 regels</option>
            <option value={200}>200 regels</option>
            <option value={500}>500 regels</option>
          </select>
        </div>
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-slate-900 p-3">
          {logs?.available ? (
            <pre className="max-h-[28rem] overflow-y-auto whitespace-pre-wrap break-all text-[11px] leading-5 text-slate-200">
              {logs.lines.map((l, i) => (
                <div
                  key={i}
                  className={
                    l.level === "error"
                      ? "text-red-400"
                      : l.level === "warn"
                        ? "text-amber-300"
                        : undefined
                  }
                >
                  {l.at ? `${l.at}  ` : ""}
                  {l.message}
                </div>
              ))}
            </pre>
          ) : (
            <p className="text-xs text-slate-400">
              Serverlogs niet beschikbaar{logs?.reason ? ` (${logs.reason})` : ""}.
            </p>
          )}
        </div>
      </section>
    </div>
  );
}
