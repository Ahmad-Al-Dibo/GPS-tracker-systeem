// Gedeelde in-memory ringbuffer (audit D17): de request-ring in logger.ts en
// de foutenring in error-log.ts kopieerden hetzelfde mechanisme ("laatste N
// bewaren + slice(-n).reverse()"). Beide ringen blijven apart (verschillende
// inhoud: requests vs. alle warn/error), wél één implementatie.

export type Ring<T> = {
  /** Voeg toe; overschrijdt `max` dan valt de oudste entry af. */
  push: (entry: T) => void;
  /** Laatste N entries, nieuwste eerst. */
  tail: (limit?: number) => T[];
  /** Alle entries in oorspronkelijke volgorde (kopie) — voor filter/aggregatie. */
  entries: () => T[];
  size: () => number;
};

export function createRing<T>(max: number): Ring<T> {
  const items: T[] = [];
  return {
    push(entry) {
      items.push(entry);
      if (items.length > max) items.shift();
    },
    tail(limit = 100) {
      return items.slice(-limit).reverse();
    },
    entries() {
      return [...items];
    },
    size() {
      return items.length;
    },
  };
}
