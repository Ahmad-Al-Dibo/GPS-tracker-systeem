// Gedeelde datum-presetlogica (audit D15): de rapport-pagina en het
// history-panel berekenden hun presets apart — met afwijkende semantiek
// (UTC via toISOString vs. lokale middernacht; UTC was bovendien fout rond
// middernacht, zie B17). Eén module, altijd lokale datums.

/** Lokaal YYYY-MM-DD (en-CA) — nooit toISOString() (UTC) voor datumsleutels. */
export function localDateKey(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/** Lokale middernacht van de dag waarin `d` valt. */
export function startOfLocalDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

// ── Rapport-presets (datum-sleutels YYYY-MM-DD voor /api/reports) ──────────

export function reportPresetRange(
  key: string,
  now: Date = new Date()
): { from: string; to: string } {
  switch (key) {
    case "today":
      return { from: localDateKey(now), to: localDateKey(now) };
    case "7d":
      return { from: localDateKey(new Date(now.getTime() - 7 * 86400_000)), to: localDateKey(now) };
    case "30d":
      return { from: localDateKey(new Date(now.getTime() - 30 * 86400_000)), to: localDateKey(now) };
    case "month":
      // Lokale (niet UTC) eerste dag van de maand.
      return {
        from: localDateKey(new Date(now.getFullYear(), now.getMonth(), 1)),
        to: localDateKey(now),
      };
    default:
      return { from: "", to: "" };
  }
}

// ── History-panel-presets (Date-objecten voor datetime-inputs) ─────────────

export function historyPresetRange(
  preset: string,
  now: Date = new Date()
): { from: Date; to: Date } {
  const startOfToday = startOfLocalDay(now);
  switch (preset) {
    case "1h":
      return { from: new Date(now.getTime() - 60 * 60_000), to: now };
    case "today":
      return { from: startOfToday, to: now };
    case "yesterday": {
      const start = new Date(startOfToday);
      start.setDate(start.getDate() - 1);
      return { from: start, to: new Date(startOfToday) };
    }
    case "7d":
      return { from: new Date(now.getTime() - 7 * 24 * 60 * 60_000), to: now };
    default:
      return { from: startOfToday, to: now };
  }
}
