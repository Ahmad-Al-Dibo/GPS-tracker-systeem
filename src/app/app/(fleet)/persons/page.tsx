"use client";

// Personen-pagina: lijst, toevoegen, bewerken, verwijderen
import { useCallback, useEffect, useState } from "react";
import { ErrorBanner } from "@/components/ui";
import {
  CategoryBadges,
  EntityCategoryControls,
  type EntityCategory,
} from "@/components/entity-category-controls";
import { DocumentList, FileUploader, useDocuments, usePhotoMap } from "@/components/upload";
import { apiRequest, jsonRequest } from "@/lib/http";
import { useSelection } from "@/lib/use-selection";

type Person = {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  country: string | null;
  zipcode: string | null;
  city: string | null;
  notes: string | null;
  categories: EntityCategory[];
  vehicles: { id: string; displayName: string; licensePlate: string | null }[];
};

const EMPTY: Partial<Person> = {
  name: "",
  email: "",
  phone: "",
  address: "",
  country: "",
  zipcode: "",
  city: "",
  notes: "",
};

export default function PersonsPage() {
  const [persons, setPersons] = useState<Person[]>([]);
  const [search, setSearch] = useState("");
  const [categoryFilterId, setCategoryFilterId] = useState("");
  // D16: gedeelde selectie-hook (deze Set-logica stond gekopieerd op de
  // voertuigpagina).
  const selection = useSelection();
  const [editing, setEditing] = useState<Person | "new" | null>(null);
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/persons");
      if (!res.ok) throw new Error(`Fout ${res.status}`);
      const d = await res.json();
      setPersons(d.persons);
    } catch {
      setError("Personen laden mislukt");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    if (!form.name?.trim()) {
      setError("Naam is verplicht");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const isNew = editing === "new";
      const url = isNew ? "/api/persons" : `/api/persons/${(editing as Person).id}`;
      const r = await apiRequest(url, jsonRequest(isNew ? "POST" : "PATCH", form));
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setEditing(null);
      void load();
    } finally {
      setSaving(false);
    }
  }

  async function remove(id: string) {
    if (!confirm("Persoon naar de prullenbak verplaatsen? Koppelingen blijven bewaard en je kunt herstellen.")) return;
    await fetch(`/api/persons/${id}`, { method: "DELETE" });
    void load();
  }

  const filtered = persons.filter(
    (p) =>
      p.name.toLowerCase().includes(search.toLowerCase()) ||
      (p.email ?? "").toLowerCase().includes(search.toLowerCase()) ||
      (p.city ?? "").toLowerCase().includes(search.toLowerCase())
  ).filter((p) =>
    !categoryFilterId || p.categories.some((category) => category.id === categoryFilterId)
  );

  function changeCategoryFilter(id: string) {
    setCategoryFilterId(id);
    selection.clear();
  }

  // Eén batch-query voor de avatar-foto's in de tabel.
  const photoMap = usePhotoMap("person", filtered.map((p) => p.id).join(","));

  // Chauffier-scorecard (feature 4.5)
  type ScoreCard = {
    person: { id: string; name: string };
    vehicles: { id: string; name: string; since: string | null }[];
    events: { total: number; speeding: number; geofence: number; other: number };
    tasks: { assigned: number; done: number; overdue: number; open: number };
    distanceKm: number | null;
    score: number;
    breakdown: { label: string; delta: number }[];
    fleetRank: { rank: number; total: number } | null;
  };
  const [scorecard, setScorecard] = useState<ScoreCard | null>(null);
  const [scorecardBusy, setScorecardBusy] = useState(false);

  async function openScorecard(p: Person) {
    setScorecardBusy(true);
    setScorecard(null);
    const r = await apiRequest<ScoreCard>(`/api/persons/${p.id}/scorecard`);
    setScorecardBusy(false);
    if (!r.ok) {
      setError(r.error);
      return;
    }
    setError(null);
    setScorecard(r.data);
  }

  return (
    <div className="p-4 sm:p-6">
      <div className="mb-4 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold sm:text-2xl">Personen</h1>
          <p className="text-sm text-slate-400">{persons.length} personen</p>
        </div>
        <div className="flex gap-2">
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Zoeken…"
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
          />
          <button
            onClick={() => { setEditing("new"); setForm(EMPTY); setError(null); }}
            className="rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold hover:bg-emerald-500"
          >
            + Persoon
          </button>
        </div>
      </div>

      <ErrorBanner>{error}</ErrorBanner>

      <EntityCategoryControls
        scope="person"
        selectedItems={[...selection.selectedIds].map((id) => ({ id }))}
        filterCategoryId={categoryFilterId}
        onFilterChange={changeCategoryFilter}
        onItemsChanged={() => void load()}
        onSelectionClear={selection.clear}
        onError={setError}
      />

      {/* Formulier */}
      {editing && (
        // show as popup or modal
        <div className="mb-6 rounded-xl border border-slate-300 bg-white p-4 sm:p-5 shadow-lg position: fixed top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 z-50 w-full max-w-lg">
          <h2 className="mb-4 font-semibold">
            {editing === "new" ? "Nieuwe persoon" : "Persoon bewerken"}
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {[
              { key: "name", label: "Naam *", type: "text" },
              { key: "email", label: "E-mail", type: "email" },
              { key: "phone", label: "Telefoon", type: "tel" },
              { key: "address", label: "Adres", type: "text" },
              { key: "zipcode", label: "Postcode", type: "text" },
              { key: "city", label: "Woonplaats", type: "text" },
              { key: "country", label: "Land", type: "text" },
            ].map((f) => (
              <label key={f.key} className="text-sm">
                {f.label}
                <input
                  type={f.type}
                  value={(form as Record<string, string>)[f.key] ?? ""}
                  onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
                />
              </label>
            ))}
            <label className="text-sm sm:col-span-2">
              Notities
              <textarea
                value={form.notes ?? ""}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                rows={2}
                className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2"
              />
            </label>
            {editing !== "new" && (
              <div className="sm:col-span-2">
                <div className="mb-1 text-sm">Pasfoto</div>
                <PersonPhotoSection personId={(editing as Person).id} />
              </div>
            )}
          </div>
          <div className="mt-4 flex gap-2">
            <button
              onClick={save}
              disabled={saving}
              className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold hover:bg-blue-700 disabled:opacity-50"
            >
              {saving ? "Bezig…" : "Opslaan"}
            </button>
            <button
              onClick={() => setEditing(null)}
              className="rounded-lg border border-slate-300 px-4 py-2 text-sm"
            >
              Annuleren
            </button>
          </div>
        </div>
      )}

      {/* Chauffier-scorecard (feature 4.5) */}
      {(scorecard || scorecardBusy) && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
          onClick={() => setScorecard(null)}
        >
          <div
            className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-xl bg-white p-5 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            {scorecardBusy || !scorecard ? (
              <p className="py-8 text-center text-sm text-slate-400">
                Scorecard laden…
              </p>
            ) : (
              <>
                <div className="mb-4 flex items-start justify-between">
                  <div>
                    <h2 className="text-lg font-bold text-slate-900">
                      {scorecard.person.name}
                    </h2>
                    <p className="text-xs text-slate-400">
                      {scorecard.vehicles.length > 0
                        ? `Koppeling: ${scorecard.vehicles.map((v) => v.name).join(", ")}`
                        : "Nog geen voertuig gekoppeld"}
                    </p>
                  </div>
                  <div className="text-right">
                    <p
                      className={`text-3xl font-bold ${
                        scorecard.score >= 80
                          ? "text-emerald-600"
                          : scorecard.score >= 50
                            ? "text-amber-600"
                            : "text-red-600"
                      }`}
                    >
                      {scorecard.score}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {scorecard.fleetRank
                        ? `rang ${scorecard.fleetRank.rank} van ${scorecard.fleetRank.total}`
                        : "score / 100"}
                    </p>
                  </div>
                </div>

                <div className="mb-4 grid grid-cols-3 gap-2">
                  <div className="rounded-lg bg-slate-50 px-3 py-2">
                    <p className="text-[11px] text-slate-400">Meldingen</p>
                    <p className="text-sm font-semibold text-slate-800">
                      {scorecard.events.total}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {scorecard.events.speeding} snel ·{" "}
                      {scorecard.events.geofence} zone · {scorecard.events.other} overig
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 px-3 py-2">
                    <p className="text-[11px] text-slate-400">Taken klaar</p>
                    <p className="text-sm font-semibold text-slate-800">
                      {scorecard.tasks.done}/{scorecard.tasks.assigned}
                    </p>
                    <p className="text-[11px] text-slate-400">
                      {scorecard.tasks.overdue} over tijd
                    </p>
                  </div>
                  <div className="rounded-lg bg-slate-50 px-3 py-2">
                    <p className="text-[11px] text-slate-400">Afstand</p>
                    <p className="text-sm font-semibold text-slate-800">
                      {scorecard.distanceKm != null
                        ? `${scorecard.distanceKm} km`
                        : "—"}
                    </p>
                    <p className="text-[11px] text-slate-400">wacht op ritten</p>
                  </div>
                </div>

                {scorecard.breakdown.length > 0 && (
                  <div className="mb-4">
                    <p className="mb-1 text-xs font-semibold text-slate-500">
                      Score-afbreking
                    </p>
                    <ul className="space-y-1">
                      {scorecard.breakdown.map((b, i) => (
                        <li
                          key={i}
                          className="flex justify-between rounded-md bg-red-50 px-3 py-1.5 text-xs text-red-700"
                        >
                          <span>{b.label}</span>
                          <span className="font-semibold">{b.delta}</span>
                        </li>
                      ))}
                      <li className="flex justify-between px-3 py-1 text-xs text-slate-500">
                        <span>Start</span>
                        <span>100</span>
                      </li>
                    </ul>
                  </div>
                )}

                <p className="mb-3 text-xs text-slate-400">
                  Score = 100 − strafpunten (snelheid −5, zone −3, overig −2,
                  taak over tijd −10, taak open −2), laagst 0. Ritten/afstand
                  volgen met ritdetectie (4.3).
                </p>

                <div className="flex justify-end">
                  <button
                    onClick={() => setScorecard(null)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm hover:bg-slate-50"
                  >
                    Sluiten
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Lijst */}
      <div className="overflow-hidden rounded-xl border border-slate-200">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-white text-left text-xs text-slate-400">
              <tr>
                <th className="px-4 py-3">
                  <input
                    type="checkbox"
                    checked={selection.hasAll(filtered.map((person) => person.id))}
                    onChange={() => selection.toggleAll(filtered.map((person) => person.id))}
                    aria-label="Alle zichtbare personen selecteren"
                  />
                </th>
                <th className="px-4 py-3">Naam</th>
                <th className="hidden px-4 py-3 sm:table-cell">E-mail</th>
                <th className="hidden px-4 py-3 sm:table-cell">Telefoon</th>
                <th className="hidden px-4 py-3 md:table-cell">Plaats</th>
                <th className="px-4 py-3">Voertuigen</th>
                <th className="px-4 py-3">Actie</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((p) => (
                <tr key={p.id} className="border-t border-slate-200 hover:bg-white/40">
                  <td className="px-4 py-3">
                    <input
                      type="checkbox"
                      checked={selection.has(p.id)}
                      onChange={() => selection.toggle(p.id)}
                      aria-label={`${p.name} selecteren`}
                    />
                  </td>
                  <td className="px-4 py-3 font-medium">
                    <span className="flex items-center gap-2">
                      {photoMap[p.id] ? (
                        // eslint-disable-next-line @next/next/no-img-element -- auth-gated API-route
                        <img
                          src={photoMap[p.id].url}
                          alt={p.name}
                          className="h-8 w-8 rounded-full object-cover"
                        />
                      ) : (
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-100 text-xs text-slate-500">
                          {p.name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                      {p.name}
                      <CategoryBadges categories={p.categories} />
                    </span>
                  </td>
                  <td className="hidden px-4 py-3 text-slate-400 sm:table-cell">
                    {p.email ?? "—"}
                  </td>
                  <td className="hidden px-4 py-3 text-slate-400 sm:table-cell">
                    {p.phone ?? "—"}
                  </td>
                  <td className="hidden px-4 py-3 text-slate-400 md:table-cell">
                    {p.city ?? "—"}
                  </td>
                  <td className="px-4 py-3 text-slate-400">
                    {p.vehicles.length > 0
                      ? p.vehicles.map((v) => v.displayName).join(", ")
                      : "—"}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex gap-2">
                      <button
                        onClick={() => {
                          setEditing(p);
                          setForm({
                            name: p.name,
                            email: p.email,
                            phone: p.phone,
                            address: p.address,
                            country: p.country,
                            zipcode: p.zipcode,
                            city: p.city,
                            notes: p.notes,
                          });
                          setError(null);
                        }}
                        className="text-xs text-blue-600 hover:underline"
                      >
                        Bewerken
                      </button>
                      <button
                        onClick={() => void openScorecard(p)}
                        className="text-xs text-emerald-600 hover:underline"
                      >
                        Scorecard
                      </button>
                      <button
                        onClick={() => void remove(p.id)}
                        className="text-xs text-red-500 hover:underline"
                      >
                        Verwijderen
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {filtered.length === 0 && (
          <p className="p-8 text-center text-sm text-slate-400">
            {search ? "Geen resultaten." : "Nog geen personen. Voeg er een toe."}
          </p>
        )}
      </div>
    </div>
  );
}

/** Pasfoto-upload + weergave in het bewerkformulier (Phase 3). */
function PersonPhotoSection({ personId }: { personId: string }) {
  const { documents, refresh } = useDocuments("person", personId, "photo");
  return (
    <div className="space-y-2">
      <FileUploader
        entityType="person"
        entityId={personId}
        label="📷 Pasfoto uploaden (JPEG, PNG of WebP)"
        accept="image/jpeg,image/png,image/webp"
        compact
        onUploaded={() => refresh()}
      />
      {documents.length > 0 && <DocumentList documents={documents} onChanged={refresh} />}
    </div>
  );
}

