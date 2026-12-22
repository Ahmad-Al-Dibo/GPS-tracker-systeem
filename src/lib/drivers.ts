// Chauffier-scorecards (feature 4.5) — aggregatie over bestaande tabellen:
//  - events op de voertuigen waaraan de persoon gekoppeld is (VehiclePerson,
//    met `since` als begin van de toerekening);
//  - taken die aan de chauffeur zijn toegewezen — gematcht via hetzelfde
//    e-mailadres (Person.email ↔ User.email; tot er een expliciete
//    Person↔User-relatie is);
//  - eindscore 0–100 met vergelijking binnen de vloot.
import { prisma } from "@/lib/db";

export type ScoreBreak = { label: string; delta: number };

export type DriverScorecard = {
  person: { id: string; name: string };
  vehicles: { id: string; name: string; since: string | null }[];
  period: { from: string; to: string };
  events: { total: number; speeding: number; geofence: number; other: number };
  tasks: { assigned: number; done: number; overdue: number; open: number };
  /** Gereden afstand — null tot ritdetectie (feature 4.3) beschikbaar is. */
  distanceKm: number | null;
  score: number;
  breakdown: ScoreBreak[];
  fleetRank: { rank: number; total: number } | null;
};

const PENALTIES = {
  speedingEvent: 5,
  geofenceEvent: 3,
  otherEvent: 2,
  overdueTask: 10,
  openTask: 2,
} as const;

type Period = { from?: string; to?: string };

function windowFilter(field: string, period: Period) {
  if (!period.from && !period.to) return {} as Record<string, unknown>;
  return {
    [field]: {
      ...(period.from ? { gte: new Date(period.from) } : {}),
      ...(period.to ? { lte: new Date(period.to) } : {}),
    },
  };
}

/** Event-helft bepalen: snelheid (conditie op speed_kmh) vs geofence. */
function classifyRule(conditions: { field: string; operator: string }[], hasGeofence: boolean): "speeding" | "geofence" | "other" {
  if (conditions.some((c) => c.field === "speed_kmh")) return "speeding";
  if (
    hasGeofence ||
    conditions.some((c) => c.operator === "enters_geofence" || c.operator === "leaves_geofence")
  ) {
    return "geofence";
  }
  return "other";
}

