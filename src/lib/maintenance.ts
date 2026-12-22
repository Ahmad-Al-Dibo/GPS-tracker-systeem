// Onderhouds-berekeningen (feature 4.2) — gedeeld door de API (status in de
// lijst) en de maintenance-job. Puur: geen DB, geen side-effects.

export type MaintenanceState = "ok" | "soon" | "overdue";

/** Drempel "naderend" in km en dagen. */
export const SOON_KM = 1000;
export const SOON_DAYS = 30;

export type ScheduleLike = {
  intervalKm: number | null;
  intervalDays: number | null;
  nextDueKm: number | null;
  nextDueAt: Date | null;
};

export type ScheduleEval = {
  state: MaintenanceState;
  /** Resterende kilometers tot de vervaldatum (null = geen km-interval) */
  remainingKm: number | null;
  /** Resterende dagen tot de vervaldatum (null = geen tijd-interval) */
  remainingDays: number | null;
};

/**
 * Bereken de status van een onderhoudsregel tegen de huidige km-stand/tijd.
 * overdue: vervaldatum voorbij (km-stand ≥ nextDueKm of nu ≥ nextDueAt).
 * soon:   binnen SOON_KM km of SOON_DAYS dagen.
 */
export function scheduleState(
  schedule: ScheduleLike,
  currentKm: number | null,
  now: Date = new Date()
): ScheduleEval {
  const remainingKm =
    schedule.nextDueKm != null && currentKm != null
      ? Math.round(schedule.nextDueKm - currentKm)
      : null;
  const remainingDays =
    schedule.nextDueAt != null
      ? Math.ceil((schedule.nextDueAt.getTime() - now.getTime()) / 86_400_000)
      : null;

  let state: MaintenanceState = "ok";
  if (
    (remainingKm != null && remainingKm <= 0) ||
    (remainingDays != null && remainingDays <= 0)
  ) {
    state = "overdue";
  } else if (
    (remainingKm != null && remainingKm <= SOON_KM) ||
    (remainingDays != null && remainingDays <= SOON_DAYS)
  ) {
    state = "soon";
  }
  return { state, remainingKm, remainingDays };
}

/** NL-labels voor de states (UI + meldingen). */
export const STATE_LABELS: Record<MaintenanceState, string> = {
  ok: "Op tijd",
  soon: "Nadert",
  overdue: "Vervallen",
};

/** Bereken de nieuwe vervaldatums na een beurt of interval-wijziging. */
export function nextDueFrom(
  intervalKm: number | null,
  intervalDays: number | null,
  currentKm: number | null,
  now: Date = new Date()
): { nextDueKm: number | null; nextDueAt: Date | null } {
  return {
    nextDueKm:
      intervalKm != null && currentKm != null
        ? Math.round((currentKm + intervalKm) * 10) / 10
        : null,
    nextDueAt:
      intervalDays != null
        ? new Date(now.getTime() + intervalDays * 86_400_000)
        : null,
  };
}
