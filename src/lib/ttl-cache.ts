// Korte TTL-cache voor zelden veranderende leeslijsten (audit B26).
// Per GPS-punt werden regels/geofences/admins opnieuw uit de DB gehaald
// (10 punten/s = 20+ extra queries/s terwijl de inhoud zelden verandert).

type Entry<T> = { at: number; value: T };

const store = new Map<string, Entry<unknown>>();

/**
 * Retourneert de gecachte waarde voor `key`, of laadt hem via `loader` en
 * cache't hem `ttlMs` lang. Niet-geslaagde loads worden NIET gecachet.
 */
export async function cached<T>(
  key: string,
  ttlMs: number,
  loader: () => Promise<T>
): Promise<T> {
  const hit = store.get(key) as Entry<T> | undefined;
  if (hit && Date.now() - hit.at < ttlMs) return hit.value;
  const value = await loader();
  store.set(key, { at: Date.now(), value });
  return value;
}

/** Wist één cache-item (bijv. na een schrijfoperation) of alles. */
export function invalidateCache(key?: string) {
  if (key) store.delete(key);
  else store.clear();
}
