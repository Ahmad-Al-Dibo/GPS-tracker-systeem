"use client";

import { useCallback, useEffect, useState } from "react";
import { apiRequest, jsonRequest } from "@/lib/http";
import { fieldClass, primaryButtonClass } from "@/components/ui";

export type CategoryScope = "vehicle" | "person" | "tracker";

export type EntityCategory = {
  id: string;
  name: string;
  iconEmoji: string;
  description: string | null;
};

export type CategoryEntityRef = {
  id: string;
  recordType?: "source" | "device";
};

type CategoryResponse = { categories: (EntityCategory & { itemCount: number })[] };

type Props = {
  scope: CategoryScope;
  selectedItems: CategoryEntityRef[];
  filterCategoryId: string;
  onFilterChange: (id: string) => void;
  onItemsChanged: () => void;
  onSelectionClear: () => void;
  onError: (message: string | null) => void;
};

const SCOPE_LABEL: Record<CategoryScope, string> = {
  vehicle: "voertuigen",
  person: "personen",
  tracker: "GPS-apparaten",
};

export function CategoryBadges({ categories }: { categories: EntityCategory[] }) {
  if (!categories.length) return null;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {categories.map((category) => (
        <span
          key={category.id}
          title={category.description ?? category.name}
          className="inline-flex items-center gap-1 rounded-full bg-blue-50 px-2 py-0.5 text-[11px] font-medium text-blue-700"
        >
          <span aria-hidden="true">{category.iconEmoji}</span>
          {category.name}
        </span>
      ))}
    </span>
  );
}

