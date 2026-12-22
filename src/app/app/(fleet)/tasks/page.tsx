"use client";

// Taken-pagina — toewijzen aan persoon en/of voertuig
import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { ErrorBanner } from "@/components/ui";
import { Modal } from "@/components/modal";
import { apiRequest, jsonRequest } from "@/lib/http";
import type { MapLocation } from "@/components/tracking-map";

const TrackingMap = dynamic(() => import("@/components/tracking-map"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center bg-slate-100 text-sm text-slate-400">
      Kaart laden…
    </div>
  ),
});

type TaskValidation = {
  id: string;
  enabled: boolean;
  atTime: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  geocodeStatus: string;
  geocodeLabel: string | null;
  message: string | null;
  radiusM: number;
  lastResult: string | null;
};

type Task = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  dueDate: string | null;
  vehicle: { id: string; displayName: string; iconEmoji: string } | null;
  assignee: { username: string } | null;
  creator: { username: string };
  createdAt: string;
  validations: TaskValidation[];
};

type VehicleOption = {
  id: string;
  displayName: string;
  iconEmoji: string;
  licensePlate: string | null;
  persons: { id: string; name: string }[];
};

type PersonOption = { id: string; name: string };

const statusColor: Record<string, string> = {
  open: "bg-blue-50 text-blue-600",
  in_progress: "bg-amber-50 text-amber-600",
  overdue: "bg-red-50 text-red-600",
  done: "bg-green-50 text-green-600",
  cancelled: "bg-slate-100 text-slate-500",
};
const statusLabel: Record<string, string> = {
  open: "Open",
  in_progress: "In uitvoering",
  overdue: "Te laat",
  done: "Klaar",
  cancelled: "Geannuleerd",
};
const prioColor: Record<string, string> = {
  low: "bg-slate-100 text-slate-500",
  medium: "bg-blue-50 text-blue-600",
  high: "bg-amber-50 text-amber-600",
  urgent: "bg-red-50 text-red-600",
};
const prioLabel: Record<string, string> = {
  low: "Laag",
  medium: "Middel",
  high: "Hoog",
  urgent: "Urgent",
};

