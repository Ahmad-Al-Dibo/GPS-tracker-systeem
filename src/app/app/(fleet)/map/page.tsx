"use client";

// Live Kaart-pagina — met browser-locatie delen, geofences, locaties en filters
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import MapFilterControl from "@/components/map-filters";
import { useMapFilters, applyLocationFilters } from "@/lib/map-filters";
import { toMapVehicles } from "@/lib/map-data";
import { useIngestSources, useMapLayers } from "@/lib/use-map-data";
import { apiRequest, jsonRequest } from "@/lib/http";
import { HistoryPanel } from "@/components/history-panel";
import type { SelectionMarker } from "@/components/tracking-map";

const TrackingMap = dynamic(() => import("@/components/tracking-map"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center bg-gradient-to-br from-blue-50 to-slate-100 text-slate-500">
      Kaart laden…
    </div>
  ),
});

export default function LiveMapPage() {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [followId, setFollowId] = useState<string | null>(null);
  const [trail, setTrail] = useState<[number, number][] | null>(null);
  // Voertuigenlijst als menu op kleine schermen (☰-knop in de header);
  // op lg+ staat de lijst altijd als vaste kolom links.
  const [listOpen, setListOpen] = useState(false);

  // Gedeelde polling-hooks (voertuigen 5s, lagen 30s — zelfde cadans als voorheen)
  const { sources, error: sourcesError } = useIngestSources(5000);
  const { zones, locations: layerLocations, error: layersError } = useMapLayers(30_000);

  // Kaartfilters (pagina-scoped; standaard geen verlopen locaties)
  const { state: filterState, visible, toggle } = useMapFilters(
    { locationsExpired: false },
    {
      vehicles: true,
      zones: true,
      locationsPermanent: true,
      locationsTemporary: true,
      locationsExpired: true,
    }
  );

  // ── Browser-locatie delen ──
  // username via ref i.p.v. state: de watch-callback moet de actuele waarde
  // zien, ook als /api/me ná het starten van delen resolve't.
  const usernameRef = useRef("gebruiker");
  const [sharing, setSharing] = useState(false);
  const [shareStatus, setShareStatus] = useState("");
  const watchIdRef = useRef<number | null>(null);
  // Beschermt tegen dubbel-klikken vóórdat watchPosition actief is (de
  // vorige check op watchIdRef kwam pas ná een await — twee starts).
  const shareStartingRef = useRef(false);
  const shareKeyRef = useRef<string | null>(null);

  useEffect(() => {
    // D12: apiRequest vangt netfouten zelf (geen .catch nodig).
    void apiRequest<{ username?: string }>("/api/me").then((r) => {
      if (r.ok && r.data.username) usernameRef.current = r.data.username;
    });
  }, []);

  // Zorg dat er een API-key is voor het delen (eenmalig aanmaken, in browser bewaard)
  const ensureShareKey = useCallback(async (): Promise<string> => {
    if (shareKeyRef.current) return shareKeyRef.current;
    const stored = typeof window !== "undefined"
      ? localStorage.getItem("gps_browser_share_key")
      : null;
    if (stored) {
      shareKeyRef.current = stored;
      return stored;
    }
    // D12: apiRequest + jsonRequest; netfout → "Netwerkfout" i.p.v. rauwe
    // fetch-foutmelding, HTTP-fout → bericht van de server.
    const r = await apiRequest<{ apiKey?: string }>(
      "/api/keys",
      jsonRequest("POST", { label: "Browser-locatie (kaart)" })
    );
    if (!r.ok || !r.data.apiKey) {
      throw new Error(r.ok ? "Geen API-key in response" : r.error);
    }
    localStorage.setItem("gps_browser_share_key", r.data.apiKey);
    shareKeyRef.current = r.data.apiKey;
    return r.data.apiKey;
  }, []);

  const startShare = useCallback(async () => {
    if (!navigator.geolocation) {
      setShareStatus("Browser ondersteunt locatie niet");
      return;
    }
    if (shareStartingRef.current || watchIdRef.current != null) return;
    shareStartingRef.current = true;
    let key: string;
    try {
      key = await ensureShareKey();
    } catch (err) {
      setShareStatus(err instanceof Error ? err.message : "Key aanmaken mislukt");
      shareStartingRef.current = false;
      return;
    }
    setSharing(true);
    setShareStatus("Wachten op GPS…");

    // username via ref: de watch-callback blijft anders hangen op de
    // "gebruiker"-fallback als /api/me later resolve't.
    watchIdRef.current = navigator.geolocation.watchPosition(
      async (p) => {
        const body = JSON.stringify({
          name: `browser-${usernameRef.current}`,
          latitude: p.coords.latitude,
          longitude: p.coords.longitude,
          accuracyMeters: p.coords.accuracy ?? null,
          speedMps: p.coords.speed ?? null,
          sampledAt: p.timestamp,
        });
        try {
          // D12: apiRequest; melding onderscheidt HTTP-fout vs netwerkfout
          // (zelfde teksten als voorheen).
          const r = await apiRequest("/api/ingest", {
            method: "POST",
            headers: { "Content-Type": "application/json", "X-API-Key": key },
            body,
          });
          setShareStatus(
            r.ok
              ? `Deelt locatie — laatst ${new Date().toLocaleTimeString("nl-NL")}`
              : r.status != null
                ? `Versturen mislukt (${r.status})`
                : "Netwerkfout bij versturen"
          );
        } catch {
          setShareStatus("Netwerkfout bij versturen");
        }
      },
      (err) => {
        setShareStatus(`GPS-fout: ${err.message} — sta locatietoegang toe`);
      },
      { enableHighAccuracy: true, maximumAge: 5_000, timeout: 15_000 }
    );
    shareStartingRef.current = false;
  }, [ensureShareKey]);

  const stopShare = useCallback(() => {
    if (watchIdRef.current != null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    setSharing(false);
    setShareStatus("Delen gestopt");
  }, []);

  // Opruimen bij verlaten pagina
  useEffect(() => {
    return () => {
      if (watchIdRef.current != null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
    };
  }, []);

  const visibleLocations = useMemo(
    () => applyLocationFilters(layerLocations, visible),
    [layerLocations, visible]
  );

  /** Kaartselectie opslaan → open Locaties-module met vooraf ingevulde selectie. */
  const onSaveSelection = useCallback(
    (sel: SelectionMarker) => {
      const params = new URLSearchParams({
        selLat: String(sel.pos[0]),
        selLon: String(sel.pos[1]),
        selLabel: sel.label,
      });
      router.push(`/app/locations?${params}`);
    },
    [router]
  );

  // Trail (route) wordt geladen door het HistoryPanel bij selectie — zie
  // onTrail hieronder; hier alleen de selectie zelf.
  const selectSource = useCallback((id: string) => {
    setSelectedId(id);
    // Kleine schermen: lijst sluiten na selectie zodat de kaart met het
    // geselecteerde voertuig meteen zichtbaar is.
    setListOpen(false);
  }, []);

  const mapVehicles = useMemo(() => toMapVehicles(sources), [sources]);
  const selectedSource = useMemo(
    () => sources.find((s) => s.id === selectedId) ?? null,
    [sources, selectedId]
  );
  const error = sourcesError ?? layersError;

  return (
    <div className="flex h-full flex-col lg:h-[calc(100dvh-64px)] lg:overflow-hidden">
      {/* Header met gradient — stapelt netjes op mobiel */}
      <div className="flex flex-col gap-3 border-b border-blue-100 bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 px-4 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6">
        <div>
          <h1 className="text-lg font-bold text-white drop-shadow-sm sm:text-xl">Live Kaart</h1>
          <p className="text-xs text-blue-100 sm:text-sm">
            {sources.length} voertuigen · {sources.filter((s) => s.moving).length} bewegend
          </p>
          {error && (
            <p className="mt-1 rounded bg-white/20 px-2 py-0.5 text-xs text-white">
              {error} — bijgewerkt op laatste succesvolle load.
            </p>
          )}
        </div>
        <div className="flex flex-row flex-wrap items-center gap-2">
          {/* Menu-lijst (alleen < lg): opent/sluit de voertuigenlijst */}
          <button
            type="button"
            aria-expanded={listOpen}
            aria-label={listOpen ? "Voertuigenlijst sluiten" : "Voertuigenlijst openen"}
            onClick={() => setListOpen((o) => !o)}
            className="flex min-h-[42px] items-center justify-center gap-2 rounded-lg bg-white px-4 py-2.5 text-sm font-semibold text-blue-700 shadow-sm transition hover:bg-blue-50 lg:hidden"
          >
            <span aria-hidden="true" className="flex flex-col gap-[3px]">
              <span className="block h-0.5 w-4 rounded-full bg-blue-700" />
              <span className="block h-0.5 w-4 rounded-full bg-blue-700" />
              <span className="block h-0.5 w-4 rounded-full bg-blue-700" />
            </span>
            {listOpen ? "Sluiten" : "Voertuigen"}
          </button>
          <button
            onClick={() => (sharing ? stopShare() : void startShare())}
            className={`flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-lg px-4 py-2.5 text-sm font-semibold shadow-sm transition sm:flex-none ${
              sharing
                ? "bg-red-500 text-white hover:bg-red-600"
                : "bg-white text-blue-700 hover:bg-blue-50"
            }`}
          >
            {sharing ? "■ Stop delen" : "◎ Deel mijn locatie"}
          </button>
          {shareStatus && (
            <p className="w-full rounded-lg bg-white/15 px-2.5 py-1.5 text-xs text-white backdrop-blur-sm sm:w-auto">{shareStatus}</p>
          )}
        </div>
      </div>

      {/* Mobiel: kaart eerst (vaste hoogte), lijst als ☰-drawer. Desktop: lijst links, kaart rechts. */}
      {listOpen && (
        <div
          className="fixed inset-0 z-[105] bg-black/50 lg:hidden"
          onClick={() => setListOpen(false)}
          aria-hidden="true"
        />
      )}
      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[320px_1fr] lg:grid-rows-[minmax(0,1fr)]">
        {/* Voertuigenlijst — vast kolom op lg+; drawer op kleinere schermen */}
        <aside
          className={`order-2 min-h-0 overflow-y-auto border-slate-200 bg-white p-3 lg:order-1 lg:block lg:max-h-none lg:border-b-0 lg:border-r ${
            listOpen
              ? "fixed inset-y-0 left-0 z-[110] block w-[86vw] max-w-[340px] border-r shadow-2xl lg:static lg:z-auto lg:w-auto lg:max-w-none lg:shadow-none"
              : "hidden max-h-[38vh] border-b"
          }`}
        >
          <div className="mb-2 flex items-center justify-between lg:hidden">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              Voertuigen
            </p>
            <button
              type="button"
              aria-label="Lijst sluiten"
              onClick={() => setListOpen(false)}
              className="rounded-lg border border-slate-200 px-2.5 py-1 text-sm text-slate-600 hover:bg-slate-50"
            >
              ✕
            </button>
          </div>
          <ul className="flex flex-col gap-2">
            {sources.map((s) => (
              <li
                key={s.id}
                className={`cursor-pointer overflow-hidden rounded-xl border bg-white shadow-sm transition-all duration-200 hover:-translate-y-0.5 hover:shadow-md ${
                  selectedId === s.id
                    ? "border-blue-400 ring-2 ring-blue-100"
                    : "border-slate-200 hover:border-blue-200"
                }`}
                onClick={() => void selectSource(s.id)}
              >
                <div
                  className="h-1"
                  style={{
                    background:
                      s.status === "fresh"
                        ? "linear-gradient(90deg, #16a34a, #4ade80)"
                        : s.status === "stale"
                          ? "linear-gradient(90deg, #d97706, #fbbf24)"
                          : "linear-gradient(90deg, #cbd5e1, #e2e8f0)",
                  }}
                />
                <div className="p-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span className="flex h-8 w-8 flex-none items-center justify-center rounded-lg bg-gradient-to-br from-blue-50 to-indigo-100 text-lg">
                        {s.iconEmoji}
                      </span>
                      <span className="truncate font-medium text-slate-800">{s.displayName}</span>
                    </div>
                    <span
                      className={`flex-none rounded-full px-2 py-0.5 text-xs font-medium ${
                        s.status === "fresh"
                          ? "bg-emerald-100 text-emerald-700"
                          : s.status === "stale"
                            ? "bg-amber-100 text-amber-700"
                            : "bg-slate-100 text-slate-600"
                      }`}
                    >
                      {s.status === "fresh" ? "Online" : s.status === "stale" ? "Verouderd" : "Offline"}
                    </span>
                  </div>
                  {s.speedKmh != null ? (
                    <p className="mt-1.5 text-xs text-slate-500">
                      {s.moving ? "▸" : "▪"} {s.speedKmh} km/u
                    </p>
                  ) : s.lastSpeedKmh != null ? (
                    <p className="mt-1.5 text-xs text-slate-400">
                      laatst bekend: {s.lastSpeedKmh} km/u
                    </p>
                  ) : null}
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setFollowId((p) => (p === s.id ? null : s.id));
                    }}
                    className={`mt-2 w-full rounded-lg px-2.5 py-2 text-xs font-semibold transition ${
                      followId === s.id
                        ? "bg-gradient-to-r from-emerald-500 to-green-600 text-white shadow-sm"
                        : "border border-slate-200 bg-white text-slate-600 hover:border-blue-200 hover:bg-blue-50 hover:text-blue-700"
                    }`}
                  >
                    {followId === s.id ? "◉ Volgt" : "○ Volgen"}
                  </button>
                </div>
              </li>
            ))}
            {sources.length === 0 && (
              <li className="rounded-xl border border-dashed border-slate-300 bg-white/60 p-6 text-center text-sm text-slate-400">
                Geen voertuigen met positie.
              </li>
            )}
          </ul>

          {/* Geschiedenis-/routepaneel (uitgebreide details bij selectie) */}
          {selectedSource && (
            <div className="mt-3 border-t border-slate-200 pt-3">
              <HistoryPanel
                sourceId={selectedSource.id}
                sourceName={selectedSource.name}
                vehicleName={selectedSource.displayName || selectedSource.name}
                onTrail={setTrail}
              />
            </div>
          )}
        </aside>

        {/* Kaart — gegarandeerde hoogte op mobiel, vult desktop */}
        <section className="relative order-1 h-[55vh] min-h-[320px] lg:order-2 lg:h-auto lg:min-h-0">
          <TrackingMap
            vehicles={visible.vehicles ? mapVehicles : []}
            zones={visible.zones ? zones : []}
            locations={visibleLocations}
            selectedId={selectedId}
            followId={followId}
            trail={trail ?? undefined}
            onSelect={(id) => void selectSource(id)}
            onMapClick={() => setFollowId(null)}
            onSaveSelection={onSaveSelection}
            onSaveAsLocation={onSaveSelection}
            showLegend
          />
          <MapFilterControl
            state={filterState}
            available={{
              vehicles: true,
              zones: true,
              locationsPermanent: true,
              locationsTemporary: true,
              locationsExpired: true,
            }}
            onToggle={toggle}
          />
        </section>
      </div>
    </div>
  );
}
