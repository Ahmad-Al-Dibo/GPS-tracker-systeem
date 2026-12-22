// Gedeelde selectie-logica (audit D16): de personen- en voertuigpagina
// kopieerden dezelfde Set-mutaties (toggle, wissen bij filterwijziging,
// "alle zichtbaren selecteren"). Eén hook voor beide.
import { useState } from "react";

export type Selection = {
  selectedIds: Set<string>;
  /** Wissel één id aan/uit. */
  toggle: (id: string) => void;
  /** Selectie legen (bij filterwijziging / acties). */
  clear: () => void;
  /** Selecteer/ontselecteer alle opgegeven (zichtbare) ids. */
  toggleAll: (ids: string[]) => void;
  /** Of alle opgegeven ids geselecteerd zijn (en er minstens één is). */
  hasAll: (ids: string[]) => boolean;
  /** Of één id geselecteerd is. */
  has: (id: string) => boolean;
};

export function useSelection(): Selection {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  return {
    selectedIds,
    toggle: (id) =>
      setSelectedIds((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
    clear: () => setSelectedIds(new Set()),
    toggleAll: (ids) =>
      setSelectedIds((current) => {
        const next = new Set(current);
        const allSelected = ids.length > 0 && ids.every((i) => next.has(i));
        for (const i of ids) {
          if (allSelected) next.delete(i);
          else next.add(i);
        }
        return next;
      }),
    hasAll: (ids) => ids.length > 0 && ids.every((i) => selectedIds.has(i)),
    has: (id) => selectedIds.has(id),
  };
}
