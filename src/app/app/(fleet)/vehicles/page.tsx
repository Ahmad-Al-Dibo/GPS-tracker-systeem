"use client";

// Voertuigen-pagina — light theme
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ErrorBanner } from "@/components/ui";
import { Modal } from "@/components/modal";
import {
  CategoryBadges,
  EntityCategoryControls,
  type EntityCategory,
} from "@/components/entity-category-controls";
import { apiRequest, jsonRequest } from "@/lib/http";
import { useSelection } from "@/lib/use-selection";
import {
  OPERATIONAL_STATUSES,
  OPERATIONAL_STATUS_LABELS,
  OPERATIONAL_STATUS_COLORS,
  isOperationalStatus,
} from "@/lib/vehicle-status";

/** Badge voor de operationele status (feature 4.1); toont niets voor
 *  ontbrekende/ongeldige waarden zodat bestaande rijen schoon blijven. */
function OperationalBadge({ status, label }: { status?: string; label?: string | null }) {
  if (!isOperationalStatus(status)) return null;
  return (
    <span
      title="Operationele status"
      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${OPERATIONAL_STATUS_COLORS[status]}`}
    >
      {label ?? OPERATIONAL_STATUS_LABELS[status]}
    </span>
  );
}

type Vehicle = {
  id: string;
  name: string;
  displayName: string;
  licensePlate: string | null;
  brand: string | null;
  vehicleType: string | null;
  color: string | null;
  yearOfBuild: number | null;
  startingKm: number | null;
  currentKm: number | null;
  totalDistanceKm: number | null;
  vehicleGroup: string | null;
  iconEmoji: string;
  isActive: boolean;
  trackerSerial: string | null;
  latitude: number | null;
  longitude: number | null;
  speedKmh: number | null;
  receivedAt: string;
  // Afgeleide staat (serverzijde berekend via lib/tracking-state).
  status?: string;
  statusLabel?: string | null;
  moving?: boolean;
  // Operationele levenscyclus (feature 4.1).
  operationalStatus?: string;
  operationalStatusLabel?: string | null;
  categories: EntityCategory[];
  persons: { id: string; name: string }[];
};

export default function VehiclesPage() {
  const router = useRouter();
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  const [search, setSearch] = useState("");
  const [categoryFilterId, setCategoryFilterId] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  // D16: gedeelde selectie-hook (deze Set-logica stond gekopieerd op de
  // personenpagina).
  const selection = useSelection();
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: "", displayName: "", licensePlate: "", brand: "", vehicleType: "",
    color: "", yearOfBuild: "", startingKm: "", vehicleGroup: "", notes: "",
    iconEmoji: "🚗", trackerSerial: "", trackerBrand: "", trackerType: "",
    simCardNumber: "", trackerSource: "app", apkExpiresAt: "", fuelType: "",
  });
  // RDW-lookup (feature 4.13): knop stelt velden voor — nooit automatisch opslaan.
  const [rdwBusy, setRdwBusy] = useState(false);
  const [rdwMsg, setRdwMsg] = useState<string | null>(null);

  type RdwResult = {
    kenteken: string;
    merk: string | null;
    type: string | null;
    kleur: string | null;
    apkExpiresAt: string | null;
    fuelType: string | null;
  };

  async function fetchRdwFromKenteken() {
    if (!form.licensePlate.trim()) {
      setError("Vul eerst een kenteken in");
      return;
    }
    setRdwBusy(true);
    setRdwMsg(null);
    setError(null);
    const r = await apiRequest<RdwResult>(
      `/api/vehicles/rdw?kenteken=${encodeURIComponent(form.licensePlate)}`
    );
    setRdwBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    // Voorstellen in het formulier — de gebruiker controleert en slaat zelf op.
    setForm((f) => ({
      ...f,
      brand: r.data.merk ?? f.brand,
      vehicleType: r.data.type ?? f.vehicleType,
      color: r.data.kleur ?? f.color,
      apkExpiresAt: r.data.apkExpiresAt
        ? r.data.apkExpiresAt.slice(0, 10)
        : f.apkExpiresAt,
      fuelType: r.data.fuelType ?? f.fuelType,
    }));
    setRdwMsg(
      `✓ RDW gevonden: ${r.data.merk ?? "?"} ${r.data.type ?? ""} — controleer de velden vóór opslaan`
    );
  }

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/vehicles");
      if (!res.ok) throw new Error(`Fout ${res.status}`);
      const d = await res.json();
      setVehicles(d.vehicles);
    } catch {
      setError("Voertuigen laden mislukt");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    if (!form.name.trim()) { setError("Naam is verplicht"); return; }
    setError(null);
    const r = await apiRequest("/api/vehicles", jsonRequest("POST", {
      ...form,
      yearOfBuild: form.yearOfBuild ? Number(form.yearOfBuild) : null,
      startingKm: form.startingKm ? Number(form.startingKm) : null,
      // Leeg weergaveveld → null (niet "" — dat blokkeert de terugval op
      // de interne naam en geeft een lege lijstregel/detailkop).
      displayName: form.displayName || null,
      licensePlate: form.licensePlate || null, brand: form.brand || null,
      vehicleType: form.vehicleType || null, color: form.color || null,
      vehicleGroup: form.vehicleGroup || null, notes: form.notes || null,
      trackerSerial: form.trackerSerial || null, trackerBrand: form.trackerBrand || null,
      trackerType: form.trackerType || null, simCardNumber: form.simCardNumber || null,
      // RDW-velden (feature 4.13): datum → ISO, tekst → null bij leeg.
      apkExpiresAt: form.apkExpiresAt
        ? new Date(`${form.apkExpiresAt}T00:00:00`).toISOString()
        : null,
      fuelType: form.fuelType || null,
    }));
    if (!r.ok) { setError(r.error); return; }
    setShowForm(false);
    void load();
  }

  const filtered = vehicles.filter(
    (v) =>
      v.displayName.toLowerCase().includes(search.toLowerCase()) ||
      (v.licensePlate ?? "").toLowerCase().includes(search.toLowerCase()) ||
      (v.brand ?? "").toLowerCase().includes(search.toLowerCase())
  ).filter((v) =>
    !categoryFilterId || v.categories.some((category) => category.id === categoryFilterId)
  ).filter((v) =>
    // Operationele status (feature 4.1): filter in de lijst.
    !statusFilter || v.operationalStatus === statusFilter
  );

  function changeCategoryFilter(id: string) {
    setCategoryFilterId(id);
    selection.clear();
  }

  // Status komt van de API (lib/tracking-state); fallback op leeftijd voor
  // oude responses zonder statusveld.
  const isOnline = (v: Vehicle) =>
    v.status != null ? v.status === "online" : Date.now() - new Date(v.receivedAt).getTime() < 120_000;

  return (
    <div className="p-4 lg:p-6">
      <div className="mb-4 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold lg:text-2xl">Voertuigen</h1>
          <p className="text-sm text-slate-500">Beheer je voertuigen</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Zoek voertuigen…"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
          />
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            aria-label="Filter op operationele status"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900"
          >
            <option value="">Alle statussen</option>
            {OPERATIONAL_STATUSES.map((s) => (
              <option key={s} value={s}>
                {OPERATIONAL_STATUS_LABELS[s]}
              </option>
            ))}
          </select>
          <button
            onClick={() => setShowForm(true)}
            className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
          >
            + Voertuig
          </button>
        </div>
      </div>

      {error && (
        <ErrorBanner>{error}</ErrorBanner>
      )}

      <EntityCategoryControls
        scope="vehicle"
        selectedItems={[...selection.selectedIds].map((id) => ({ id }))}
        filterCategoryId={categoryFilterId}
        onFilterChange={changeCategoryFilter}
        onItemsChanged={() => void load()}
        onSelectionClear={selection.clear}
        onError={setError}
      />

      {/* Formulier — centrale modal (geen inline-uitklapper meer) */}
      {showForm && (
        <Modal open={showForm} onClose={() => setShowForm(false)} title="Nieuw voertuig">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {[
              { key: "name", label: "Naam *", ph: "Interne naam" },
              { key: "displayName", label: "Weergave-naam", ph: "Bezorgbus 1" },
              { key: "licensePlate", label: "Kenteken", ph: "K-123-AB" },
              { key: "brand", label: "Merk", ph: "Volkswagen" },
              { key: "vehicleType", label: "Type", ph: "Transporter" },
              { key: "color", label: "Kleur", ph: "Wit" },
            ].map((f) => (
              <label key={f.key} className="text-sm text-slate-700">
                {f.label}
                <input
                  value={(form as Record<string, string>)[f.key] ?? ""}
                  onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                  placeholder={f.ph}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
                />
              </label>
            ))}
            {/* RDW-kentekenlookup (feature 4.13) */}
            <div className="sm:col-span-2 lg:col-span-3 rounded-lg border border-blue-100 bg-blue-50 p-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void fetchRdwFromKenteken()}
                  disabled={rdwBusy}
                  className="rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {rdwBusy ? "RDW raadplegen…" : "🔍 Gegevens ophalen bij kenteken"}
                </button>
                {rdwMsg && (
                  <span className="text-xs text-blue-800">{rdwMsg}</span>
                )}
              </div>
              <p className="mt-1.5 text-[11px] text-blue-700/70">
                Haalt merk, type, kleur, brandstof en APK-datum op bij de RDW —
                de velden worden alleen <b>voorgesteld</b>; jij controleert en
                slaat op. Handmatig ingevulde waarden blijven leidend.
              </p>
              <div className="mt-2 grid gap-3 sm:grid-cols-2">
                <label className="text-sm text-slate-700">
                  APK-vervaldatum
                  <input
                    type="date"
                    value={form.apkExpiresAt}
                    onChange={(e) => setForm({ ...form, apkExpiresAt: e.target.value })}
                    disabled={!form.apkExpiresAt && rdwBusy}
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
                  />
                </label>
                <label className="text-sm text-slate-700">
                  Brandstof
                  <input
                    value={form.fuelType}
                    onChange={(e) => setForm({ ...form, fuelType: e.target.value })}
                    placeholder="Benzine / Elektrisch / LPG"
                    className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
                  />
                </label>
              </div>
            </div>
            <label className="text-sm text-slate-700">
              Bouwjaar
              <input type="number" value={form.yearOfBuild}
                onChange={(e) => setForm({ ...form, yearOfBuild: e.target.value })}
                placeholder="2022"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
              />
            </label>
            <label className="text-sm text-slate-700">
              Start-km
              <input type="number" value={form.startingKm}
                onChange={(e) => setForm({ ...form, startingKm: e.target.value })}
                placeholder="0"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
              />
            </label>
            <label className="text-sm text-slate-700">
              Groep
              <input value={form.vehicleGroup}
                onChange={(e) => setForm({ ...form, vehicleGroup: e.target.value })}
                placeholder="Bezorging"
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
              />
            </label>
            <label className="text-sm sm:col-span-2 lg:col-span-3 text-slate-700">
              Notities
              <textarea value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                rows={2}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-500 focus:ring-1 focus:ring-blue-100"
              />
            </label>
          </div>
          <div className="mt-4 flex gap-2">
            <button onClick={save} disabled={!form.name.trim()}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
              Aanmaken
            </button>
            <button onClick={() => setShowForm(false)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50">
              Annuleren
            </button>
          </div>
        </Modal>
      )}

      {/* Tabel */}
      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-left text-xs font-medium text-slate-500">
              <tr>
                <th className="px-4 py-3">
                  <input
                    type="checkbox"
                    checked={selection.hasAll(filtered.map((vehicle) => vehicle.id))}
                    onChange={() => selection.toggleAll(filtered.map((vehicle) => vehicle.id))}
                    aria-label="Alle zichtbare voertuigen selecteren"
                  />
                </th>
                <th className="px-4 py-3">Voertuig</th>
                <th className="hidden px-4 py-3 sm:table-cell">Kenteken</th>
                <th className="hidden px-4 py-3 md:table-cell">Tracker</th>
                <th className="px-4 py-3">Status</th>
                <th className="hidden px-4 py-3 lg:table-cell">Personen</th>
                <th className="px-4 py-3">Actie</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((v) => (
                <tr key={v.id} className="cursor-pointer border-b border-slate-100 hover:bg-slate-50"
                  onClick={() => router.push(`/app/vehicles/${v.id}`)}>
                  <td className="px-4 py-3" onClick={(event) => event.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={selection.has(v.id)}
                      onChange={() => selection.toggle(v.id)}
                      aria-label={`${v.displayName} selecteren`}
                    />
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2.5">
                      <span className="text-lg">{v.iconEmoji}</span>
                      <div>
                        <p className="font-medium text-slate-900">{v.displayName}</p>
                        <p className="text-xs text-slate-500">{v.brand} {v.vehicleType}</p>
                        <CategoryBadges categories={v.categories} />
                      </div>
                    </div>
                  </td>
                  <td className="hidden px-4 py-3 sm:table-cell">
                    {v.licensePlate ? (
                      <span className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700">
                        {v.licensePlate}
                      </span>
                    ) : <span className="text-slate-300">—</span>}
                  </td>
                  <td className="hidden px-4 py-3 md:table-cell">
                    {v.trackerSerial ? (
                      <span className="font-mono text-xs text-slate-500">{v.trackerSerial}</span>
                    ) : <span className="text-xs text-slate-300">Geen tracker</span>}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${
                        isOnline(v)
                          ? "bg-green-50 text-green-700" : "bg-slate-100 text-slate-500"
                      }`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${
                          isOnline(v) ? "bg-green-500" : "bg-slate-400"
                        }`} />
                        {isOnline(v) ? "Online" : "Offline"}
                      </span>
                      <OperationalBadge status={v.operationalStatus} label={v.operationalStatusLabel} />
                    </div>
                  </td>
                  <td className="hidden px-4 py-3 text-slate-500 lg:table-cell">
                    {v.persons.length > 0 ? v.persons.map((p) => p.name).join(", ") : "—"}
                  </td>
                  <td className="px-4 py-3">
                    <button onClick={(e) => { e.stopPropagation(); router.push(`/app/vehicles/${v.id}`); }}
                      className="whitespace-nowrap text-sm font-medium text-blue-600 hover:text-blue-700">
                      Details<span className="hidden sm:inline"> →</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {filtered.length === 0 && (
          <p className="p-10 text-center text-sm text-slate-400">
            {search ? "Geen resultaten." : "Nog geen voertuigen. Voeg er een toe."}
          </p>
        )}
      </div>
    </div>
  );
}
