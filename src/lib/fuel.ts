// Brandstof-berekeningen (feature 4.4) — puur: geen DB, geen side-effects.
//
// Twee sporen:
//  - handmatig: tankbeurten (FuelEntry) → verbruik per 100 km + kosten;
//  - automatisch: brandstof-IO-elementen uit IngestPoint.ioData →
//    verbruiksserie en "snelle daling"-detectie (diefstalalert).

// ── Handmatig: tankbeurten ────────────────────────────────

export type FuelEntryLike = {
  liters: number;
  price: number | null;
  km: number;
  at: Date;
};

export type FuelStats = {
  /** Totaal getankte liters over alle beurten */
  totalLiters: number;
  /** Totaal betaalde euro's (alleen beurten met prijs) */
  totalPrice: number;
  /** Aantal tankbeurten */
  count: number;
  /** Verbruik per 100 km over het hele venster (null = onvoldoende data) */
  litersPer100Km: number | null;
  /** Gemiddelde literprijs over beurten met prijs (null = geen prijzen) */
  avgPricePerLiter: number | null;
  /** Afgelegde afstand tussen eerste en laatste beurt (km) */
  distanceKm: number | null;
};

/**
 * Verbruik over het hele venster: gereden afstand = laatste km − eerste km;
 * verbruik = totaal liters over de tussenliggende beurten (de eerste vulling
 * is de start — die telt wél mee omdat die de stand voor het venster zet;
 * praktijk: liters tussen eerste en laatste beurt / afstand).
 *
 * We nemen de liters van beurt 2..n (de vulling na de startstand).
 */
export function fuelStats(entries: FuelEntryLike[]): FuelStats {
  const sorted = [...entries].sort((a, b) => a.km - b.km || a.at.getTime() - b.at.getTime());
  const totalLiters = sorted.reduce((s, e) => s + e.liters, 0);
  const priced = sorted.filter((e) => e.price != null);
  const totalPrice = priced.reduce((s, e) => s + (e.price ?? 0), 0);
  const distanceKm =
    sorted.length >= 2 ? sorted[sorted.length - 1].km - sorted[0].km : null;

  // Verbruik: liters vanaf de tweede beurt (eerste zet de beginstand).
  const consumptionLiters =
    sorted.length >= 2 ? sorted.slice(1).reduce((s, e) => s + e.liters, 0) : null;

  const litersPer100Km =
    consumptionLiters != null && distanceKm != null && distanceKm > 0
      ? Math.round((consumptionLiters / distanceKm) * 100 * 10) / 10
      : null;

  const priceSum = priced.reduce((s, e) => s + (e.price ?? 0), 0);
  const literSum = priced.reduce((s, e) => s + e.liters, 0);
  const avgPricePerLiter =
    literSum > 0 ? Math.round((priceSum / literSum) * 1000) / 1000 : null;

  return {
    totalLiters: Math.round(totalLiters * 100) / 100,
    totalPrice: Math.round(totalPrice * 100) / 100,
    count: sorted.length,
    litersPer100Km,
    avgPricePerLiter,
    distanceKm: distanceKm != null ? Math.round(distanceKm * 10) / 10 : null,
  };
}

// ── Automatisch: IO-serie + daling-detectie ────────────────

export type FuelPoint = {
  sampledAt: Date;
  ioData: unknown;
};

export type FuelSample = { at: Date; value: number };

/** Extraheer de brandstofserie uit ioData-punten voor één IO-ID. */
export function fuelSeries(points: FuelPoint[], ioId: number): FuelSample[] {
  const out: FuelSample[] = [];
  for (const p of points) {
    if (!Array.isArray(p.ioData)) continue;
    for (const el of p.ioData) {
      if (
        el &&
        typeof el === "object" &&
        (el as { id?: unknown }).id === ioId &&
        typeof (el as { value?: unknown }).value === "number"
      ) {
        out.push({ at: p.sampledAt, value: (el as { value: number }).value });
        break; // eerste match per punt
      }
    }
  }
  return out.sort((a, b) => a.at.getTime() - b.at.getTime());
}

export type FuelDrop = {
  from: FuelSample;
  to: FuelSample;
  /** Daling als percentage van de beginwaarde */
  dropPct: number;
  minutes: number;
};

/**
 * Detecteer een snelle daling (diefstalalert): laatste meting daalt met
 * minstens `minDropPct` procent ten opzichte van een eerdere meting binnen
 * `windowMinutes`. Alleen dalingen die niet verklaard worden door een
 * tankbeurt (stijging) tellen — de serie is op tijd gesorteerd.
 */
export function detectFuelDrop(
  series: FuelSample[],
  opts: { minDropPct?: number; windowMinutes?: number } = {}
): FuelDrop | null {
  const minDropPct = opts.minDropPct ?? 15;
  const windowMs = (opts.windowMinutes ?? 30) * 60_000;
  if (series.length < 2) return null;

  const latest = series[series.length - 1];
  // Zoek de meest recente eerdere meting binnen het venster.
  for (let i = series.length - 2; i >= 0; i--) {
    const prev = series[i];
    const deltaMs = latest.at.getTime() - prev.at.getTime();
    if (deltaMs > windowMs) break; // buiten het venster
    if (prev.value <= 0) continue;
    const dropPct = ((prev.value - latest.value) / prev.value) * 100;
    if (dropPct >= minDropPct) {
      return {
        from: prev,
        to: latest,
        dropPct: Math.round(dropPct * 10) / 10,
        minutes: Math.max(1, Math.round(deltaMs / 60_000)),
      };
    }
  }
  return null;
}
