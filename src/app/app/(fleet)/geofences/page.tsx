"use client";

// Geofences-pagina — polygon tekenen op de kaart
import { useCallback, useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { ErrorBanner } from "@/components/ui";
import { apiRequest, jsonRequest } from "@/lib/http";

const TrackingMap = dynamic(() => import("@/components/tracking-map"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[340px] items-center justify-center rounded-xl bg-slate-100 text-slate-400">
      Kaart laden…
    </div>
  ),
});

type Geofence = {
  id: string;
  name: string;
  description: string | null;
  color: string;
  coordinates: string;
  isActive: boolean;
  notificationMessage: string | null;
  notifyOnEnter: boolean;
  notifyOnExit: boolean;
  createdAt: string;
};

const CIRCLE_MIN_M = 10;
const CIRCLE_MAX_M = 25_000;

/** Straal-netjes afremmen binnen de logische grenzen. */
function clampRadius(m: number): number {
  return Math.min(CIRCLE_MAX_M, Math.max(CIRCLE_MIN_M, Math.round(m)));
}

/** Cirkel → 64-hoek zodat opslaan, kaarten en regels ongewijzigd werken. */
function circleToPolygon(
  center: [number, number],
  radiusM: number,
  points = 64
): [number, number][] {
  const [lat, lon] = center;
  const latR = radiusM / 111_320;
  const lonR = radiusM / (111_320 * Math.cos((lat * Math.PI) / 180));
  const out: [number, number][] = [];
  for (let i = 0; i < points; i++) {
    const a = (i / points) * 2 * Math.PI;
    out.push([lat + latR * Math.sin(a), lon + lonR * Math.cos(a)]);
  }
  return out;
}

function formatRadius(m: number): string {
  return m >= 1000 ? `${+(m / 1000).toFixed(2)} km` : `${m} m`;
}