/** Scorecard voor één chauffeur (met optioneel fleetRank). */
export async function driverScorecard(
  personId: string,
  period: Period = {},
  opts: { withFleetRank?: boolean } = {}
): Promise<DriverScorecard | null> {
  const person = await prisma.person.findUnique({
    where: { id: personId },
    select: { id: true, name: true, email: true, deletedAt: true },
  });
  if (!person || person.deletedAt) return null;

  // Koppelingen met voertuigen (vanaf `since`).
  const links = await prisma.vehiclePerson.findMany({
    where: { personId },
    include: {
      vehicle: {
        select: { id: true, name: true, displayName: true, deletedAt: true },
      },
    },
  });
  const activeLinks = links.filter((l) => !l.vehicle.deletedAt);
  const vehicleIds = activeLinks.map((l) => l.vehicleId);

  // ── Events op de gekoppelde voertuigen ──
  const events =
    vehicleIds.length > 0
      ? await prisma.event.findMany({
          where: {
            vehicleId: { in: vehicleIds },
            ...windowFilter("startTime", period),
          },
          select: {
            vehicleId: true,
            startTime: true,
            rule: {
              select: {
                conditions: { select: { field: true, operator: true } },
                geofenceId: true,
              },
            },
          },
          take: 5000,
        })
      : [];

  // Toerekening: alleen events vanaf de `since` van de desbetreffende
  // koppeling (geen since = altijd).
  const sinceByVehicle = new Map(
    activeLinks.map((l) => [l.vehicleId, l.since ? l.since.getTime() : null])
  );
  const counted = events.filter((e) => {
    const since = sinceByVehicle.get(e.vehicleId);
    return since == null || e.startTime.getTime() >= since;
  });

  const ev = { total: counted.length, speeding: 0, geofence: 0, other: 0 };
  for (const e of counted) {
    const kind = classifyRule(
      e.rule.conditions.map((c) => ({ field: c.field, operator: c.operator })),
      e.rule.geofenceId != null
    );
    ev[kind]++;
  }

  // ── Taken: match persoon ↔ gebruiker via e-mail ──
  const tasks = { assigned: 0, done: 0, overdue: 0, open: 0 };
  if (person.email) {
    const user = await prisma.user.findUnique({
      where: { email: person.email },
      select: { id: true },
    });
    if (user) {
      const assigned = await prisma.task.findMany({
        where: {
          assigneeId: user.id,
          ...windowFilter("createdAt", period),
        },
        select: { status: true, dueDate: true },
        take: 2000,
      });
      const now = Date.now();
      for (const t of assigned) {
        tasks.assigned++;
        if (t.status === "done") tasks.done++;
        else if (t.status === "overdue") tasks.overdue++;
        else if (
          t.dueDate != null &&
          t.dueDate.getTime() < now &&
          ["open", "in_progress"].includes(t.status)
        ) {
          tasks.overdue++; // over tijd maar nog niet gemarkeerd
        } else {
          tasks.open++;
        }
      }
    }
  }

  // ── Score ──
  const breakdown: ScoreBreak[] = [];
  let penalty = 0;
  const add = (label: string, count: number, per: number) => {
    const delta = count * per;
    if (count > 0) {
      penalty += delta;
      breakdown.push({ label: `${count}× ${label}`, delta: -delta });
    }
  };
  add("snelheidsovertreding", ev.speeding, PENALTIES.speedingEvent);
  add("geofence-melding", ev.geofence, PENALTIES.geofenceEvent);
  add("overige melding", ev.other, PENALTIES.otherEvent);
  add("taak over tijd", tasks.overdue, PENALTIES.overdueTask);
  add("taak nog open", tasks.open, PENALTIES.openTask);
  const score = Math.max(0, Math.min(100, 100 - penalty));

  // ── Fleet-rank (alle chauffeurs met koppelingen) ──
  let fleetRank: { rank: number; total: number } | null = null;
  if (opts.withFleetRank !== false) {
    const all = await driverScorecards(period, { skipFleetRank: true });
    if (all.length > 0) {
      const sorted = [...all].sort((a, b) => b.score - a.score);
      const idx = sorted.findIndex((s) => s.person.id === personId);
      if (idx >= 0) fleetRank = { rank: idx + 1, total: sorted.length };
    }
  }

  return {
    person: { id: person.id, name: person.name },
    vehicles: activeLinks.map((l) => ({
      id: l.vehicle.id,
      name: l.vehicle.displayName ?? l.vehicle.name,
      since: (l.since ?? l.createdAt).toISOString(),
    })),
    period: {
      from: period.from ?? new Date(0).toISOString(),
      to: period.to ?? new Date().toISOString(),
    },
    events: ev,
    tasks,
    distanceKm: null, // wacht op ritdetectie (4.3)
    score,
    breakdown,
    fleetRank,
  };
}

/** Scorecards voor alle chauffeurs (personen met actieve voertuigkoppeling). */
export async function driverScorecards(
  period: Period = {},
  opts: { skipFleetRank?: boolean } = {}
): Promise<DriverScorecard[]> {
  const links = await prisma.vehiclePerson.findMany({
    where: { vehicle: { deletedAt: null } },
    select: { personId: true },
    distinct: ["personId"],
    take: 200,
  });
  const out: DriverScorecard[] = [];
  for (const l of links) {
    const card = await driverScorecard(l.personId, period, {
      withFleetRank: false,
      ...opts,
    });
    if (card) out.push(card);
  }
  return out;
}
