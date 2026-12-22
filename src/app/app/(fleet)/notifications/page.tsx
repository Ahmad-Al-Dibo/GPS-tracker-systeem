"use client";

// Meldingen-inbox (feature 4.12) — filteren, bulk-acties, archief met
// zoekopdracht, dedupe-teller en per-gebruiker voorkeuren.
import { useCallback, useEffect, useState } from "react";
import { formatDateTime } from "@/lib/format";
import { ErrorBanner } from "@/components/ui";
import { apiRequest, jsonRequest } from "@/lib/http";

type NotifRow = {
  id: string;
  title: string;
  body: string | null;
  severity: "info" | "warning" | "critical";
  isRead: boolean;
  archived: boolean;
  dedupeKey: string | null;
  dedupeCount: number;
  lastSeenAt: string | null;
  vehicleId: string | null;
  vehicleName: string | null;
  createdAt: string;
};

type Prefs = {
  minSeverity: "info" | "warning" | "critical";
  quietHoursStart: number | null;
  quietHoursEnd: number | null;
};

const sevColor: Record<string, string> = {
  info: "bg-sky-500/20 text-blue-600",
  warning: "bg-amber-50 text-amber-700",
  critical: "bg-red-50 text-red-600",
};
const sevLabel: Record<string, string> = {
  info: "Info",
  warning: "Waarschuwing",
  critical: "Kritiek",
};

