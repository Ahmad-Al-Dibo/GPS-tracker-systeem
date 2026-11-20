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
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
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
    setSelectedIds(new Set());
  }

  function togglePerson(id: string) {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleVisiblePersons() {
    setSelectedIds((current) => {
      const next = new Set(current);
      const allSelected = filtered.length > 0 && filtered.every((person) => next.has(person.id));
      for (const person of filtered) {
        if (allSelected) next.delete(person.id);
        else next.add(person.id);
      }
      return next;
    });
  }

  // Eén batch-query voor de avatar-foto's in de tabel.
  const photoMap = usePhotoMap("person", filtered.map((p) => p.id).join(","));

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
        selectedItems={[...selectedIds].map((id) => ({ id }))}
        filterCategoryId={categoryFilterId}
        onFilterChange={changeCategoryFilter}
        onItemsChanged={() => void load()}
        onSelectionClear={() => setSelectedIds(new Set())}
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

      {/* Lijst */}
      <div className="overflow-hidden rounded-xl border border-slate-200">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-white text-left text-xs text-slate-400">
              <tr>
                <th className="px-4 py-3">
                  <input
                    type="checkbox"
                    checked={filtered.length > 0 && filtered.every((person) => selectedIds.has(person.id))}
                    onChange={toggleVisiblePersons}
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
                      checked={selectedIds.has(p.id)}
                      onChange={() => togglePerson(p.id)}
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

