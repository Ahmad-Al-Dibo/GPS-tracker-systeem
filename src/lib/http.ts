// Gedeelde HTTP-helper voor pagina's.
// Vóór deze module herhaalde elke save()-functie dezelfde fetch + json +
// fout-extractie ("data?.error ?? Fout ${status}") + catch → "Netwerkfout".
export type ApiResult<T> =
  | { ok: true; data: T }
  | { ok: false; error: string; /** Alleen bij HTTP-fout; ontbreekt bij netwerk-/parsefouten. */ status?: number };

/** Fetch + JSON + foutafhandeling in één aanroep.
 * Gooit nooit: netwerkfouten worden { ok:false, error:"Netwerkfout" } (status
 * ontbreekt dan — zo kan een aanroeper onderscheid maken tussen HTTP-fouten
 * (bijv. 401-redirect, 5xx-retry) en onbereikbare server). */
export async function apiRequest<T = unknown>(
  url: string,
  init?: RequestInit
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(url, init);
    const data = (await res.json().catch(() => null)) as
      | (T & { error?: string })
      | null;
    if (!res.ok) {
      return { ok: false, error: data?.error ?? `Fout ${res.status}`, status: res.status };
    }
    return { ok: true, data: data as T };
  } catch {
    return { ok: false, error: "Netwerkfout" };
  }
}

/** Gemakkelijke POST/PATCH/DELETE met JSON-body. */
export function jsonRequest(
  method: "POST" | "PATCH" | "DELETE" | "PUT",
  body: unknown
): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

/** Parse een ?limit-parameter veilig (B11-fix): niet-numerieke waarden zoals
 * `?limit=abc` gaven `NaN` → Prisma-validatiefout → HTTP 500. Valt terug op
 * `fallback` en clamp't naar [min, max]. */
export function parseLimit(
  raw: string | null,
  fallback: number,
  min = 1,
  max = 100
): number {
  const n = Number(raw ?? fallback);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(Math.max(Math.floor(n), min), max);
}
