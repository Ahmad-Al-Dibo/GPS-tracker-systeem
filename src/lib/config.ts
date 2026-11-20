// Config — centrale configuratie, env-gedreven (defaults gelijk aan vorig gedrag).

// --- Tracking state drempels (zie .env.example) -------------------------------
/** GPS-data wordt als "vers" gezien binnen dit venster na laatste record. */
// Veilige env-int: ongeldige waarden (bv. leeg of tekst) vallen terug op de
// standaard in plaats van NaN-drempels die alle staatberekening breken.
function envInt(name: string, fallback: number): number {
  const n = Number(process.env[name] ?? fallback);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

export const FRESH_ONLINE_S = envInt("FRESH_ONLINE_S", 120);
/** OFFLINE na deze tijd; daartussen stale (laatste positie nog zichtbaar). */
export const FRESH_OFFLINE_S = envInt("FRESH_OFFLINE_S", 900);
/** Hardware-apparaten sturen periodiek batches → ruimere verbindingsvensters. */
export const DEVICE_ONLINE_S = envInt("DEVICE_ONLINE_S", 7200);
export const DEVICE_OFFLINE_S = envInt("DEVICE_OFFLINE_S", 21600);

// --- Legacy (nog in gebruik door presence.ts / oude routes) -------------------
export const OFFLINE_AFTER_MS = 75_000;
export const HEARTBEAT_INTERVAL_MS = 20_000;
export const STALE_MS = 90_000;
