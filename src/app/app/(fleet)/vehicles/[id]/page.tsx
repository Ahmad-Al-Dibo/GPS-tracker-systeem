"use client";

// Voertuig-detailpagina — light theme, mockup-stijl
import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { apiRequest, jsonRequest } from "@/lib/http";
import dynamic from "next/dynamic";
import { DocumentList, FileUploader, useDocuments } from "@/components/upload";

const TrackingMap = dynamic(() => import("@/components/tracking-map"), {
  ssr: false,
  loading: () => <div className="h-[260px] animate-pulse rounded-lg bg-slate-100" />,
});
import { ErrorBanner } from "@/components/ui";
import {
  OPERATIONAL_STATUSES,
  OPERATIONAL_STATUS_LABELS,
} from "@/lib/vehicle-status";
import { formatDateTime } from "@/lib/format";

type VehicleDetail = {
  id: string;
  name: string;
  displayName: string;
  licensePlate: string | null;
  brand: string | null;
  vehicleType: string | null;
  color: string | null;
  yearOfBuild: number | null;
  chassisNumber: string | null;
  startingKm: number | null;
  currentKm: number | null;
  totalDistanceKm: number | null;
  vehicleGroup: string | null;
  description: string | null;
  notes: string | null;
  iconEmoji: string;
  isActive: boolean;
  operationalStatus: string;
  operationalStatusLabel?: string | null;
  apkExpiresAt?: string | null;
  fuelType?: string | null;
  trackerSerial: string | null;
  trackerBrand: string | null;
  trackerType: string | null;
  simCardNumber: string | null;
  trackerSource: string;
  latitude: number | null;
  longitude: number | null;
  speedMps: number | null;
  speedKmh: number | null;
  sampledAt: string | null;
  receivedAt: string;
  persons: { id: string; name: string; email: string | null; phone: string | null }[];
  devices: {
    id: string;
    imei: string;
    label: string | null;
    brand: string | null;
    model: string | null;
    status: string;
    connectionState: string;
    lastSeenAt: string | null;
    lastFixAt: string | null;
  }[];
  events: { id: string; ruleName: string; severity: string; status: string; startTime: string }[];
  tasks: { id: string; title: string; status: string; priority: string; assignee: string | null }[];
  status?: string;
};

type PersonOption = { id: string; name: string };