export default function TasksPage() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [vehicles, setVehicles] = useState<VehicleOption[]>([]);
  const [persons, setPersons] = useState<PersonOption[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Formulier-state
  const [form, setForm] = useState({
    title: "",
    description: "",
    priority: "medium",
    dueDate: "",
    vehicleId: "",
    assigneeId: "",
  });
  // Personen gekoppeld aan geselecteerd voertuig
  const [vehiclePersons, setVehiclePersons] = useState<PersonOption[]>([]);
  // Of de gebruiker expliciet "geen persoon" heeft gekozen
  const [noPerson, setNoPerson] = useState(false);
  // Validatie-blok (situatie: auto moet op locatie zijn, anders melding)
  const [validation, setValidation] = useState({
    enabled: false,
    atTime: "",
    address: "",
    latitude: null as number | null,
    longitude: null as number | null,
    geocodeStatus: "none" as "none" | "pending" | "valid" | "invalid",
    geocodeLabel: "",
    message: "",
    radiusM: 150,
  });
  const geoSeqRef = useRef(0);
  const [showMap, setShowMap] = useState(false);

  const load = useCallback(async () => {
    const params = statusFilter ? `?status=${statusFilter}` : "";
    // D12: drie gedeelde apiRequests i.p.v. ruwe fetch + json per rij.
    const [tasksRes, vehiclesRes, personsRes] = await Promise.all([
      apiRequest<{ tasks: Task[] }>(`/api/tasks${params}`),
      apiRequest<{ vehicles: VehicleOption[] }>("/api/vehicles"),
      apiRequest<{ persons: PersonOption[] }>("/api/persons"),
    ]);
    if (tasksRes.ok) setTasks(tasksRes.data.tasks);
    if (vehiclesRes.ok) setVehicles(vehiclesRes.data.vehicles);
    if (personsRes.ok) setPersons(personsRes.data.persons);
  }, [statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  // Wanneer voertuig wordt geselecteerd: gekoppelde personen ophalen
  useEffect(() => {
    if (!form.vehicleId) {
      setVehiclePersons([]);
      return;
    }
    const vehicle = vehicles.find((v) => v.id === form.vehicleId);
    setVehiclePersons(vehicle?.persons ?? []);
    // Reset persoon-selectie bij voertuig-wissel
    setForm((f) => ({ ...f, assigneeId: "" }));
    setNoPerson(false);
  }, [form.vehicleId, vehicles]);

  // Adres automatisch geocoderen (debounced) — direct geldig/ongeldig-melding
  useEffect(() => {
    if (!validation.enabled) return;
    const addr = validation.address.trim();
    if (addr.length < 5) {
      setValidation((v) =>
        v.geocodeStatus === "none" && !v.geocodeLabel
          ? v
          : { ...v, geocodeStatus: "none", geocodeLabel: "", latitude: null, longitude: null }
      );
      return;
    }
    const seq = ++geoSeqRef.current;
    const timer = setTimeout(async () => {
      setValidation((v) => ({ ...v, geocodeStatus: "pending" }));
      // D12: apiRequest vangt netwerkfouten zelf → invalid i.p.v. exceptie.
      const r = await apiRequest<{ results?: { latitude: number; longitude: number; label?: string }[] }>(
        `/api/geocode?q=${encodeURIComponent(addr)}`
      );
      if (seq !== geoSeqRef.current) return;
      const first = r.ok && Array.isArray(r.data.results) && r.data.results.length > 0 ? r.data.results[0] : null;
      if (first && typeof first.latitude === "number" && typeof first.longitude === "number") {
        setValidation((v) => ({
          ...v,
          geocodeStatus: "valid",
          geocodeLabel: typeof first.label === "string" ? first.label : addr,
          latitude: first.latitude,
          longitude: first.longitude,
        }));
      } else {
        setValidation((v) => ({
          ...v,
          geocodeStatus: "invalid",
          geocodeLabel: "",
          latitude: null,
          longitude: null,
        }));
      }
    }, 600);
    return () => clearTimeout(timer);
  }, [validation.enabled, validation.address]);

  async function createTask() {
    setError(null);
    // Validatie-eisen
    if (validation.enabled) {
      if (!form.vehicleId) {
        setError("Kies een voertuig voor de locatievalidatie");
        return;
      }
      if (!validation.atTime) {
        setError("Vul een controletijd in voor de validatie");
        return;
      }
      if (!validation.address.trim()) {
        setError("Vul een locatie in voor de validatie");
        return;
      }
      if (
        validation.geocodeStatus !== "valid" ||
        validation.latitude == null ||
        validation.longitude == null
      ) {
        setError("De locatie is (nog) niet geldig gecodeerd — wacht op de indicatie of corrigeer het adres");
        return;
      }
    }
    try {
      // D12: apiRequest + jsonRequest i.p.v. ruwe fetch.
      const r = await apiRequest(
        "/api/tasks",
        jsonRequest("POST", {
          title: form.title.trim(),
          description: form.description.trim() || null,
          priority: form.priority,
          dueDate: form.dueDate || null,
          vehicleId: form.vehicleId || null,
          assigneeId: noPerson ? null : form.assigneeId || null,
          validation: validation.enabled
            ? {
                type: "location_at_time",
                atTime: validation.atTime || null,
                address: validation.address.trim(),
                latitude: validation.latitude,
                longitude: validation.longitude,
                geocodeStatus: "valid",
                geocodeLabel: validation.geocodeLabel || null,
                message: validation.message.trim() || null,
                radiusM: validation.radiusM,
              }
            : null,
        })
      );
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setShowForm(false);
      setForm({ title: "", description: "", priority: "medium", dueDate: "", vehicleId: "", assigneeId: "" });
      setNoPerson(false);
      setVehiclePersons([]);
      setValidation({
        enabled: false,
        atTime: "",
        address: "",
        latitude: null,
        longitude: null,
        geocodeStatus: "none",
        geocodeLabel: "",
        message: "",
        radiusM: 150,
      });
      void load();
    } catch {
      setError("Netwerkfout");
    }
  }

  async function updateStatus(id: string, status: string) {
    // D12: apiRequest vangt netfouten op (voorheen onbehandelde reject);
    // net als voorheen wordt de lijst altijd ververst zodat de UI terugveert
    // naar de serverstate als het PATCHen mislukt.
    await apiRequest(`/api/tasks/${id}`, jsonRequest("PATCH", { status }));
    void load();
  }

  async function deleteTask(id: string) {
    if (!confirm("Taak verwijderen?")) return;
    await apiRequest(`/api/tasks/${id}`, { method: "DELETE" });
    void load();
  }

  // Validatielocaties voor de kaart (alle taken met geldig gecodeerde locaties)
  const mapLocations: MapLocation[] = tasks.flatMap((t) =>
    (t.validations ?? [])
      .filter(
        (v) => v.enabled && v.latitude != null && v.longitude != null && v.geocodeStatus === "valid"
      )
      .map((v) => ({
        id: v.id,
        name: v.address ?? "Locatie",
        address: v.geocodeLabel ?? v.address ?? "",
        latitude: v.latitude as number,
        longitude: v.longitude as number,
        type: "permanent" as const,
        color: null,
        isExpired: false,
        expiresAt: null,
        notes: `Taak: ${t.title}${v.atTime ? ` · om ${v.atTime}` : ""}`,
      }))
  );

  return (
    <div className="p-4 lg:p-6">
      <div className="mb-4 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold lg:text-2xl">Taken</h1>
          <p className="text-sm text-slate-500">Taken gekoppeld aan voertuigen en personen</p>
        </div>
        <div className="flex gap-2">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
          >
            <option value="">Alle</option>
            <option value="open">Open</option>
            <option value="in_progress">In uitvoering</option>
            <option value="overdue">Te laat</option>
            <option value="done">Klaar</option>
            <option value="cancelled">Geannuleerd</option>
          </select>
          <button
            onClick={() => setShowMap((s) => !s)}
            className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            {showMap ? "📍 Kaart sluiten" : "📍 Kaart"}
          </button>
          <button
            onClick={() => setShowForm(true)}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            + Taak
          </button>
        </div>
      </div>

      <ErrorBanner>{error}</ErrorBanner>

      {/* Validatielocaties op de kaart (toggle) */}
      {showMap && (
        <div className="mb-6 h-[380px] overflow-hidden rounded-xl border border-slate-200 shadow-sm">
          <TrackingMap vehicles={[]} locations={mapLocations} />
        </div>
      )}

      {/* Taak-formulier — centrale modal */}
      {showForm && (
        <Modal open={showForm} onClose={() => setShowForm(false)} title="Nieuwe taak">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="text-sm text-slate-700 sm:col-span-2">
              Titel *
              <input
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="Bijv. Controleer bandenspanning"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
              />
            </label>
            <label className="text-sm text-slate-700 sm:col-span-2">
              Beschrijving
              <textarea
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                rows={2}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
              />
            </label>
            <label className="text-sm text-slate-700">
              Prioriteit
              <select
                value={form.priority}
                onChange={(e) => setForm({ ...form, priority: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
              >
                <option value="low">Laag</option>
                <option value="medium">Middel</option>
                <option value="high">Hoog</option>
                <option value="urgent">Urgent</option>
              </select>
            </label>
            <label className="text-sm text-slate-700">
              Vervaldatum
              <input
                type="date"
                value={form.dueDate}
                onChange={(e) => setForm({ ...form, dueDate: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
              />
            </label>

            {/* Voertuig selectie */}
            <label className="text-sm text-slate-700">
              Voertuig (optioneel)
              <select
                value={form.vehicleId}
                onChange={(e) => setForm({ ...form, vehicleId: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
              >
                <option value="">Geen voertuig</option>
                {vehicles.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.iconEmoji} {v.displayName}
                    {v.licensePlate ? ` (${v.licensePlate})` : ""}
                  </option>
                ))}
              </select>
            </label>

            {/* Persoon selectie — toont gekoppelde personen van voertuig */}
            <label className="text-sm text-slate-700">
              Toewijzen aan
              <select
                value={noPerson ? "__none__" : form.assigneeId}
                onChange={(e) => {
                  if (e.target.value === "__none__") {
                    setNoPerson(true);
                    setForm({ ...form, assigneeId: "" });
                  } else {
                    setNoPerson(false);
                    setForm({ ...form, assigneeId: e.target.value });
                  }
                }}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
              >
                <option value="">Iedereen (geen specifieke persoon)</option>
                {form.vehicleId && vehiclePersons.length > 0 && (
                  <>
                    <optgroup label="Gekoppeld aan voertuig">
                      {vehiclePersons.map((p) => (
                        <option key={p.id} value={p.id}>
                          👤 {p.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Alle personen">
                      {persons.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                        </option>
                      ))}
                    </optgroup>
                  </>
                )}
                {!form.vehicleId && persons.length > 0 && (
                  <>
                    {persons.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </>
                )}
              </select>
            </label>
          </div>

          {/* Validatie-blok: checkbox per situatie */}
          <h3 className="mb-2 mt-4 text-sm font-semibold text-slate-900">Validatie</h3>
          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={validation.enabled}
              onChange={(e) => setValidation({ ...validation, enabled: e.target.checked })}
              className="h-4 w-4"
            />
            ☑ Auto moet op locatie zijn — anders melding
          </label>
          {validation.enabled && (
            <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="text-sm text-slate-700">
                  Controletijd *
                  <input
                    type="time"
                    value={validation.atTime}
                    onChange={(e) => setValidation({ ...validation, atTime: e.target.value })}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                  />
                </label>
                <label className="text-sm text-slate-700">
                  Locatie * (wordt automatisch gecodeerd)
                  <input
                    value={validation.address}
                    onChange={(e) => setValidation({ ...validation, address: e.target.value })}
                    placeholder="Karel Doormanstraat 59, Haaksbergen"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400"
                  />
                </label>
              </div>
              {/* Directe geocode-indicatie */}
              <div className="mt-2 text-xs">
                {validation.geocodeStatus === "pending" && (
                  <span className="text-slate-500">⏳ Locatie coderen…</span>
                )}
                {validation.geocodeStatus === "valid" && (
                  <span className="text-green-600">
                    ✓ Geldige locatie: {validation.geocodeLabel}
                    {validation.latitude != null && validation.longitude != null &&
                      ` (${validation.latitude.toFixed(5)}, ${validation.longitude.toFixed(5)})`}
                  </span>
                )}
                {validation.geocodeStatus === "invalid" && (
                  <span className="text-red-600">
                    ✗ Locatie niet gevonden — controleer het adres
                  </span>
                )}
                {validation.geocodeStatus === "none" && validation.address.trim().length > 0 && (
                  <span className="text-slate-400">Typ minimaal 5 tekens om te coderen</span>
                )}
              </div>
              <label className="mt-3 block text-sm text-slate-700">
                Meldingstekst (optioneel)
                <input
                  value={validation.message}
                  onChange={(e) => setValidation({ ...validation, message: e.target.value })}
                  placeholder="Leeg = automatisch bericht; {vehicle} = voertuignaam"
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400"
                />
              </label>
              <label className="mt-3 block max-w-[260px] text-sm text-slate-700">
                Tolerantie — straal in meters
                <input
                  type="number"
                  min={10}
                  max={5000}
                  step={10}
                  value={validation.radiusM}
                  onChange={(e) =>
                    setValidation({
                      ...validation,
                      radiusM: Math.min(5000, Math.max(10, Number(e.target.value) || 150)),
                    })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
                />
              </label>
              <p className="mt-1 text-xs text-slate-400">
                Min <strong>10 m</strong> · max <strong>5.000 m (5 km)</strong> · standaard 150 m —
                de auto telt als &quot;op locatie&quot; zolang de positie binnen deze cirkel valt.
              </p>
            </div>
          )}

          {form.vehicleId && vehiclePersons.length > 0 && (
            <p className="mt-2 text-xs text-slate-400">
              💡 {vehiclePersons.length} persoon/persoonen gekoppeld aan dit voertuig —
              kies er een of laat leeg voor iedereen.
            </p>
          )}

          <div className="mt-4 flex gap-2">
            <button
              onClick={createTask}
              disabled={!form.title.trim()}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              Aanmaken
            </button>
            <button
              onClick={() => setShowForm(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50"
            >
              Annuleren
            </button>
          </div>
        </Modal>
      )}

      {/* Taken-lijst */}
      <div className="space-y-3">
        {tasks.map((t) => (
          <div
            key={t.id}
            className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold text-slate-900">{t.title}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${prioColor[t.priority]}`}>
                    {prioLabel[t.priority]}
                  </span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${statusColor[t.status]}`}>
                    {statusLabel[t.status]}
                  </span>
                </div>
                {t.description && (
                  <p className="mt-1 text-sm text-slate-500">{t.description}</p>
                )}
                <p className="mt-1 text-xs text-slate-400">
                  {t.vehicle?.iconEmoji} {t.vehicle?.displayName ?? "Geen voertuig"} · door {t.creator.username}
                  {t.assignee && ` · aan ${t.assignee.username}`}
                  {t.dueDate && (
                    <>
                      {" · vervaldatum "}
                      <span className={t.status === "overdue" ? "font-semibold text-red-500" : ""}>
                        {new Date(t.dueDate).toLocaleDateString("nl-NL")}
                      </span>
                    </>
                  )}
                </p>
                {t.validations
                  ?.filter((v) => v.enabled && v.address)
                  .map((v) => (
                    <p key={v.id} className="mt-1 text-xs text-slate-600">
                      📍 {v.atTime ?? "—"} · {v.address} · ±{v.radiusM} m
                      {v.lastResult === "violated" && (
                        <span className="font-medium text-red-500"> · ⚠ niet op locatie</span>
                      )}
                      {v.lastResult === "ok" && (
                        <span className="font-medium text-green-600"> · ✓ op locatie</span>
                      )}
                    </p>
                  ))}
              </div>
              <div className="flex shrink-0 gap-2">
                {t.status !== "done" && (
                  <button
                    onClick={() => void updateStatus(t.id, "done")}
                    className="rounded-lg bg-green-50 px-3 py-1.5 text-xs font-medium text-green-600 hover:bg-green-100"
                  >
                    ✓ Klaar
                  </button>
                )}
                {(t.status === "open" || t.status === "overdue") && (
                  <button
                    onClick={() => void updateStatus(t.id, "in_progress")}
                    className="rounded-lg bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-600 hover:bg-amber-100"
                  >
                    ▶ Start
                  </button>
                )}
                <button
                  onClick={() => void deleteTask(t.id)}
                  className="rounded-lg bg-red-50 px-3 py-1.5 text-xs font-medium text-red-500 hover:bg-red-100"
                >
                  ✕
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
      {tasks.length === 0 && (
        <p className="p-10 text-center text-sm text-slate-400">Geen taken.</p>
      )}
    </div>
  );
}