export function EntityCategoryControls({
  scope,
  selectedItems,
  filterCategoryId,
  onFilterChange,
  onItemsChanged,
  onSelectionClear,
  onError,
}: Props) {
  const [categories, setCategories] = useState<CategoryResponse["categories"]>([]);
  const [categoriesLoading, setCategoriesLoading] = useState(true);
  const [categoryId, setCategoryId] = useState("");
  const [managerOpen, setManagerOpen] = useState(false);
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ iconEmoji: "📁", name: "", description: "" });

  const loadCategories = useCallback(async () => {
    setCategoriesLoading(true);
    const result = await apiRequest<CategoryResponse>(`/api/categories?scope=${scope}`);
    if (!result.ok) {
      onError(result.error);
    } else {
      setCategories(result.data.categories);
    }
    setCategoriesLoading(false);
  }, [onError, scope]);

  useEffect(() => {
    void loadCategories();
  }, [loadCategories]);

  function startCreate() {
    setEditingId(null);
    setForm({ iconEmoji: "📁", name: "", description: "" });
    setEditorOpen(true);
    setManagerOpen(true);
  }

  function startEdit(category: EntityCategory) {
    setEditingId(category.id);
    setForm({
      iconEmoji: category.iconEmoji,
      name: category.name,
      description: category.description ?? "",
    });
    setEditorOpen(true);
  }

  async function saveCategory() {
    if (!form.name.trim() || !form.iconEmoji.trim()) {
      onError("Vul een categorienaam en symbool in.");
      return;
    }
    setBusy(true);
    onError(null);
    const url = editingId ? `/api/categories/${editingId}` : "/api/categories";
    const body = {
      ...form,
      description: form.description.trim() || null,
      ...(!editingId ? { scope } : {}),
    };
    const result = await apiRequest(url, jsonRequest(editingId ? "PATCH" : "POST", body));
    setBusy(false);
    if (!result.ok) {
      onError(result.error);
      return;
    }
    setEditorOpen(false);
    setEditingId(null);
    await loadCategories();
    onItemsChanged();
  }

  async function deleteCategory(category: EntityCategory) {
    if (!confirm(`Categorie "${category.name}" verwijderen? De categorie wordt ook losgekoppeld van alle items.`)) {
      return;
    }
    setBusy(true);
    onError(null);
    const result = await apiRequest(`/api/categories/${category.id}`, { method: "DELETE" });
    setBusy(false);
    if (!result.ok) {
      onError(result.error);
      return;
    }
    if (filterCategoryId === category.id) onFilterChange("");
    if (categoryId === category.id) setCategoryId("");
    await loadCategories();
    onItemsChanged();
  }

  async function updateAssignments(action: "add" | "remove") {
    if (!categoryId || selectedItems.length === 0) return;
    setBusy(true);
    onError(null);
    const result = await apiRequest("/api/categories/assign", jsonRequest("POST", {
      scope,
      categoryId,
      action,
      items: selectedItems,
    }));
    setBusy(false);
    if (!result.ok) {
      onError(result.error);
      return;
    }
    onSelectionClear();
    onItemsChanged();
  }

  async function deleteSelected() {
    if (selectedItems.length === 0) return;
    if (!confirm(`${selectedItems.length} geselecteerde ${SCOPE_LABEL[scope]} naar de prullenbak verplaatsen?`)) {
      return;
    }
    setBusy(true);
    onError(null);
    const result = await apiRequest("/api/entities/bulk-delete", jsonRequest("POST", {
      scope,
      items: selectedItems,
    }));
    setBusy(false);
    if (!result.ok) {
      onError(result.error);
      return;
    }
    onSelectionClear();
    onItemsChanged();
  }

  return (
    <div className="mb-4 space-y-3">
      <div className="flex flex-col gap-2 rounded-xl border border-slate-200 bg-white p-3 sm:flex-row sm:flex-wrap sm:items-center">
        <label className="flex items-center gap-2 text-sm text-slate-600">
          Filter categorie
          <select
            value={filterCategoryId}
            onChange={(event) => onFilterChange(event.target.value)}
            className={`${fieldClass} sm:w-auto`}
          >
            <option value="">Alle categorieën</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.iconEmoji} {category.name}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          onClick={() => setManagerOpen((open) => !open)}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
        >
          {managerOpen ? "Categorieën sluiten" : "Categorieën beheren"}
        </button>
        <span className="text-sm text-slate-500 sm:ml-auto">
          {selectedItems.length} geselecteerd
        </span>
        <select
          value={categoryId}
          onChange={(event) => setCategoryId(event.target.value)}
          disabled={selectedItems.length === 0 || categoriesLoading || categories.length === 0}
          aria-label="Categorie voor geselecteerde items"
          className={`${fieldClass} sm:w-auto`}
        >
          <option value="">Kies categorie…</option>
          {categories.map((category) => (
            <option key={category.id} value={category.id}>
              {category.iconEmoji} {category.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          onClick={() => void updateAssignments("add")}
          disabled={!categoryId || selectedItems.length === 0 || busy}
          className="rounded-lg bg-blue-600 px-3 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
        >
          Categorie toevoegen
        </button>
        <button
          type="button"
          onClick={() => void updateAssignments("remove")}
          disabled={!categoryId || selectedItems.length === 0 || busy}
          className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
        >
          Categorie verwijderen
        </button>
        <button
          type="button"
          onClick={() => void deleteSelected()}
          disabled={selectedItems.length === 0 || busy}
          className="rounded-lg bg-red-600 px-3 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50"
        >
          Selectie verwijderen
        </button>
      </div>

      {managerOpen && (
        <section className="rounded-xl border border-slate-200 bg-white p-4" aria-label="Categoriebeheer">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-semibold text-slate-900">Categorieën voor {SCOPE_LABEL[scope]}</h2>
              <p className="text-xs text-slate-500">Elke categorie heeft een symbool, naam en beschrijving.</p>
            </div>
            {!editorOpen && (
              <button type="button" onClick={startCreate} className={primaryButtonClass}>
                + Categorie maken
              </button>
            )}
          </div>

          {editorOpen && (
            <div className="mb-4 grid gap-3 rounded-lg bg-slate-50 p-3 sm:grid-cols-[100px_1fr_2fr_auto]">
              <label className="text-xs font-medium text-slate-600">
                Symbool
                <input
                  value={form.iconEmoji}
                  onChange={(event) => setForm({ ...form, iconEmoji: event.target.value })}
                  maxLength={8}
                  aria-label="Categorie-symbool"
                  className={`${fieldClass} mt-1`}
                />
              </label>
              <label className="text-xs font-medium text-slate-600">
                Naam
                <input
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  maxLength={60}
                  className={`${fieldClass} mt-1`}
                />
              </label>
              <label className="text-xs font-medium text-slate-600">
                Beschrijving
                <input
                  value={form.description}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                  maxLength={300}
                  className={`${fieldClass} mt-1`}
                />
              </label>
              <div className="flex items-end gap-2">
                <button type="button" onClick={() => void saveCategory()} disabled={busy} className={primaryButtonClass}>
                  Opslaan
                </button>
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  disabled={busy}
                  className="rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-700"
                >
                  Annuleren
                </button>
              </div>
            </div>
          )}

          {categories.length === 0 && !categoriesLoading ? (
            <p className="text-sm text-slate-500">Nog geen categorieën gemaakt.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {categories.map((category) => (
                <li key={category.id} className="flex flex-wrap items-center gap-3 py-2">
                  <span className="text-xl" aria-hidden="true">{category.iconEmoji}</span>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium text-slate-800">{category.name}</p>
                    <p className="text-xs text-slate-500">{category.description || "Geen beschrijving"}</p>
                  </div>
                  <span className="text-xs text-slate-400">{category.itemCount} items</span>
                  <button
                    type="button"
                    onClick={() => startEdit(category)}
                    disabled={busy}
                    className="text-xs font-medium text-blue-600 hover:underline"
                  >
                    Bewerken
                  </button>
                  <button
                    type="button"
                    onClick={() => void deleteCategory(category)}
                    disabled={busy}
                    className="text-xs font-medium text-red-600 hover:underline"
                  >
                    Verwijderen
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