export default function NotificationsPage() {
  const [tab, setTab] = useState<"inbox" | "archief">("inbox");
  const [rows, setRows] = useState<NotifRow[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [archivedCount, setArchivedCount] = useState(0);
  const [total, setTotal] = useState(0);
  const [severityFilter, setSeverityFilter] = useState("");
  const [vehicleFilter, setVehicleFilter] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [vehicles, setVehicles] = useState<{ id: string; label: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<Prefs | null>(null);
  const [prefsSaved, setPrefsSaved] = useState(false);
  const [prefsOpen, setPrefsOpen] = useState(false);

  const load = useCallback(async () => {
    const params = new URLSearchParams();
    params.set("archived", tab === "archief" ? "1" : "0");
    if (severityFilter) params.set("severity", severityFilter);
    if (vehicleFilter) params.set("vehicleId", vehicleFilter);
    if (query.trim()) params.set("q", query.trim());
    params.set("limit", "100");
    try {
      const r = await apiRequest<{
        notifications: NotifRow[];
        unreadCount: number;
        archivedCount: number;
        total: number;
      }>(`/api/notifications?${params}`);
      if (!r.ok) throw new Error(r.error);
      setRows(r.data.notifications);
      setUnreadCount(r.data.unreadCount);
      setArchivedCount(r.data.archivedCount);
      setTotal(r.data.total);
      setSelected(new Set());
      setError(null);
    } catch {
      setError("Meldingen laden mislukt — getoonde lijst is mogelijk verouderd.");
    }
  }, [tab, severityFilter, vehicleFilter, query]);

  useEffect(() => {
    void load();
  }, [load]);

  // Voertuigen voor de filter (eenmalig).
  useEffect(() => {
    fetch("/api/vehicles")
      .then((r) => (r.ok ? r.json() : { vehicles: [] }))
      .then((d: { vehicles?: { id: string; displayName: string | null; name: string }[] }) => {
        setVehicles(
          (d.vehicles ?? []).map((v) => ({ id: v.id, label: v.displayName ?? v.name }))
        );
      })
      .catch(() => {});
  }, []);

  // Voorkeuren laden (eenmalig).
  useEffect(() => {
    apiRequest<Prefs>("/api/notifications/preferences")
      .then((r) => {
        if (r.ok) setPrefs(r.data);
      })
      .catch(() => {});
  }, []);

  async function act(action: string, ids: string[] | null, all = false) {
    const r = await apiRequest<{ updated: number }>(
      "/api/notifications",
      jsonRequest("POST", all ? { action, all: true } : { action, ids })
    );
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setError(null);
    void load();
  }

  async function savePrefs(next: Prefs) {
    const r = await apiRequest<Prefs>(
      "/api/notifications/preferences",
      jsonRequest("PUT", next)
    );
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setPrefs(r.data);
    setPrefsSaved(true);
    setError(null);
    setTimeout(() => setPrefsSaved(false), 2500);
  }

  function toggle(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const ids = [...selected];

  return (
    <div className="p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">Meldingen</h1>
          <p className="text-sm text-slate-400">
            {unreadCount} ongelezen · {archivedCount} gearchiveerd · {total} in deze
            weergave
          </p>
        </div>
        <div className="flex gap-2">
          <button
            onClick={() => setPrefsOpen((v) => !v)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm hover:bg-slate-50"
          >
            ⚙️ Voorkeuren
          </button>
          {tab === "inbox" && unreadCount > 0 && (
            <button
              onClick={() => void act("read", null, true)}
              className="rounded-lg bg-slate-900 px-3 py-2 text-sm text-white hover:bg-slate-700"
            >
              Alles gelezen
            </button>
          )}
        </div>
      </div>

      {error && <ErrorBanner>{error}</ErrorBanner>}

      {prefsOpen && prefs && (
        <div className="mb-4 rounded-xl border border-slate-200 bg-white p-4">
          <h2 className="mb-2 text-sm font-semibold">Jouw voorkeuren</h2>
          <div className="flex flex-wrap items-end gap-4">
            <label className="text-sm">
              <span className="mb-1 block text-slate-500">Minimale ernst</span>
              <select
                value={prefs.minSeverity}
                onChange={(e) =>
                  setPrefs({ ...prefs, minSeverity: e.target.value as Prefs["minSeverity"] })
                }
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="info">Alles (info en hoger)</option>
                <option value="warning">Waarschuwing en hoger</option>
                <option value="critical">Alleen kritiek</option>
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-slate-500">Stil-uren vanaf</span>
              <select
                value={prefs.quietHoursStart ?? ""}
                onChange={(e) =>
                  setPrefs({
                    ...prefs,
                    quietHoursStart: e.target.value === "" ? null : Number(e.target.value),
                  })
                }
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
              >
                <option value="">Geen stil-uren</option>
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {String(h).padStart(2, "0")}:00
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="mb-1 block text-slate-500">Tot</span>
              <select
                value={prefs.quietHoursEnd ?? ""}
                onChange={(e) =>
                  setPrefs({
                    ...prefs,
                    quietHoursEnd: e.target.value === "" ? null : Number(e.target.value),
                  })
                }
                disabled={prefs.quietHoursStart === null}
                className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm disabled:opacity-50"
              >
                <option value="">—</option>
                {Array.from({ length: 24 }, (_, h) => (
                  <option key={h} value={h}>
                    {String(h).padStart(2, "0")}:00
                  </option>
                ))}
              </select>
            </label>
            <button
              onClick={() => void savePrefs(prefs)}
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm text-white hover:bg-slate-700"
            >
              Opslaan
            </button>
            {prefsSaved && (
              <span className="text-sm text-green-600">✓ Opgeslagen</span>
            )}
          </div>
          <p className="mt-2 text-xs text-slate-400">
            Stil-uren gelden alleen voor info-meldingen; waarschuwingen en kritieke
            meldingen komen altijd door.
          </p>
        </div>
      )}

      {/* Tabs + filters */}
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <div className="flex overflow-hidden rounded-lg border border-slate-300">
          <button
            onClick={() => setTab("inbox")}
            className={`px-4 py-2 text-sm ${tab === "inbox" ? "bg-slate-900 text-white" : "bg-white"}`}
          >
            Inbox{unreadCount > 0 ? ` (${unreadCount})` : ""}
          </button>
          <button
            onClick={() => setTab("archief")}
            className={`px-4 py-2 text-sm ${tab === "archief" ? "bg-slate-900 text-white" : "bg-white"}`}
          >
            Archief{archivedCount > 0 ? ` (${archivedCount})` : ""}
          </button>
        </div>
        <select
          value={severityFilter}
          onChange={(e) => setSeverityFilter(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          <option value="">Alle ernst</option>
          <option value="info">Info</option>
          <option value="warning">Waarschuwing</option>
          <option value="critical">Kritiek</option>
        </select>
        <select
          value={vehicleFilter}
          onChange={(e) => setVehicleFilter(e.target.value)}
          className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        >
          <option value="">Alle voertuigen</option>
          {vehicles.map((v) => (
            <option key={v.id} value={v.id}>
              {v.label}
            </option>
          ))}
        </select>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Zoeken in meldingen…"
          className="flex-1 min-w-[180px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
        />
      </div>

      {/* Bulk-acties */}
      {ids.length > 0 && (
        <div className="mb-3 flex items-center gap-2 rounded-lg bg-slate-100 px-3 py-2 text-sm">
          <span className="font-medium">{ids.length} geselecteerd</span>
          <button
            onClick={() => void act("read", ids)}
            className="rounded-md border border-slate-300 bg-white px-2 py-1 hover:bg-slate-50"
          >
            Gelezen
          </button>
          {tab === "inbox" ? (
            <button
              onClick={() => void act("archive", ids)}
              className="rounded-md border border-slate-300 bg-white px-2 py-1 hover:bg-slate-50"
            >
              Archiveren
            </button>
          ) : (
            <button
              onClick={() => void act("unarchive", ids)}
              className="rounded-md border border-slate-300 bg-white px-2 py-1 hover:bg-slate-50"
            >
              Terug naar inbox
            </button>
          )}
          <button
            onClick={() => setSelected(new Set())}
            className="ml-auto text-slate-500 hover:text-slate-700"
          >
            Selectie wissen
          </button>
        </div>
      )}

      {/* Lijst */}
      <div className="space-y-2">
        {rows.length === 0 && (
          <div className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-400">
            {tab === "archief" ? "Geen gearchiveerde meldingen." : "Geen meldingen in deze weergave."}
          </div>
        )}
        {rows.map((n) => (
          <div
            key={n.id}
            className={`flex items-start gap-3 rounded-xl border p-3 ${
              n.isRead ? "border-slate-200 bg-white" : "border-slate-300 bg-white shadow-sm"
            }`}
          >
            <input
              type="checkbox"
              checked={selected.has(n.id)}
              onChange={() => toggle(n.id)}
              className="mt-1"
              aria-label={`Selecteer: ${n.title}`}
            />
            <span
              className={`mt-0.5 rounded-md px-2 py-0.5 text-xs font-medium ${sevColor[n.severity] ?? sevColor.info}`}
            >
              {sevLabel[n.severity] ?? n.severity}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className={`text-sm ${n.isRead ? "font-normal text-slate-600" : "font-semibold"}`}>
                  {n.title}
                </span>
                {n.dedupeCount > 1 && (
                  <span
                    title="Dezelfde melding kwam meerdere keren binnen"
                    className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600"
                  >
                    {n.dedupeCount}×
                  </span>
                )}
              </div>
              {n.body && <p className="mt-0.5 text-sm text-slate-500">{n.body}</p>}
              <div className="mt-1 flex flex-wrap gap-3 text-xs text-slate-400">
                <span>{formatDateTime(new Date(n.createdAt))}</span>
                {n.vehicleName && <span>🚗 {n.vehicleName}</span>}
                {n.dedupeCount > 1 && n.lastSeenAt && (
                  <span>laatste: {formatDateTime(new Date(n.lastSeenAt))}</span>
                )}
              </div>
            </div>
            <div className="flex shrink-0 gap-1">
              <button
                onClick={() => void act(n.isRead ? "unread" : "read", [n.id])}
                title={n.isRead ? "Markeren als ongelezen" : "Markeren als gelezen"}
                className="rounded-md border border-slate-200 px-2 py-1 text-xs hover:bg-slate-50"
              >
                {n.isRead ? "Ongelezen" : "Gelezen"}
              </button>
              {tab === "inbox" ? (
                <button
                  onClick={() => void act("archive", [n.id])}
                  title="Archiveren"
                  className="rounded-md border border-slate-200 px-2 py-1 text-xs hover:bg-slate-50"
                >
                  ⤓
                </button>
              ) : (
                <button
                  onClick={() => void act("unarchive", [n.id])}
                  title="Terug naar inbox"
                  className="rounded-md border border-slate-200 px-2 py-1 text-xs hover:bg-slate-50"
                >
                  ↩
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      {total > rows.length && (
        <p className="mt-3 text-center text-xs text-slate-400">
          {rows.length} van {total} getoond — verfijn je filters voor meer.
        </p>
      )}
    </div>
  );
}
