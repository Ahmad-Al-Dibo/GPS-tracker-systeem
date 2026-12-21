// RDW Open Data lookup (feature 4.13) — publieke Socrata-API, geen key nodig.
// Server-side (centrale rate-limit, geen extern verkeer vanuit de browser).
// Bronnen:
//  - Gekentekende voertuigen: m9d7-ebf2 (merk, type, kleur, APK-datum)
//  - Brandstof: 8ys7-d773 (brandstof_omschrijving; hybride = meerdere rijen)
//
// Kanttekeningen:
//  - Kenteken moet genormaliseerd zijn (hoofdletters, zonder streepjes) —
//    de API vergelijkt exact en geeft bij een onbekend kenteken gewoon [].
//  - Waarden komen als tekst binnen ("20280126"); `_dt`-kolommen geven ISO.

export type RdwResult = {
  kenteken: string;
  merk: string | null;
  type: string | null;
  voertuigsoort: string | null;
  kleur: string | null;
  /** APK-vervaldatum als Date (uit `vervaldatum_apk_dt` of `vervaldatum_apk`) */
  apkExpiresAt: Date | null;
  /** Brandstof-omschrijving (eerste rij; hybride kan meerdere hebben) */
  fuelType: string | null;
  catalogusprijs: string | null;
  datumEersteToelating: Date | null;
  source: "rdw";
};

const FETCH_TIMEOUT_MS = 8_000;
const HEADERS = {
  Accept: "application/json",
  "User-Agent": "GPSManager/1.0 (self-hosted fleet management)",
};

/** Normaliseer een kenteken naar de RDW-vorm: hoofdletters, zonder streepjes. */
export function normalizeKenteken(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

/** Geldig NL-kenteken na normalisatie: 6 tekens (oude stijl) of 8 (nieuw). */
export function isValidKenteken(normalized: string): boolean {
  return /^[A-Z0-9]{6}$/.test(normalized) || /^[A-Z0-9]{8}$/.test(normalized);
}

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/** Parse RDW-datum: ISO (`_dt`) of `YYYYMMDD`. */
function parseRdwDate(iso: string | undefined, compact: string | undefined): Date | null {
  if (iso) {
    const d = new Date(iso);
    if (!Number.isNaN(d.getTime())) return d;
  }
  if (compact && /^\d{8}$/.test(compact)) {
    const d = new Date(
      `${compact.slice(0, 4)}-${compact.slice(4, 6)}-${compact.slice(6, 8)}T00:00:00`
    );
    if (!Number.isNaN(d.getTime())) return d;
  }
  return null;
}

async function fetchJson(url: string): Promise<Record<string, unknown>[]> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal, headers: HEADERS });
    if (!res.ok) throw new Error(`RDW HTTP ${res.status}`);
    return (await res.json()) as Record<string, unknown>[];
  } finally {
    clearTimeout(t);
  }
}

/**
 * Zoek een kenteken op bij de RDW. Retourneert null bij een onbekend
 * kenteken (lege lijst = de API-vorm voor "niet gevonden").
 * Gooit bij netwerk-/timeout-fouten (de route geeft dan502).
 */
export async function lookupKenteken(input: string): Promise<RdwResult | null> {
  const kenteken = normalizeKenteken(input);
  if (!isValidKenteken(kenteken)) return null;

  const base = "https://opendata.rdw.nl/resource/m9d7-ebf2.json";
  const rows = await fetchJson(
    `${base}?kenteken=${encodeURIComponent(kenteken)}&$limit=1`
  );
  if (rows.length === 0) return null;
  const row = rows[0];

  // Brandstof: aparte dataset (hybride = meerdere rijen → eerste nemen).
  let fuelType: string | null = null;
  try {
    const fuelRows = await fetchJson(
      `https://opendata.rdw.nl/resource/8ys7-d773.json?kenteken=${encodeURIComponent(kenteken)}&$limit=5`
    );
    fuelType = fuelRows.map((f) => str(f.brandstof_omschrijving)).find((v) => v) ?? null;
  } catch {
    // Brandstof is optioneel — basisgegevens blijven geldig.
  }

  return {
    kenteken: str(row.kenteken) ?? kenteken,
    merk: str(row.merk),
    type: str(row.handelsbenaming) ?? str(row.type),
    voertuigsoort: str(row.voertuigsoort),
    kleur: str(row.eerste_kleur),
    apkExpiresAt: parseRdwDate(
      str(row.vervaldatum_apk_dt) ?? undefined,
      str(row.vervaldatum_apk) ?? undefined
    ),
    fuelType,
    catalogusprijs: str(row.catalogusprijs),
    datumEersteToelating: parseRdwDate(
      str(row.datum_eerste_toelating_dt) ?? undefined,
      str(row.datum_eerste_toelating) ?? undefined
    ),
    source: "rdw",
  };
}
