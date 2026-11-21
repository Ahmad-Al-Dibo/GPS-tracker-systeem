"use client";

// Geschiedenis-/routepaneel voor de kaartpagina (uitgebreide details).
//   - filters: laatste uur / vandaag / gisteren / 7 dagen / aangepast venster;
//   - toont route-statistieken + snelheidsgrafiek van het gekozen venster;
//   - weergave (voertuig + tijdsvenster) opslaan in een categorie (scope=history).
// De route zelf wordt op de kaart getekend via onTrail.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

type TrailPoint = { latitude: number; longitude: number; speedMps: number | null; sampledAt: string };

type HistoryCategory = { id: string; name: string; iconEmoji: string };
type SavedView = {
  id: string;
  name: string;
  vehicleId: string;
  categoryId: string | null;
  fromTime: string;
  toTime: string;
  category: HistoryCategory | null;
};

type Preset = "1h" | "today" | "yesterday" | "7d" | "custom";

const PRESETS: { key: Preset; label: string }[] = [
  { key: "1h", label: "Laatste uur" },
  { key: "today", label: "Vandaag" },
  { key: "yesterday", label: "Gisteren" },
  { key: "7d", label: "7 dagen" },
  { key: "custom", label: "Aangepast" },
];

function rangeFor(preset: Preset): { from: Date; to: Date } {
  const now = new Date();
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  switch (preset) {
    case "1h":
      return { from: new Date(now.getTime() - 60 * 60_000), to: now };
    case "today":
      return { from: startOfToday, to: now };
    case "yesterday": {
      const start = new Date(startOfToday);
      start.setDate(start.getDate() - 1);
      const end = new Date(startOfToday);
      return { from: start, to: end };
    }
    case "7d":
      return { from: new Date(now.getTime() - 7 * 24 * 60 * 60_000), to: now };
    default:
      return { from: startOfToday, to: now };
  }
}