export default function GeofencesPage() {
  const [me, setMe] = useState<{ role: string } | null>(null);
  const [fences, setFences] = useState<Geofence[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [form, setForm] = useState({
    name: "",
    description: "",
    color: "#2563eb",
    notificationMessage: "",
    notifyOnEnter: true,
    notifyOnExit: false,
  });
  const [coords, setCoords] = useState<[number, number][]>([]);
  // Kaart standaard verborgen (mobiel): knop toont/verbergt de tekenkaart
  const [mapVisible, setMapVisible] = useState(false);
  // Tekenmodus: polygon (punten) of cirkel (middelpunt + straal)
  const [drawMode, setDrawMode] = useState<"polygon" | "circle">("polygon");
  const [circleCenter, setCircleCenter] = useState<[number, number] | null>(null);
  const [circleRadiusM, setCircleRadiusM] = useState(250);
  const [circleUnit, setCircleUnit] = useState<"m" | "km">("m");

  // Effectieve polygon: cirkel → 64-hoek (bestaande pipeline ongewijzigd)
  const effectiveCoords: [number, number][] =
    drawMode === "circle"
      ? circleCenter
        ? circleToPolygon(circleCenter, circleRadiusM)
        : []
      : coords;
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [viewing, setViewing] = useState<Geofence | null>(null);

  const load = useCallback(async () => {
    try {
      const [meRes, res] = await Promise.all([
        fetch("/api/me"),
        fetch("/api/geofences"),
      ]);
      if (meRes.ok) setMe(await meRes.json());
      if (res.ok) {
        const d = await res.json();
        setFences(d.geofences);
      } else {
        setError(`Geofences laden mislukt (${res.status})`);
      }
    } catch {
      setError("Netwerkfout bij geofences laden");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const isAdmin = me?.role === "admin";

  // Tekenmodus: klik op de kaart voegt het punt toe aan coords.
  // Klikken in het zoekveld negeren we (de SearchControl heeft focus nodig).
  function onDrawClick(pos: [number, number], target?: EventTarget | null) {
    if (
      target instanceof HTMLElement &&
      target.closest('input[aria-label="Plaats zoeken"]')
    )
      return;
    if (drawMode === "circle") {
      setCircleCenter(pos); // één middelpunt: opnieuw klikken vervangt het
      return;
    }
    setCoords((c) => [...c, pos]);
  }

  async function save() {
    if (!form.name.trim()) {
      setError("Naam is verplicht");
      return;
    }
    if (drawMode === "circle" && !circleCenter) {
      setError("Plaats eerst het middelpunt op de kaart (📍 Kaart tonen → klik)");
      return;
    }
    if (effectiveCoords.length < 3) {
      setError(
        drawMode === "circle"
          ? "Geen cirkel: plaats eerst het middelpunt op de kaart"
          : "Teken minimaal 3 punten op de kaart voor een polygon"
      );
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const r = await apiRequest("/api/geofences", {
        ...jsonRequest("POST", {
          name: form.name.trim(),
          description: form.description || null,
          color: form.color,
          notificationMessage: form.notificationMessage || null,
          notifyOnEnter: form.notifyOnEnter,
          notifyOnExit: form.notifyOnExit,
          coordinates: JSON.stringify(effectiveCoords),
        }),
      });
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setShowForm(false);
      setForm({
        name: "",
        description: "",
        color: "#2563eb",
        notificationMessage: "",
        notifyOnEnter: true,
        notifyOnExit: false,
      });
      setCoords([]);
      setCircleCenter(null);
      setCircleRadiusM(250);
      void load();
    } finally {
      setSaving(false);
    }
  }

  async function deleteFence(id: string) {
    if (!confirm("Geofence verwijderen?")) return;
    setError(null);
    const res = await fetch(`/api/geofences/${id}`, { method: "DELETE" });
    if (!res.ok) {
      const d = await res.json().catch(() => null);
      setError(d?.error ?? `Verwijderen mislukt (${res.status})`);
      return;
    }
    void load();
  }

  function parseCoords(coordsStr: string): [number, number][] {
    try {
      return JSON.parse(coordsStr);
    } catch {
      return [];
    }
  }

  return (
    <div className="p-4 lg:p-6">
      <div className="mb-4 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold lg:text-2xl">Geofences</h1>
          <p className="text-sm text-slate-500">
            Teken zones op de kaart voor regels en monitoring
            {!isAdmin && " · alleen-lezen"}
          </p>
        </div>
        {isAdmin && (
          <button
            onClick={() => {
              setShowForm(true);
              setCoords([]);
              setMapVisible(false);
              setDrawMode("polygon");
              setCircleCenter(null);
              setCircleRadiusM(250);
              setError(null);
            }}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            + Nieuwe geofence
          </button>
        )}
      </div>

      <ErrorBanner>{error}</ErrorBanner>

      {/* Nieuw geofence formulier */}
      {showForm && (
        <div className="mb-6 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:p-5">
          <h2 className="mb-4 font-semibold text-slate-900">Nieuwe geofence</h2>
          <div className="mb-4 grid gap-3 sm:grid-cols-3">
            <label className="text-sm text-slate-700">
              Naam *
              <input
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                placeholder="Bijv. Bezorgzone Noord"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
              />
            </label>
            <label className="text-sm text-slate-700">
              Beschrijving
              <input
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                placeholder="Optioneel"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
              />
            </label>
            <label className="text-sm text-slate-700">
              Kleur
              <div className="mt-1 flex items-center gap-2">
                <input
                  type="color"
                  value={form.color}
                  onChange={(e) => setForm({ ...form, color: e.target.value })}
                  className="h-9 w-12 rounded border border-slate-300"
                />
                <span className="font-mono text-xs text-slate-500">{form.color}</span>
              </div>
            </label>
          </div>

          {/* Meldingen instellen (eigen meldingstekst; betreden/verlaten) */}
          <div className="mb-3 grid gap-3 sm:grid-cols-3">
            <label className="text-sm text-slate-700 sm:col-span-2">
              Meldingstekst (optioneel)
              <input
                value={form.notificationMessage}
                onChange={(e) =>
                  setForm({ ...form, notificationMessage: e.target.value })
                }
                placeholder="Standaardmelding bij betreden/verlaten (leeg = automatisch bericht)"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
              />
            </label>
            <label className="flex items-center gap-2 self-end text-sm text-slate-700">
              <input
                type="checkbox"
                checked={form.notifyOnEnter}
                onChange={(e) => setForm({ ...form, notifyOnEnter: e.target.checked })}
                className="h-4 w-4"
              />
              Melden bij betreden
            </label>
            <label className="flex items-center gap-2 self-end text-sm text-slate-700">
              <input
                type="checkbox"
                checked={form.notifyOnExit}
                onChange={(e) => setForm({ ...form, notifyOnExit: e.target.checked })}
                className="h-4 w-4"
              />
              Melden bij verlaten
            </label>
          </div>

          {/* Tekenaar — dezelfde map-class als de kaartpagina.
              Standaard verborgen: knop toont/verbergt de tekenkaart. */}
          <div className="mb-3">
            <div className="relative z-30 mb-2 flex items-center justify-between gap-2">
              <p className="text-sm font-medium text-slate-700">Teken de zone op de kaart</p>
              <button
                type="button"
                onClick={() => setMapVisible((v) => !v)}
                className="min-h-[40px] shrink-0 rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-700 shadow-sm hover:bg-slate-50"
              >
                {mapVisible ? "📍 Kaart verbergen" : "📍 Kaart tonen"}
              </button>
            </div>
            {/* Modus: polygon (punten) of cirkel (middelpunt + straal) */}
            <div className="mb-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setDrawMode("polygon")}
                className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                  drawMode === "polygon"
                    ? "border-blue-600 bg-blue-600 text-white"
                    : "border-slate-300 text-slate-600 hover:bg-slate-50"
                }`}
              >
                ◻ Polygon (punten)
              </button>
              <button
                type="button"
                onClick={() => setDrawMode("circle")}
                className={`rounded-full border px-3 py-1 text-xs font-semibold ${
                  drawMode === "circle"
                    ? "border-blue-600 bg-blue-600 text-white"
                    : "border-slate-300 text-slate-600 hover:bg-slate-50"
                }`}
              >
                ◉ Cirkel (middelpunt + straal)
              </button>
            </div>
            {/* Teken-status + vorige/wis alles — zoals de vorige PolygonEditor */}
            <div className="mb-2 flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
              <span className="font-medium text-slate-700">
                {drawMode === "circle" ? (
                  circleCenter ? (
                    <span className="text-green-600">
                      ◉ Cirkel klaar · straal {formatRadius(circleRadiusM)} (diameter{" "}
                      {formatRadius(circleRadiusM * 2)})
                    </span>
                  ) : (
                    "Klik op de kaart om het middelpunt te plaatsen"
                  )
                ) : (
                  <>
                    {coords.length === 0 && "Klik op de kaart om punten te tekenen"}
                    {coords.length === 1 && "1 punt · klik nogmaals voor het volgende"}
                    {coords.length === 2 && "2 punten · nog minimaal 1 nodig voor polygon"}
                    {coords.length >= 3 && (
                      <span className="text-green-600">
                        ✓ Polygon gesloten ({coords.length} punten)
                      </span>
                    )}
                  </>
                )}
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() =>
                    drawMode === "circle" ? setCircleCenter(null) : setCoords((c) => c.slice(0, -1))
                  }
                  disabled={drawMode === "circle" ? !circleCenter : coords.length === 0}
                  className="text-blue-600 hover:underline disabled:opacity-40"
                >
                  ↩ Vorige
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (drawMode === "circle") {
                      setCircleCenter(null);
                      setCircleRadiusM(250);
                    } else {
                      setCoords([]);
                    }
                  }}
                  disabled={drawMode === "circle" ? !circleCenter : coords.length === 0}
                  className="text-red-500 hover:underline disabled:opacity-40"
                >
                  🗑 Wis alles
                </button>
              </div>
            </div>

            {/* Straalbediening (cirkelmodus): slider met logische min/max begrenzing */}
            {drawMode === "circle" && (
              <div className="mb-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                <div className="flex flex-wrap items-end gap-3">
                  <label className="text-xs text-slate-600">
                    Straal ({circleUnit})
                    <input
                      type="number"
                      min={circleUnit === "km" ? 0.01 : CIRCLE_MIN_M}
                      max={circleUnit === "km" ? CIRCLE_MAX_M / 1000 : CIRCLE_MAX_M}
                      step={circleUnit === "km" ? 0.01 : 10}
                      value={
                        circleUnit === "km" ? +(circleRadiusM / 1000).toFixed(3) : circleRadiusM
                      }
                      onChange={(e) =>
                        setCircleRadiusM(
                          clampRadius(
                            circleUnit === "km"
                              ? Number(e.target.value) * 1000
                              : Number(e.target.value)
                          )
                        )
                      }
                      className="mt-1 w-32 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                    />
                  </label>
                  <label className="text-xs text-slate-600">
                    Eenheid
                    <select
                      value={circleUnit}
                      onChange={(e) => setCircleUnit(e.target.value as "m" | "km")}
                      className="mt-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="m">meter</option>
                      <option value="km">kilometer</option>
                    </select>
                  </label>
                  <div className="basis-full">
                    <div className="flex justify-between text-[10px] text-slate-400">
                      <span>min 10 m</span>
                      <span>max 25 km</span>
                    </div>
                    <input
                      type="range"
                      min={CIRCLE_MIN_M}
                      max={CIRCLE_MAX_M}
                      step={10}
                      value={circleRadiusM}
                      onChange={(e) => setCircleRadiusM(Number(e.target.value))}
                      className="w-full accent-blue-600"
                      aria-label="Straal van de cirkel"
                    />
                  </div>
                  <p className="basis-full text-xs text-slate-400">
                    Straal {formatRadius(circleRadiusM)} · diameter{" "}
                    {formatRadius(circleRadiusM * 2)} — sleep de schuifregelaar om de cirkel
                    groter/kleiner te maken.
                  </p>
                </div>
              </div>
            )}
            {mapVisible && (
              <>
                <div className="relative h-[340px]">
                  {/* Sluitknop óp de kaart — altijd bereikbaar, ook als de
                      kaart open is (rechtsonder, buiten de leaflet-controls) */}
                  <button
                    type="button"
                    onClick={() => setMapVisible(false)}
                    className="absolute bottom-2 right-2 z-[20] min-h-[40px] rounded-lg bg-white/95 px-3 py-2 text-xs font-semibold text-slate-700 shadow-md hover:bg-white"
                  >
                    ✕ Kaart sluiten
                  </button>
                  <TrackingMap
                    vehicles={[]}
                    onMapClick={onDrawClick}
                    drawPoints={
                      drawMode === "circle" ? (circleCenter ? [circleCenter] : []) : coords
                    }
                    drawCircle={
                      drawMode === "circle" && circleCenter
                        ? { center: circleCenter, radiusM: circleRadiusM }
                        : null
                    }
                  />
                </div>
                <p className="mt-2 text-xs text-slate-400">
                  Klik op de kaart om punten te tekenen. 🔴 = startpunt, 🔵 =
                  overige punten.
                </p>
              </>
            )}
          </div>

          {/* Opslaan-rij: sticky zodat de knop zichtbaar/klikbaar blijft
              ook wanneer de (hoge) tekenkaart open staat. Boven de mobiele
              bottom-nav (72px) gepositioneerd. */}
          <div className="sticky bottom-[72px] z-30 mt-4 lg:bottom-3">
            <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-200 bg-white/95 px-2 py-2 backdrop-blur">
              <button
                onClick={save}
                disabled={saving || effectiveCoords.length < 3 || !form.name.trim()}
                className="min-h-[40px] rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {saving ? "Bezig…" : "Opslaan"}
              </button>
              <button
                onClick={() => setShowForm(false)}
                className="min-h-[40px] rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50"
              >
                Annuleren
              </button>
              <span className="text-xs text-slate-400">
                {drawMode === "circle"
                  ? circleCenter
                    ? `◉ cirkel (straal ${formatRadius(circleRadiusM)})`
                    : "geen middelpunt"
                  : `${coords.length} punten getekend`}
              </span>
              {(coords.length > 0 || circleCenter) && (
                <button
                  type="button"
                  onClick={() => {
                    if (drawMode === "circle") {
                      setCircleCenter(null);
                      setCircleRadiusM(250);
                    } else {
                      setCoords([]);
                    }
                  }}
                  className="ml-2 text-xs text-blue-600 hover:underline"
                >
                  Wissen
                </button>
              )}
            </div>
            {!saving && (!form.name.trim() || effectiveCoords.length < 3) && (
              <p className="mt-2 text-xs text-amber-600">
                ⚠ Opslaan nog niet mogelijk:{" "}
                {!form.name.trim() && "vul een naam in"}
                {!form.name.trim() && effectiveCoords.length < 3 && " én "}
                {effectiveCoords.length < 3 &&
                  (drawMode === "circle"
                    ? `plaats het middelpunt op de kaart${
                        !mapVisible ? " — gebruik \u201c📍 Kaart tonen\u201d" : ""
                      }`
                    : `teken minimaal 3 punten op de kaart (nu ${coords.length})${
                        !mapVisible ? " — gebruik \u201c📍 Kaart tonen\u201d" : ""
                      }`)}
              </p>
            )}
          </div>
        </div>
      )}

      {/* Bekijk-modus */}
      {viewing && (
        <div className="mb-6 rounded-xl border border-slate-200 bg-white p-4 shadow-sm lg:p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span
                className="inline-block h-4 w-4 rounded"
                style={{ backgroundColor: viewing.color }}
              />
              <h2 className="font-semibold text-slate-900">{viewing.name}</h2>
            </div>
            <button
              onClick={() => setViewing(null)}
              className="text-sm text-slate-400 hover:text-slate-600"
            >
              ✕ Sluiten
            </button>
          </div>
          {viewing.description && (
            <p className="mb-3 text-sm text-slate-500">{viewing.description}</p>
          )}
          <div className="h-[340px]">
            <TrackingMap
              vehicles={[]}
              zones={[
                {
                  id: viewing.id,
                  name: viewing.name,
                  description: viewing.description,
                  color: viewing.color,
                  coordinates: parseCoords(viewing.coordinates),
                },
              ]}
            />
          </div>
        </div>
      )}

      {/* Geofence-lijst */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {fences.map((f) => (
          <div
            key={f.id}
            className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <div className="mb-2 flex items-center gap-2">
              <span
                className="inline-block h-4 w-4 rounded"
                style={{ backgroundColor: f.color }}
              />
              <h3 className="font-semibold text-slate-900">{f.name}</h3>
            </div>
            {f.description && (
              <p className="mb-2 text-sm text-slate-500">{f.description}</p>
            )}
            <p className="text-xs text-slate-400">
              {parseCoords(f.coordinates).length} punten ·{" "}
              {f.isActive ? "Actief" : "Inactief"}
            </p>
            <div className="mt-3 flex gap-2">
              <button
                onClick={() => setViewing(f)}
                className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-200"
              >
                Bekijken
              </button>
              {isAdmin && (
                <button
                  onClick={() => void deleteFence(f.id)}
                  className="rounded-lg bg-red-50 px-3 py-1.5 text-xs font-medium text-red-500 hover:bg-red-100"
                >
                  Verwijderen
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      {fences.length === 0 && (
        <p className="p-10 text-center text-sm text-slate-400">
          Nog geen geofences. Teken een zone op de kaart.
        </p>
      )}
    </div>
  );
}