export default function VehicleDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = params.id as string;

  // Foto's + documenten (Phase 3): eerste foto = weergavefoto in de header.
  const { documents: photos, refresh: refreshPhotos } = useDocuments("vehicle", id, "photo");
  const { documents: attachments, refresh: refreshAttachments } = useDocuments("vehicle", id, "document");

  // GPS-historie voor de mini-kaart (Phase 4).
  const [trail, setTrail] = useState<[number, number][]>([]);

  const [vehicle, setVehicle] = useState<VehicleDetail | null>(null);
  const [persons, setPersons] = useState<PersonOption[]>([]);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Record<string, string | number | boolean | null>>({});
  const [error, setError] = useState<string | null>(null);
  const [linkPersonId, setLinkPersonId] = useState("");
  const [allDevices, setAllDevices] = useState<
    { id: string; imei: string; label: string | null; status: string; vehicleId: string | null }[]
  >([]);
  const [linkDeviceId, setLinkDeviceId] = useState("");
  const [deviceBusy, setDeviceBusy] = useState<string | null>(null);

  // Onderhouds-regels (feature 4.2).
  type MaintRow = {
    id: string;
    type: string;
    intervalKm: number | null;
    intervalDays: number | null;
    nextDueKm: number | null;
    nextDueAt: string | null;
    lastDoneAt: string | null;
    enabled: boolean;
    state: "ok" | "soon" | "overdue";
    remainingKm: number | null;
    remainingDays: number | null;
  };
  const [maint, setMaint] = useState<MaintRow[]>([]);
  const [maintForm, setMaintForm] = useState({ type: "", intervalKm: "", intervalDays: "" });
  const [maintBusy, setMaintBusy] = useState(false);

  const loadMaintenance = useCallback(async () => {
    const r = await apiRequest<{ schedules: MaintRow[] }>(`/api/vehicles/${id}/maintenance`);
    if (r.ok) setMaint(r.data.schedules);
  }, [id]);

  useEffect(() => {
    void loadMaintenance();
  }, [loadMaintenance]);

  const load = useCallback(async () => {
    // D12: gedeelde apiRequests i.p.v. ruwe fetch + json per rij.
    const [vRes, pRes, dRes] = await Promise.all([
      apiRequest<VehicleDetail>(`/api/vehicles/${id}`),
      apiRequest<{ persons: { id: string; name: string }[] }>("/api/persons"),
      apiRequest<{
        devices: { id: string; imei: string; label: string | null; status: string; vehicleId: string | null }[];
      }>("/api/devices"),
    ]);
    if (vRes.ok) {
      const d = vRes.data;
      setVehicle(d);
      setForm({
        displayName: d.displayName, licensePlate: d.licensePlate,
        brand: d.brand, vehicleType: d.vehicleType, color: d.color,
        yearOfBuild: d.yearOfBuild, chassisNumber: d.chassisNumber,
        startingKm: d.startingKm, vehicleGroup: d.vehicleGroup,
        notes: d.notes, iconEmoji: d.iconEmoji,
        description: d.description, isActive: d.isActive,
        apkExpiresAt: d.apkExpiresAt ?? null,
        fuelType: d.fuelType ?? null,
      });
    } else {
      router.push("/app/vehicles");
    }
    if (pRes.ok) {
      setPersons(pRes.data.persons.map((p) => ({ id: p.id, name: p.name })));
    }
    if (dRes.ok) {
      setAllDevices(
        dRes.data.devices.map((x) => ({
          id: x.id, imei: x.imei, label: x.label, status: x.status, vehicleId: x.vehicleId,
        }))
      );
    }
  }, [id, router]);

  useEffect(() => { void load(); }, [load]);

  // GPS-historie (trail) ophalen zodra de voertuignaam bekend is.
  useEffect(() => {
    let active = true;
    const sourceName = vehicle?.name;
    if (!sourceName) return;
    // D12: apiRequest vangt netfouten zelf (geen losse .catch nodig).
    void apiRequest<{ trail?: { latitude: number; longitude: number }[] }>(
      `/api/ingest/sources/${encodeURIComponent(sourceName)}?limit=200`
    ).then((r) => {
      if (active && r.ok && r.data.trail) {
        setTrail(r.data.trail.map((p) => [p.latitude, p.longitude] as [number, number]));
      }
    });
    return () => {
      active = false;
    };
  }, [vehicle?.name]);

  async function save() {
    setError(null);
    // D12: apiRequest + jsonRequest i.p.v. ruwe fetch.
    // APK-datum: date-input levert "YYYY-MM-DD", de API ISO — naar ISO.
    const apkRaw = String(form.apkExpiresAt ?? "");
    const r = await apiRequest(
      `/api/vehicles/${id}`,
      jsonRequest("PATCH", {
        ...form,
        apkExpiresAt: apkRaw
          ? new Date(apkRaw.length === 10 ? `${apkRaw}T00:00:00` : apkRaw).toISOString()
          : null,
        fuelType: form.fuelType || null,
      })
    );
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setEditing(false);
    void load();
  }

  /** Operationele status direct wijzigen (feature 4.1) — directe PATCH. */
  async function changeOperationalStatus(next: string) {
    const r = await apiRequest(
      `/api/vehicles/${id}`,
      jsonRequest("PATCH", { operationalStatus: next })
    );
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setError(null);
    setVehicle((v) =>
      v
        ? {
            ...v,
            operationalStatus: next,
            operationalStatusLabel:
              OPERATIONAL_STATUS_LABELS[
                next as keyof typeof OPERATIONAL_STATUS_LABELS
              ] ?? next,
          }
        : v
    );
  }

  // ── RDW-kentekenlookup (feature 4.13) — voorstel, nooit automatisch ──
  const [rdwBusy, setRdwBusy] = useState(false);
  const [rdwMsg, setRdwMsg] = useState<string | null>(null);

  async function fetchRdwFromKenteken() {
    const plate = String(form.licensePlate ?? vehicle?.licensePlate ?? "").trim();
    if (!plate) {
      setError("Vul eerst een kenteken in");
      return;
    }
    setRdwBusy(true);
    setRdwMsg(null);
    setError(null);
    const r = await apiRequest<{
      merk: string | null;
      type: string | null;
      kleur: string | null;
      apkExpiresAt: string | null;
      fuelType: string | null;
    }>(`/api/vehicles/rdw?kenteken=${encodeURIComponent(plate)}`);
    setRdwBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    // Voorstellen in het formulier — opslaan blijft handmatig.
    setForm((f) => ({
      ...f,
      brand: r.data.merk ?? String(f.brand ?? ""),
      vehicleType: r.data.type ?? String(f.vehicleType ?? ""),
      color: r.data.kleur ?? String(f.color ?? ""),
      apkExpiresAt: r.data.apkExpiresAt
        ? r.data.apkExpiresAt.slice(0, 10)
        : (f.apkExpiresAt as string | null),
      fuelType: r.data.fuelType ?? (f.fuelType as string | null),
    }));
    setRdwMsg(`✓ RDW: ${r.data.merk ?? "?"} ${r.data.type ?? ""} — controleer vóór opslaan`);
  }

  /** Onderhoudsregel toevoegen (feature 4.2). */
  async function addMaintenance() {
    if (!maintForm.type.trim()) {
      setError("Onderhoudstype is verplicht");
      return;
    }
    const intervalKm = maintForm.intervalKm ? Number(maintForm.intervalKm) : null;
    const intervalDays = maintForm.intervalDays ? Number(maintForm.intervalDays) : null;
    if (!intervalKm && !intervalDays) {
      setError("Vul een interval in (km en/of dagen)");
      return;
    }
    setMaintBusy(true);
    const r = await apiRequest(
      `/api/vehicles/${id}/maintenance`,
      jsonRequest("POST", { type: maintForm.type.trim(), intervalKm, intervalDays })
    );
    setMaintBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setError(null);
    setMaintForm({ type: "", intervalKm: "", intervalDays: "" });
    void loadMaintenance();
  }

  /** Beurt registreren: volgende vervaldatum vanaf nu/km-stand. */
  async function doneMaintenance(mid: string) {
    setMaintBusy(true);
    const r = await apiRequest(
      `/api/vehicles/${id}/maintenance/${mid}`,
      jsonRequest("PATCH", { done: true })
    );
    setMaintBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setError(null);
    void loadMaintenance();
  }

  async function removeMaintenance(mid: string) {
    if (!confirm("Onderhoudsregel verwijderen?")) return;
    const r = await apiRequest(`/api/vehicles/${id}/maintenance/${mid}`, {
      method: "DELETE",
    });
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setError(null);
    void loadMaintenance();
  }

  // Brandstof (feature 4.4).
  type FuelEntry = {
    id: string;
    liters: number;
    price: number | null;
    km: number;
    at: string;
    note: string | null;
    createdBy: string;
  };
  type FuelStats = {
    totalLiters: number;
    totalPrice: number;
    count: number;
    litersPer100Km: number | null;
    avgPricePerLiter: number | null;
    distanceKm: number | null;
  };
  const [fuel, setFuel] = useState<{ entries: FuelEntry[]; stats: FuelStats }>({
    entries: [],
    stats: {
      totalLiters: 0,
      totalPrice: 0,
      count: 0,
      litersPer100Km: null,
      avgPricePerLiter: null,
      distanceKm: null,
    },
  });
  const [fuelForm, setFuelForm] = useState({
    liters: "",
    price: "",
    km: "",
    at: new Date().toISOString().slice(0, 16),
    note: "",
  });
  const [fuelBusy, setFuelBusy] = useState(false);

  const loadFuel = useCallback(async () => {
    const r = await apiRequest<{ entries: FuelEntry[]; stats: FuelStats }>(
      `/api/vehicles/${id}/fuel`
    );
    if (r.ok) setFuel(r.data);
  }, [id]);

  useEffect(() => {
    void loadFuel();
  }, [loadFuel]);

  async function addFuel() {
    if (!fuelForm.liters || !fuelForm.km) {
      setError("Liters en km-stand zijn verplicht");
      return;
    }
    setFuelBusy(true);
    const r = await apiRequest(
      `/api/vehicles/${id}/fuel`,
      jsonRequest("POST", {
        liters: Number(fuelForm.liters),
        price: fuelForm.price ? Number(fuelForm.price) : null,
        km: Number(fuelForm.km),
        at: new Date(fuelForm.at).toISOString(),
        note: fuelForm.note.trim() || null,
      })
    );
    setFuelBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setError(null);
    setFuelForm({ ...fuelForm, liters: "", price: "", note: "" });
    void loadFuel();
  }

  async function removeFuel(fid: string) {
    if (!confirm("Tankbeurt verwijderen?")) return;
    const r = await apiRequest(`/api/vehicles/${id}/fuel/${fid}`, {
      method: "DELETE",
    });
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setError(null);
    void loadFuel();
  }

  // Ritten (feature 4.3).
  type TripRow = {
    id: string;
    startedAt: string;
    endedAt: string | null;
    durationS: number | null;
    distanceKm: number;
    maxSpeedKmh: number | null;
    status: string;
  };
  const [trips, setTrips] = useState<TripRow[]>([]);

  const loadTrips = useCallback(async () => {
    const r = await apiRequest<{ trips: TripRow[] }>(`/api/vehicles/${id}/trips?limit=10`);
    if (r.ok) setTrips(r.data.trips);
  }, [id]);

  useEffect(() => {
    void loadTrips();
  }, [loadTrips]);

  async function remove() {
    if (!confirm("Voertuig naar de prullenbak verplaatsen? GPS-geschiedenis blijft bewaard en je kunt herstellen.")) return;
    await apiRequest(`/api/vehicles/${id}`, { method: "DELETE" });
    router.push("/app/vehicles");
  }

  async function linkPerson() {
    if (!linkPersonId) return;
    await apiRequest("/api/vehicle-persons", jsonRequest("POST", { vehicleId: id, personId: linkPersonId }));
    setLinkPersonId("");
    void load();
  }

  async function unlinkPerson(personId: string) {
    await apiRequest(`/api/vehicle-persons?vehicleId=${id}&personId=${personId}`, { method: "DELETE" });
    void load();
  }

  async function linkDevice() {
    if (!linkDeviceId) return;
    setDeviceBusy(linkDeviceId);
    try {
      await apiRequest(
        `/api/devices/${linkDeviceId}`,
        jsonRequest("PATCH", { action: "assign", vehicleId: id })
      );
      setLinkDeviceId("");
      void load();
    } finally {
      setDeviceBusy(null);
    }
  }

  async function unlinkDevice(deviceId: string) {
    setDeviceBusy(deviceId);
    try {
      await apiRequest(
        `/api/devices/${deviceId}`,
        jsonRequest("PATCH", { action: "assign", vehicleId: null })
      );
      void load();
    } finally {
      setDeviceBusy(null);
    }
  }

  if (!vehicle) return <div className="p-6 text-slate-400">Laden…</div>;

  // Status van de API (lib/tracking-state); fallback op leeftijd.
  const isOnline =
    vehicle.status != null
      ? vehicle.status === "online" || vehicle.status === "recent"
      : Date.now() - new Date(vehicle.receivedAt).getTime() < 120_000;

  return (
    <div className="p-4 lg:p-6">
      <div className="mb-4 flex items-center justify-between">
        <button onClick={() => router.push("/app/vehicles")}
          className="flex items-center gap-1 text-sm text-slate-500 hover:text-slate-700">
          ← Voertuigen
        </button>
        <div className="flex gap-2">
          <button onClick={() => setEditing(!editing)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50">
            {editing ? "Annuleren" : "Bewerken"}
          </button>
          <button onClick={remove}
            className="rounded-lg bg-red-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-red-700">
            Verwijderen
          </button>
        </div>
      </div>

      <ErrorBanner>{error}</ErrorBanner>

      {/* Header */}
      <div className="mb-6 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center gap-4">
          {photos[0] ? (
            // eslint-disable-next-line @next/next/no-img-element -- auth-gated API-route
            <img
              src={photos[0].url}
              alt={vehicle.displayName}
              className="h-16 w-16 rounded-xl object-cover"
            />
          ) : (
            <span className="flex h-16 w-16 items-center justify-center rounded-xl bg-slate-100 text-3xl">
              {vehicle.iconEmoji}
            </span>
          )}
          <div>
            <h1 className="text-2xl font-bold text-slate-900">{vehicle.displayName}</h1>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              {vehicle.licensePlate && (
                <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-sm text-slate-700">
                  {vehicle.licensePlate}
                </span>
              )}
              <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                isOnline ? "bg-green-50 text-green-700" : "bg-slate-100 text-slate-500"
              }`}>
                <span className={`h-1.5 w-1.5 rounded-full ${isOnline ? "bg-green-500" : "bg-slate-400"}`} />
                {isOnline ? "Active" : "Offline"}
              </span>
              {/* Operationele status instellen (feature 4.1) */}
              <select
                value={vehicle.operationalStatus ?? "in_bedrijf"}
                onChange={(e) => void changeOperationalStatus(e.target.value)}
                aria-label="Operationele status"
                className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 focus:border-blue-500"
              >
                {OPERATIONAL_STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {OPERATIONAL_STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </div>
            <p className="mt-1 text-sm text-slate-500">
              {vehicle.brand} {vehicle.vehicleType}
              {vehicle.color && ` · ${vehicle.color}`}
              {vehicle.yearOfBuild && ` · ${vehicle.yearOfBuild}`}
            </p>
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Voertuiggegevens */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 font-semibold text-slate-900">Voertuiggegevens</h2>
          {editing ? (
            <div className="grid gap-3 sm:grid-cols-2">
              {[
                { key: "displayName", label: "Weergave-naam" },
                { key: "licensePlate", label: "Kenteken" },
                { key: "brand", label: "Merk" },
                { key: "vehicleType", label: "Type" },
                { key: "color", label: "Kleur" },
                { key: "chassisNumber", label: "Chassisnummer" },
              ].map((f) => (
                <label key={f.key} className="text-sm text-slate-700">
                  {f.label}
                  <input value={String(form[f.key] ?? "")}
                    onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
                  />
                </label>
              ))}
              <label className="text-sm text-slate-700">
                Bouwjaar
                <input type="number" value={String(form.yearOfBuild ?? "")}
                  onChange={(e) => setForm({ ...form, yearOfBuild: e.target.value ? Number(e.target.value) : null })}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
                />
              </label>
              <label className="text-sm text-slate-700">
                Start-km
                <input type="number" value={String(form.startingKm ?? "")}
                  onChange={(e) => setForm({ ...form, startingKm: e.target.value ? Number(e.target.value) : null })}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
                />
              </label>
              <label className="text-sm sm:col-span-2 text-slate-700">
                Beschrijving
                <textarea value={String(form.description ?? "")}
                  onChange={(e) => setForm({ ...form, description: e.target.value })}
                  rows={2}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
                />
              </label>
              <label className="text-sm text-slate-700">
                Icoon (emoji)
                <input value={String(form.iconEmoji ?? "")} maxLength={8}
                  onChange={(e) => setForm({ ...form, iconEmoji: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
                />
              </label>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox"
                  checked={form.isActive !== false}
                  onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                />
                Voertuig actief
              </label>
              <label className="text-sm sm:col-span-2 text-slate-700">
                Notities
                <textarea value={String(form.notes ?? "")}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  rows={2}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
                />
              </label>
              {/* RDW-lookup + velden (feature 4.13) */}
              <div className="sm:col-span-2 rounded-lg border border-blue-100 bg-blue-50 p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void fetchRdwFromKenteken()}
                    disabled={rdwBusy}
                    className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                  >
                    {rdwBusy ? "RDW raadplegen…" : "🔍 Gegevens ophalen bij kenteken"}
                  </button>
                  {rdwMsg && <span className="text-xs text-blue-800">{rdwMsg}</span>}
                </div>
                <div className="mt-2 grid gap-3 sm:grid-cols-2">
                  <label className="text-sm text-slate-700">
                    APK-vervaldatum
                    <input
                      type="date"
                      value={String(form.apkExpiresAt ?? "").slice(0, 10)}
                      onChange={(e) => setForm({ ...form, apkExpiresAt: e.target.value })}
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
                    />
                  </label>
                  <label className="text-sm text-slate-700">
                    Brandstof
                    <input
                      value={String(form.fuelType ?? "")}
                      onChange={(e) => setForm({ ...form, fuelType: e.target.value })}
                      placeholder="Benzine / Elektrisch / LPG"
                      className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm placeholder-slate-400 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
                    />
                  </label>
                </div>
              </div>
              <button onClick={save}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 sm:col-span-2">
                Opslaan
              </button>
            </div>
          ) : (
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
              {[
                ["Kenteken", vehicle.licensePlate],
                ["Merk", vehicle.brand],
                ["Type", vehicle.vehicleType],
                ["Kleur", vehicle.color],
                ["Bouwjaar", vehicle.yearOfBuild?.toString()],
                ["Chassisnummer", vehicle.chassisNumber],
                ["Start-km", vehicle.startingKm?.toLocaleString()],
                ["Huidige km", vehicle.currentKm?.toLocaleString()],
                ["Totaal afstand", vehicle.totalDistanceKm != null ? `${Math.round(vehicle.totalDistanceKm)} km` : null],
                ["Groep", vehicle.vehicleGroup],
                // RDW-velden (feature 4.13)
                [
                  "APK tot",
                  vehicle.apkExpiresAt
                    ? new Date(vehicle.apkExpiresAt).toLocaleDateString("nl-NL")
                    : null,
                ],
                ["Brandstof", vehicle.fuelType],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-slate-400">{label}</dt>
                  <dd className="font-medium text-slate-800">{value ?? "—"}</dd>
                </div>
              ))}
              {vehicle.notes && (
                <div className="col-span-2">
                  <dt className="text-xs text-slate-400">Notities</dt>
                  <dd className="text-slate-700">{vehicle.notes}</dd>
                </div>
              )}
            </dl>
          )}
        </div>

        {/* Tracker */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 font-semibold text-slate-900">GPS-tracker</h2>
          <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
            <div>
              <dt className="text-xs text-slate-400">Serienummer</dt>
              <dd className="font-mono text-xs text-slate-700">{vehicle.trackerSerial ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-400">Merk/Type</dt>
              <dd className="text-slate-700">{vehicle.trackerBrand ?? "—"} {vehicle.trackerType ? `/ ${vehicle.trackerType}` : ""}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-400">SIM</dt>
              <dd className="font-mono text-xs text-slate-700">{vehicle.simCardNumber ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-400">Bron</dt>
              <dd className="text-slate-700">{vehicle.trackerSource === "physical" ? "Fysiek apparaat" : "App"}</dd>
            </div>
            <div>
              <dt className="text-xs text-slate-400">Laatste positie</dt>
              <dd className="font-mono text-xs text-slate-700">
                {vehicle.latitude != null
                  ? `${vehicle.latitude.toFixed(5)}, ${vehicle.longitude?.toFixed(5)}`
                  : "—"}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-400">Snelheid</dt>
              <dd className="text-slate-700">
                {vehicle.speedKmh != null ? `${vehicle.speedKmh} km/u` : "—"}
              </dd>
            </div>
          </dl>
        </div>

        {/* Foto's & documenten (Phase 3) */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 font-semibold text-slate-900">Foto&apos;s &amp; documenten</h2>
          <div className="space-y-3">
            <FileUploader
              entityType="vehicle"
              entityId={id}
              label="📷 Voertuigfoto uploaden (JPEG, PNG of WebP)"
              accept="image/jpeg,image/png,image/webp"
              onUploaded={() => refreshPhotos()}
            />
            {photos.length > 0 && (
              <DocumentList documents={photos} onChanged={refreshPhotos} />
            )}
            <FileUploader
              entityType="vehicle"
              entityId={id}
              label="📄 Document uploaden (PDF)"
              accept="application/pdf"
              onUploaded={() => refreshAttachments()}
            />
            {attachments.length > 0 && (
              <DocumentList documents={attachments} onChanged={refreshAttachments} />
            )}
          </div>
        </div>

        {/* Locatie & GPS-historie (Phase 4) */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 font-semibold text-slate-900">Locatie &amp; GPS-historie</h2>
          {vehicle.latitude != null && vehicle.longitude != null ? (
            <div className="overflow-hidden rounded-lg border border-slate-100">
              <TrackingMap
                vehicles={[
                  {
                    id: vehicle.id,
                    name: vehicle.displayName,
                    iconEmoji: vehicle.iconEmoji,
                    latitude: vehicle.latitude,
                    longitude: vehicle.longitude,
                    speedKmh: vehicle.speedKmh ?? null,
                    heading: null,
                    moving: false,
                    status: "recent",
                    observedAt: new Date().toISOString(),
                  },
                ]}
                zones={[]}
                locations={[]}
                selectedId={vehicle.id}
                showNames
                showSpeed
              />
            </div>
          ) : (
            <p className="text-sm text-slate-400">
              Nog geen positie ontvangen — de tracker stuurt automatisch zodra er een GPS-fix is.
            </p>
          )}
          {trail.length > 1 && (
            <p className="mt-2 text-xs text-slate-400">
              Historie: {trail.length} punten zichtbaar op de kaart.
            </p>
          )}
        </div>

        {/* Taken (Phase 4) */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 font-semibold text-slate-900">Taken</h2>
          {vehicle.tasks.length > 0 ? (
            <ul className="space-y-2">
              {vehicle.tasks.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 px-3 py-2">
                  <div>
                    <p className="text-sm text-slate-800">{t.title}</p>
                    {t.assignee && <p className="text-xs text-slate-400">{t.assignee}</p>}
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className={`rounded-full px-2 py-0.5 text-[10px] ${
                      t.priority === "high" ? "bg-red-100 text-red-700"
                        : t.priority === "medium" ? "bg-amber-100 text-amber-700"
                        : "bg-slate-100 text-slate-600"
                    }`}>
                      {t.priority === "high" ? "Hoog" : t.priority === "medium" ? "Midden" : "Laag"}
                    </span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] ${
                      t.status === "done" ? "bg-emerald-100 text-emerald-700"
                        : t.status === "in_progress" ? "bg-blue-100 text-blue-700"
                        : "bg-slate-100 text-slate-600"
                    }`}>
                      {t.status === "done" ? "Klaar" : t.status === "in_progress" ? "Bezig" : "Open"}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-400">Geen taken voor dit voertuig.</p>
          )}
        </div>

        {/* Onderhoud (feature 4.2) */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 font-semibold text-slate-900">Onderhoud</h2>
          {maint.length > 0 ? (
            <ul className="space-y-2">
              {maint.map((m) => (
                <li
                  key={m.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-800">{m.type}</p>
                    <p className="text-xs text-slate-400">
                      {m.intervalKm != null && `elke ${Math.round(m.intervalKm)} km`}
                      {m.intervalKm != null && m.intervalDays != null && " · "}
                      {m.intervalDays != null && `elke ${m.intervalDays} dagen`}
                      {m.nextDueKm != null && ` · volgende op ${Math.round(m.nextDueKm)} km`}
                      {m.nextDueAt != null &&
                        ` · ${new Date(m.nextDueAt).toLocaleDateString("nl-NL")}`}
                      {m.state === "soon" && m.remainingKm != null &&
                        ` · nog ${m.remainingKm} km`}
                      {m.state === "soon" && m.remainingDays != null &&
                        m.remainingKm == null &&
                        ` · nog ${m.remainingDays} dagen`}
                      {m.lastDoneAt != null &&
                        ` · laatst gedaan ${new Date(m.lastDoneAt).toLocaleDateString("nl-NL")}`}
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${
                        m.state === "overdue"
                          ? "bg-red-100 text-red-700"
                          : m.state === "soon"
                            ? "bg-amber-100 text-amber-700"
                            : "bg-emerald-100 text-emerald-700"
                      }`}
                    >
                      {m.state === "overdue"
                        ? "Vervallen"
                        : m.state === "soon"
                          ? "Nadert"
                          : "Op tijd"}
                    </span>
                    <button
                      onClick={() => void doneMaintenance(m.id)}
                      disabled={maintBusy}
                      title="Beurt uitgevoerd"
                      className="rounded-md border border-slate-200 px-2 py-1 text-xs hover:bg-slate-50 disabled:opacity-50"
                    >
                      Gedaan
                    </button>
                    <button
                      onClick={() => void removeMaintenance(m.id)}
                      title="Regel verwijderen"
                      className="rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-500 hover:bg-slate-50"
                    >
                      ✕
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-3 text-sm text-slate-400">
              Nog geen onderhoudsregels — voeg er één toe (bijv. &quot;Olie vissen —
              elke 15.000 km&quot;).
            </p>
          )}

          {/* Nieuwe regel */}
          <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
            <label className="text-xs">
              <span className="mb-1 block text-slate-500">Type</span>
              <input
                value={maintForm.type}
                onChange={(e) => setMaintForm({ ...maintForm, type: e.target.value })}
                placeholder="bijv. Olie vissen"
                className="w-40 rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              />
            </label>
            <label className="text-xs">
              <span className="mb-1 block text-slate-500">Elke … km</span>
              <input
                type="number"
                min={1}
                value={maintForm.intervalKm}
                onChange={(e) => setMaintForm({ ...maintForm, intervalKm: e.target.value })}
                placeholder="15000"
                className="w-28 rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              />
            </label>
            <label className="text-xs">
              <span className="mb-1 block text-slate-500">Elke … dagen</span>
              <input
                type="number"
                min={1}
                value={maintForm.intervalDays}
                onChange={(e) => setMaintForm({ ...maintForm, intervalDays: e.target.value })}
                placeholder="365"
                className="w-28 rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              />
            </label>
            <button
              onClick={() => void addMaintenance()}
              disabled={maintBusy}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
            >
              + Regels
            </button>
          </div>
          <p className="mt-2 text-xs text-slate-400">
            De dagelijkse onderhoudsjob maakt bij &quot;nadert&quot; of
            &quot;vervallen&quot; automatisch een taak en melding — een keer per
            regel, tot je &quot;Gedaan&quot; drukt.
          </p>
        </div>

        {/* Brandstof (feature 4.4) */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 font-semibold text-slate-900">Brandstof</h2>

          {/* Statistiek */}
          <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-lg bg-slate-50 px-3 py-2">
              <p className="text-[11px] text-slate-400">Verbruik</p>
              <p className="text-sm font-semibold text-slate-800">
                {fuel.stats.litersPer100Km != null
                  ? `${fuel.stats.litersPer100Km} l/100km`
                  : "—"}
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 px-3 py-2">
              <p className="text-[11px] text-slate-400">Getankt</p>
              <p className="text-sm font-semibold text-slate-800">
                {fuel.stats.totalLiters} l
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 px-3 py-2">
              <p className="text-[11px] text-slate-400">Kosten</p>
              <p className="text-sm font-semibold text-slate-800">
                {fuel.stats.totalPrice > 0
                  ? `€ ${fuel.stats.totalPrice.toFixed(2)}`
                  : "—"}
              </p>
            </div>
            <div className="rounded-lg bg-slate-50 px-3 py-2">
              <p className="text-[11px] text-slate-400">€ per liter</p>
              <p className="text-sm font-semibold text-slate-800">
                {fuel.stats.avgPricePerLiter != null
                  ? `€ ${fuel.stats.avgPricePerLiter.toFixed(3)}`
                  : "—"}
              </p>
            </div>
          </div>

          {fuel.entries.length > 0 ? (
            <ul className="space-y-2">
              {fuel.entries.slice(0, 8).map((e) => (
                <li
                  key={e.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 px-3 py-2 text-sm"
                >
                  <div>
                    <span className="font-medium text-slate-800">
                      {e.liters} l
                    </span>
                    {e.price != null && (
                      <span className="text-slate-500">
                        {" "}
                        · € {e.price.toFixed(2)}
                      </span>
                    )}
                    <span className="text-slate-500"> · {e.km} km</span>
                    <p className="text-xs text-slate-400">
                      {new Date(e.at).toLocaleString("nl-NL")}
                      {e.note ? ` · ${e.note}` : ""} · {e.createdBy}
                    </p>
                  </div>
                  <button
                    onClick={() => void removeFuel(e.id)}
                    title="Verwijderen"
                    className="rounded-md border border-slate-200 px-2 py-1 text-xs text-slate-500 hover:bg-slate-50"
                  >
                    ✕
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-3 text-sm text-slate-400">
              Nog geen tankbeurten geregistreerd — vul er één in om verbruik en
              kosten te zien.
            </p>
          )}

          {/* Nieuwe tankbeurt */}
          <div className="mt-3 flex flex-wrap items-end gap-2 border-t border-slate-100 pt-3">
            <label className="text-xs">
              <span className="mb-1 block text-slate-500">Liters</span>
              <input
                type="number"
                min={0}
                step="0.01"
                value={fuelForm.liters}
                onChange={(e) => setFuelForm({ ...fuelForm, liters: e.target.value })}
                placeholder="45"
                className="w-24 rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              />
            </label>
            <label className="text-xs">
              <span className="mb-1 block text-slate-500">Prijs (€)</span>
              <input
                type="number"
                min={0}
                step="0.01"
                value={fuelForm.price}
                onChange={(e) => setFuelForm({ ...fuelForm, price: e.target.value })}
                placeholder="85,50"
                className="w-24 rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              />
            </label>
            <label className="text-xs">
              <span className="mb-1 block text-slate-500">Km-stand</span>
              <input
                type="number"
                min={0}
                value={fuelForm.km}
                onChange={(e) => setFuelForm({ ...fuelForm, km: e.target.value })}
                placeholder="115000"
                className="w-28 rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              />
            </label>
            <label className="text-xs">
              <span className="mb-1 block text-slate-500">Datum/tijd</span>
              <input
                type="datetime-local"
                value={fuelForm.at}
                onChange={(e) => setFuelForm({ ...fuelForm, at: e.target.value })}
                className="rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              />
            </label>
            <label className="text-xs sm:flex-1">
              <span className="mb-1 block text-slate-500">Notitie</span>
              <input
                value={fuelForm.note}
                onChange={(e) => setFuelForm({ ...fuelForm, note: e.target.value })}
                placeholder="bijv. Shell A12"
                className="w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
              />
            </label>
            <button
              onClick={() => void addFuel()}
              disabled={fuelBusy}
              className="rounded-lg bg-slate-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-slate-700 disabled:opacity-50"
            >
              + Tankbeurt
            </button>
          </div>
          <p className="mt-2 text-xs text-slate-400">
            Verbruik = getankte liters tussen de eerste en laatste beurt, gedeeld
            door de gereden afstand. Automatische brandstofmeting (IO) meldt een
            snelle daling zodra de brandstof-IO-ID op de Instellingen-pagina
            staat.
          </p>
        </div>

        {/* Ritten (feature 4.3) */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="font-semibold text-slate-900">Ritten</h2>
            <span className="text-xs text-slate-400">
              automatisch gedetecteerd · laatste {trips.length}
            </span>
          </div>
          {trips.length > 0 ? (
            <ul className="space-y-2">
              {trips.map((t) => (
                <li
                  key={t.id}
                  className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 px-3 py-2 text-sm"
                >
                  <div className="min-w-0">
                    <p className="text-slate-800">
                      {t.distanceKm} km
                      {t.durationS != null &&
                        ` · ${Math.max(1, Math.round(t.durationS / 60))} min`}
                      {t.maxSpeedKmh != null && ` · max ${t.maxSpeedKmh} km/u`}
                    </p>
                    <p className="text-xs text-slate-400">
                      {new Date(t.startedAt).toLocaleString("nl-NL")}
                      {t.endedAt &&
                        ` → ${new Date(t.endedAt).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" })}`}
                    </p>
                  </div>
                  <span
                    className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                      t.status === "afgerond"
                        ? "bg-emerald-100 text-emerald-700"
                        : "bg-blue-100 text-blue-700"
                    }`}
                  >
                    {t.status === "afgerond" ? "Afgerond" : "Rijdt nog"}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-slate-400">
              Nog geen ritten gedetecteerd — ritten starten automatisch zodra dit
              voertuig gaat rijden (de job loopt elke minuut).
            </p>
          )}
        </div>

        {/* Gekoppelde hardware-apparaten (US-12) */}
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 bg-gradient-to-r from-blue-50 via-indigo-50/60 to-transparent px-5 py-4">
            <h2 className="font-semibold text-slate-900">
              Gekoppelde apparaten {vehicle.devices.length > 0 && (
                <span className="ml-1 rounded-full bg-blue-100 px-2 py-0.5 text-xs font-medium text-blue-700">
                  {vehicle.devices.length}
                </span>
              )}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              GPS-hardware die aan dit voertuig is toegewezen. Koppel, vervang of ontkoppel apparaten hieronder.
            </p>
          </div>

          <div className="p-5">
            {vehicle.devices.length === 0 ? (
              <p className="mb-4 text-sm text-slate-400">
                Nog geen hardware-apparaten gekoppeld. Selecteer hieronder een geregistreerd apparaat, of voeg er
                een toe via <a href="/app/devices" className="font-medium text-blue-600 hover:underline">Apparaten</a>.
              </p>
            ) : (
              <ul className="mb-4 space-y-2">
                {vehicle.devices.map((d) => (
                  <li
                    key={d.id}
                    className="group flex flex-col gap-2.5 rounded-lg border border-slate-100 bg-white px-3.5 py-2.5 transition-shadow hover:shadow-md sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="flex items-center gap-3">
                      <span className="relative flex h-2.5 w-2.5 flex-none">
                        {d.connectionState === "online" && (
                          <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                        )}
                        <span
                          className="relative inline-flex h-2.5 w-2.5 rounded-full"
                          style={{
                            backgroundColor:
                              d.connectionState === "online" ? "#16a34a"
                              : d.connectionState === "stale" ? "#d97706"
                              : "#64748b",
                          }}
                        />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-slate-800">{d.label ?? d.imei}</p>
                        <p className="truncate font-mono text-xs text-slate-400">IMEI {d.imei}</p>
                      </div>
                    </div>
                    <div className="flex items-center justify-between gap-3 sm:justify-end">
                      <div className="text-left sm:text-right">
                        <p className="text-xs font-medium"
                           style={{
                             color:
                               d.connectionState === "online" ? "#16a34a"
                               : d.connectionState === "stale" ? "#d97706"
                               : "#64748b",
                           }}>
                          {d.connectionState === "online" ? "Online"
                            : d.connectionState === "stale" ? "Verbinding verouderd"
                            : d.connectionState === "revoked" ? "Ingetrokken"
                            : d.connectionState === "never_connected" ? "Nooit verbonden"
                            : "Offline"}
                        </p>
                        <p className="text-xs text-slate-400">
                          {d.lastSeenAt ? `Laatst ${new Date(d.lastSeenAt).toLocaleString("nl-NL")}` : "Nog geen data"}
                        </p>
                      </div>
                      <button
                        onClick={() => void unlinkDevice(d.id)}
                        disabled={deviceBusy === d.id}
                        className="min-h-[38px] flex-none rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50 sm:opacity-0 sm:group-hover:opacity-100"
                      >
                        {deviceBusy === d.id ? "..." : "Ontkoppelen"}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}

            {/* Koppel een apparaat (US-06/US-12) */}
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-dashed border-blue-200 bg-blue-50/40 px-3.5 py-3">
              <span className="text-sm font-medium text-slate-700">Apparaat koppelen:</span>
              <select
                value={linkDeviceId}
                onChange={(e) => setLinkDeviceId(e.target.value)}
                className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm"
              >
                <option value="">— Selecteer een geregistreerd apparaat —</option>
                {allDevices
                  .filter((d) => d.status !== "revoked" && d.vehicleId !== id)
                  .map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.label ?? d.imei} (IMEI {d.imei})
                      {d.vehicleId ? " — nu aan ander voertuig" : ""}
                    </option>
                  ))}
              </select>
              <button
                onClick={() => void linkDevice()}
                disabled={!linkDeviceId || deviceBusy === linkDeviceId}
                className="rounded-lg bg-gradient-to-r from-blue-600 to-indigo-600 px-4 py-1.5 text-sm font-semibold text-white shadow-sm transition hover:from-blue-700 hover:to-indigo-700 hover:shadow-md disabled:opacity-50"
              >
                {deviceBusy === linkDeviceId ? "Koppelen..." : "Koppelen"}
              </button>
              <span className="w-full text-xs text-slate-500">
                Staat je apparaat er niet bij? Registreer het eerst bij{" "}
                <a href="/app/devices" className="font-medium text-blue-600 hover:underline">Apparaten</a>.
              </span>
            </div>
          </div>
        </div>

        {/* Gekoppelde personen */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 font-semibold text-slate-900">
            Gekoppelde personen {vehicle.persons.length > 0 && `(${vehicle.persons.length})`}
          </h2>
          {vehicle.persons.length === 0 ? (
            <p className="text-sm text-slate-400">Geen personen gekoppeld.</p>
          ) : (
            <ul className="mb-3 space-y-2">
              {vehicle.persons.map((p) => (
                <li key={p.id} className="flex items-center justify-between rounded-lg border border-slate-100 bg-slate-50 px-3 py-2.5">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-100 text-sm text-blue-600">
                      {p.name.charAt(0).toUpperCase()}
                    </span>
                    <div>
                      <p className="text-sm font-medium text-slate-800">{p.name}</p>
                      <p className="text-xs text-slate-400">{p.email ?? p.phone ?? ""}</p>
                    </div>
                  </div>
                  <button onClick={() => void unlinkPerson(p.id)}
                    className="text-xs font-medium text-red-500 hover:text-red-600">
                    Ontkoppelen
                  </button>
                </li>
              ))}
            </ul>
          )}
          <div className="flex gap-2">
            <select value={linkPersonId} onChange={(e) => setLinkPersonId(e.target.value)}
              className="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-blue-500 focus:ring-1 focus:ring-blue-100">
              <option value="">Persoon toevoegen…</option>
              {persons.filter((p) => !vehicle.persons.some((vp) => vp.id === p.id)).map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
            <button onClick={linkPerson} disabled={!linkPersonId}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
              Koppelen
            </button>
          </div>
        </div>

        {/* Recent events */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="mb-3 font-semibold text-slate-900">Recente events</h2>
          {vehicle.events.length === 0 ? (
            <p className="text-sm text-slate-400">Geen events.</p>
          ) : (
            <ul className="space-y-2">
              {vehicle.events.map((e) => (
                <li key={e.id} className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2.5 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-medium text-slate-800">{e.ruleName}</span>
                    <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                      e.severity === "critical" ? "bg-red-50 text-red-600"
                        : e.severity === "warning" ? "bg-amber-50 text-amber-600"
                        : "bg-blue-50 text-blue-600"
                    }`}>
                      {e.status}
                    </span>
                  </div>
                  <p className="mt-0.5 text-xs text-slate-400">
                    {formatDateTime(e.startTime)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  );
}