function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Haversine-afstand in km tussen twee punten. */
function haversineKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const R = 6371;
  const dLat = ((b.latitude - a.latitude) * Math.PI) / 180;
  const dLon = ((b.longitude - a.longitude) * Math.PI) / 180;
  const la1 = (a.latitude * Math.PI) / 180;
  const la2 = (b.latitude * Math.PI) / 180;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(la1) * Math.cos(la2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

function computeStats(points: TrailPoint[]) {
  if (points.length === 0) return null;
  let distanceKm = 0;
  for (let i = 1; i < points.length; i++) distanceKm += haversineKm(points[i - 1], points[i]);
  const first = new Date(points[0].sampledAt).getTime();
  const last = new Date(points[points.length - 1].sampledAt).getTime();
  const durationMin = Math.max(0, Math.round((last - first) / 60_000));
  const speeds = points.map((p) => (p.speedMps ?? 0) * 3.6);
  const maxKmh = Math.round(Math.max(...speeds) * 10) / 10;
  const avgKmh = last > first ? Math.round((distanceKm / ((last - first) / 3_600_000)) * 10) / 10 : 0;
  return { count: points.length, distanceKm: Math.round(distanceKm * 100) / 100, durationMin, avgKmh, maxKmh };
}

function SpeedChart({ points }: { points: TrailPoint[] }) {
  const speeds = points.map((p) => (p.speedMps ?? 0) * 3.6);
  const max = Math.max(10, ...speeds);
  const w = 100;
  const h = 30;
  const path = speeds
    .map((s, i) => `${(i / Math.max(1, speeds.length - 1)) * w},${h - (s / max) * h}`)
    .join(" ");
  return (
    <div>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-16 w-full" preserveAspectRatio="none" aria-label="Snelheidsgrafiek">
        <polyline points={path} fill="none" stroke="#2563eb" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      </svg>
      <div className="flex justify-between text-[10px] text-slate-400">
        <span>{new Date(points[0].sampledAt).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" })}</span>
        <span>max {Math.round(max)} km/u</span>
        <span>{new Date(points[points.length - 1].sampledAt).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" })}</span>
      </div>
    </div>
  );
}

export function HistoryPanel({
  sourceId,
  sourceName,
  vehicleName,
  onTrail,
}: {
  sourceId: string;
  sourceName: string;
  vehicleName: string;
  onTrail: (trail: [number, number][] | null) => void;
}) {
  const [preset, setPreset] = useState<Preset>("1h");
  const initial = useMemo(() => rangeFor("1h"), []);
  const [fromStr, setFromStr] = useState(() => toLocalInput(initial.from));
  const [toStr, setToStr] = useState(() => toLocalInput(initial.to));
  const [points, setPoints] = useState<TrailPoint[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [categories, setCategories] = useState<HistoryCategory[]>([]);
  const [savedViews, setSavedViews] = useState<SavedView[]>([]);
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [saveCategory, setSaveCategory] = useState("");
  const [newCategory, setNewCategory] = useState("");
  const [saveBusy, setSaveBusy] = useState(false);

  const seqRef = useRef(0);

  // Categorieën + opgeslagen weergaven laden (eenmaal).
  useEffect(() => {
    let active = true;
    fetch("/api/categories?scope=history")
      .then((r) => (r.ok ? r.json() : { categories: [] }))
      .then((d: { categories?: HistoryCategory[] }) => {
        if (active) setCategories(d.categories ?? []);
      })
      .catch(() => {});
    fetch("/api/history-views")
      .then((r) => (r.ok ? r.json() : { views: [] }))
      .then((d: { views?: SavedView[] }) => {
        if (active) setSavedViews(d.views ?? []);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const load = useCallback(
    async (from: Date, to: Date) => {
      const seq = ++seqRef.current;
      setLoading(true);
      setError(null);
      try {
        const qs = new URLSearchParams({
          from: from.toISOString(),
          to: to.toISOString(),
          limit: "2000",
        });
        const res = await fetch(
          `/api/ingest/sources/${encodeURIComponent(sourceName)}?${qs.toString()}`
        );
        if (!res.ok) throw new Error(`Geschiedenis laden mislukt (${res.status})`);
        const d = (await res.json()) as { trail?: TrailPoint[] };
        if (seq !== seqRef.current) return;
        const trail = d.trail ?? [];
        setPoints(trail);
        onTrail(trail.map((p) => [p.latitude, p.longitude] as [number, number]));
      } catch (err) {
        if (seq !== seqRef.current) return;
        setError(err instanceof Error ? err.message : "Netwerkfout");
        setPoints([]);
        onTrail(null);
      } finally {
        if (seq === seqRef.current) setLoading(false);
      }
    },
    [sourceName, onTrail]
  );

  // Herladen bij voertuigwissel: standaard het geselecteerde venster.
  useEffect(() => {
    void load(new Date(fromStr), new Date(toStr));
    // Alleen bij wissel van voertuig; wijzigingen van fromStr/toStr gaan via knoppen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId]);

  function applyPreset(p: Preset) {
    setPreset(p);
    if (p === "custom") return;
    const r = rangeFor(p);
    setFromStr(toLocalInput(r.from));
    setToStr(toLocalInput(r.to));
    void load(r.from, r.to);
  }

  function applyCustom() {
    const from = new Date(fromStr);
    const to = new Date(toStr);
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
      setError("Ongeldig tijdsvenster — controleer de invoer.");
      return;
    }
    void load(from, to);
  }

  const stats = useMemo(() => computeStats(points), [points]);

  async function saveView() {
    if (!saveName.trim()) return;
    setSaveBusy(true);
    try {
      // Nieuwe categorie aanmaken als ingevuld.
      let categoryId = saveCategory || null;
      if (newCategory.trim()) {
        const res = await fetch("/api/categories", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ scope: "history", name: newCategory.trim() }),
        });
        if (res.ok) {
          const d = (await res.json()) as { category: HistoryCategory };
          categoryId = d.category.id;
          setCategories((prev) => [...prev, d.category]);
        }
      }
      const res = await fetch("/api/history-views", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: saveName.trim(),
          vehicleId: sourceId,
          categoryId,
          fromTime: new Date(fromStr).toISOString(),
          toTime: new Date(toStr).toISOString(),
        }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => null)) as { error?: string } | null;
        throw new Error(d?.error ?? `Opslaan mislukt (${res.status})`);
      }
      const d = (await res.json()) as { view: SavedView };
      setSavedViews((prev) => [d.view, ...prev]);
      setSaveOpen(false);
      setSaveName("");
      setNewCategory("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Opslaan mislukt");
    } finally {
      setSaveBusy(false);
    }
  }

  async function deleteView(id: string) {
    const res = await fetch(`/api/history-views?id=${id}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) setSavedViews((prev) => prev.filter((v) => v.id !== id));
  }

  function loadView(v: SavedView) {
    const from = new Date(v.fromTime);
    const to = new Date(v.toTime);
    setPreset("custom");
    setFromStr(toLocalInput(from));
    setToStr(toLocalInput(to));
    void load(from, to);
  }

  return (
    <div className="flex flex-col gap-3">
      <div>
        <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-500">
          Geschiedenis — {vehicleName}
        </h3>
        <div className="flex flex-wrap gap-1">
          {PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => applyPreset(p.key)}
              className={`rounded-full px-2.5 py-1 text-[11px] ${
                preset === p.key ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
        {preset === "custom" && (
          <div className="mt-2 space-y-1.5">
            <label className="block text-[11px] text-slate-500">
              Van
              <input
                type="datetime-local"
                value={fromStr}
                onChange={(e) => setFromStr(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
              />
            </label>
            <label className="block text-[11px] text-slate-500">
              Tot
              <input
                type="datetime-local"
                value={toStr}
                onChange={(e) => setToStr(e.target.value)}
                className="mt-0.5 w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
              />
            </label>
            <button
              type="button"
              onClick={applyCustom}
              className="w-full rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
            >
              Toepassen
            </button>
          </div>
        )}
      </div>

      {error && <p className="text-xs text-red-600">{error}</p>}

      {/* Statistieken + grafiek */}
      <div className="rounded-lg border border-slate-200 p-2.5">
        {loading ? (
          <p className="animate-pulse text-xs text-slate-400">Geschiedenis laden…</p>
        ) : stats ? (
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-1.5 text-center">
              {[
                { label: "Punten", value: stats.count },
                { label: "Afstand", value: `${stats.distanceKm} km` },
                { label: "Duur", value: stats.durationMin >= 60 ? `${Math.floor(stats.durationMin / 60)}u ${stats.durationMin % 60}m` : `${stats.durationMin}m` },
                { label: "Gem. snelheid", value: `${stats.avgKmh} km/u` },
              ].map((s) => (
                <div key={s.label} className="rounded bg-slate-50 px-1.5 py-1">
                  <div className="text-[9px] uppercase tracking-wide text-slate-400">{s.label}</div>
                  <div className="text-xs font-semibold text-slate-700">{s.value}</div>
                </div>
              ))}
            </div>
            <SpeedChart points={points} />
          </div>
        ) : (
          <p className="text-xs text-slate-400">Geen GPS-punten in dit venster.</p>
        )}
      </div>

      {/* Opslaan */}
      <div>
        {!saveOpen ? (
          <button
            type="button"
            onClick={() => setSaveOpen(true)}
            disabled={!stats}
            className="w-full rounded-lg border border-slate-300 px-3 py-1.5 text-xs hover:bg-slate-50 disabled:opacity-50"
          >
            💾 Weergave opslaan in categorie
          </button>
        ) : (
          <div className="space-y-1.5 rounded-lg border border-slate-200 p-2.5">
            <input
              value={saveName}
              onChange={(e) => setSaveName(e.target.value)}
              placeholder="Naam (bijv. Ochtendspits ma)"
              className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
            />
            <select
              value={saveCategory}
              onChange={(e) => setSaveCategory(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
            >
              <option value="">Geen categorie</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.iconEmoji} {c.name}
                </option>
              ))}
            </select>
            <input
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value)}
              placeholder="+ nieuwe categorie"
              className="w-full rounded-lg border border-slate-300 px-2 py-1 text-xs"
            />
            <div className="flex gap-1.5">
              <button
                type="button"
                onClick={() => void saveView()}
                disabled={saveBusy || !saveName.trim()}
                className="flex-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {saveBusy ? "Bezig…" : "Opslaan"}
              </button>
              <button
                type="button"
                onClick={() => setSaveOpen(false)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs"
              >
                Annuleren
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Opgeslagen weergaven */}
      {savedViews.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">Opgeslagen weergaven</p>
          <ul className="space-y-1">
            {savedViews.map((v) => (
              <li key={v.id} className="flex items-center gap-1.5 rounded-lg border border-slate-100 px-2 py-1">
                <button
                  type="button"
                  onClick={() => loadView(v)}
                  className="min-w-0 flex-1 text-left"
                  title={`${new Date(v.fromTime).toLocaleString("nl-NL")} — ${new Date(v.toTime).toLocaleString("nl-NL")}`}
                >
                  <p className="truncate text-xs text-slate-700">
                    {v.category ? `${v.category.iconEmoji} ` : ""}
                    {v.name}
                  </p>
                  <p className="text-[10px] text-slate-400">
                    {new Date(v.fromTime).toLocaleString("nl-NL", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                    {" — "}
                    {new Date(v.toTime).toLocaleString("nl-NL", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => void deleteView(v.id)}
                  className="rounded px-1 text-xs text-red-400 hover:bg-red-50"
                  aria-label="Verwijderen"
                >
                  ✕
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
