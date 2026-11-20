"use client";

// Developer-pagina (admin-only): server-metrics, API-fouten en terminal-logs.
// Databronnen: /api/dev/overview + /api/dev/logs (journalctl/nginx op de
// Linux-server; in-app foutenring als fallback overal). Alleen-lezen hulpmiddel
// voor beheer en debugging — geen wijzigende acties.
import { useCallback, useEffect, useState } from "react";
import { ErrorBanner, fieldClass, primaryButtonClass, thClass, tdClass } from "@/components/ui";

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

function Meter({ label, percent, detail }: { label: string; percent: number; detail: string }) {
  const tone = percent >= 90 ? "bg-red-500" : percent >= 75 ? "bg-amber-500" : "bg-emerald-500";
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3">
      <div className="text-xs text-slate-500">{label}</div>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="text-xl font-semibold text-slate-800">{percent}%</span>
        <span className="text-xs text-slate-400">{detail}</span>
      </div>
      <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-slate-100">
        <div className={`h-full rounded-full ${tone}`} style={{ width: `${Math.min(percent, 100)}%` }} />
      </div>
    </div>
  );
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
        <div className="flex items-center gap-2">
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
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <div className="text-xs text-slate-500">Server</div>
              <div className="mt-1 text-sm font-medium text-slate-800">{metrics.hostname}</div>
              <div className="text-xs text-slate-400">
                {metrics.platform} · Node {metrics.nodeVersion}
              </div>
              <div className="mt-1 text-xs text-slate-500">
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
                    ? "bg-emerald-100 text-emerald-700"
                    : status.startsWith("n.v.t")
                      ? "bg-slate-100 text-slate-500"
                      : "bg-red-100 text-red-700"
                }`}
              >
                {name}: {status}
              </span>
            ))}
            {metrics.gpsTcp && (
              <span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs text-slate-600">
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

      {/* ── API-fouten ── */}
      <section aria-label="API-fouten" className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-slate-700">API-fouten (status ≥ 400)</h2>
          <button className="text-sm border border-slate-300 bg-white hover:bg-slate-100 px-2.5 py-1 text-slate-600" onClick={() => {
            showApiErrors ? setShowApiErrors(false) : setShowApiErrors(true);
            if (!showApiErrors) {
              void loadErrors();
            } else {
              setErrors(null);
            }
          }}>
            Toggel {">"} 
          </button>
        </div>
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
              {errors?.nginx.errors.map((e, i) => (
                <tr key={`n${i}`}>
                  <td className={tdClass}>{e.at ?? "—"}</td>
                  <td className={tdClass}>{e.method}</td>
                  <td className={`${tdClass} font-mono`}>{e.path}</td>
                  <td className={`${tdClass} text-red-600`}>{e.status}</td>
                  <td className={tdClass}>{e.detail}</td>
                </tr>
              ))}
              {errors?.app.errors.map((e, i) => (
                <tr key={`a${i}`}>
                  <td className={tdClass}>{e.at}</td>
                  <td className={tdClass}>—</td>
                  <td className={`${tdClass} font-mono`}>app-log</td>
                  <td className={`${tdClass} ${e.level === "error" ? "text-red-600" : "text-amber-600"}`}>
                    {e.level}
                  </td>
                  <td className={tdClass}>
                    {e.message}
                    {Object.keys(e.fields).length > 0 && (
                      <span className="text-slate-400"> · {JSON.stringify(e.fields).slice(0, 120)}</span>
                    )}
                  </td>
                </tr>
              ))}
              {errors && errors.nginx.errors.length === 0 && errors.app.errors.length === 0 && (
                <tr>
                  <td className={`${tdClass} text-slate-400`} colSpan={5}>
                    Geen fouten gevonden.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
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
