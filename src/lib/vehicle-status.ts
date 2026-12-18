// Operationele voertuig-statussen (feature 4.1) — de levenscyclus náást de
// signaalstatus (recent/stale/offline): wáárom een voertuig stilstaat.
// Gedeeld door API (response/labels) en UI (badges, filter, marker-kleuren).

export const OPERATIONAL_STATUSES = [
  "in_bedrijf",
  "onderhoud",
  "stilgezet",
  "afgeschreven",
  "beschikbaar",
] as const;

export type OperationalStatus = (typeof OPERATIONAL_STATUSES)[number];

export function isOperationalStatus(v: unknown): v is OperationalStatus {
  return typeof v === "string" && (OPERATIONAL_STATUSES as readonly string[]).includes(v);
}

export const OPERATIONAL_STATUS_LABELS: Record<OperationalStatus, string> = {
  in_bedrijf: "In bedrijf",
  onderhoud: "Onderhoud",
  stilgezet: "Stilgezet",
  afgeschreven: "Afgeschreven",
  beschikbaar: "Beschikbaar voor verhuur",
};

/** Badge-/marker-kleuren per status (Tailwind-klasse-stroken). */
export const OPERATIONAL_STATUS_COLORS: Record<OperationalStatus, string> = {
  in_bedrijf: "bg-green-50 text-green-700",
  onderhoud: "bg-amber-50 text-amber-700",
  stilgezet: "bg-slate-100 text-slate-600",
  afgeschreven: "bg-red-50 text-red-700",
  beschikbaar: "bg-blue-50 text-blue-700",
};

export function operationalStatusLabel(v: unknown): string {
  return isOperationalStatus(v) ? OPERATIONAL_STATUS_LABELS[v] : OPERATIONAL_STATUS_LABELS.in_bedrijf;
}
