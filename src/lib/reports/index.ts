// Rapport-generatie (feature 4.10-refactor) — de rapportdefinities en
// CSV-conversie zijn uit /api/reports/route.ts gehaald zodat ook de
// rapportplanning-job (lib/jobs/report-dispatch.ts) dezelfde rapporten kan
// bouwen. De route is nu een dunne auth/format-laag om deze lib.
import { prisma } from "@/lib/db";
import { operationalStatusLabel } from "@/lib/vehicle-status";
import { driverScorecards } from "@/lib/drivers";

export type ReportRow = Record<string, string | number | null>;

export type ReportRequester = { id: string; role: string };

type ReportDef = {
  title: string;
  columns: string[];
  build: (from?: string, to?: string) => Promise<ReportRow[]>;
};

// B28: sane cap op rapport-queries (events/taken groeien doorlopend);
// onbeperkte findMany's waren een geheugen/latency-risico.
const REPORT_FETCH_CAP = 10_000;

/** Alle beschikbare rapporttypes (voor validatie + UI-keuzelijst). */
export const REPORT_TYPES = [
  "events",
  "activity",
  "availability",
  "distances",
  "tasks",
  "fuel",
  "drivers",
  "trips",
] as const;
export type ReportType = (typeof REPORT_TYPES)[number];

export function isReportType(v: unknown): v is ReportType {
  return typeof v === "string" && (REPORT_TYPES as readonly string[]).includes(v);
}

type BuildOpts = {
  from?: string;
  to?: string;
  requester: ReportRequester;
};

/** Bouw één rapport; gooit bij onbekend type of query-fout. */
export async function buildReport(
  type: string,
  opts: BuildOpts
): Promise<{ title: string; columns: string[]; rows: ReportRow[] }> {
  const { from, to, requester } = opts;
  const isAdmin = requester.role === "admin";
  const ownerFilter = isAdmin ? {} : { ownerUserId: requester.id };

  const dateFilter = (field: string) => {
    if (!from && !to) return {} as Record<string, unknown>;
    return {
      [field]: {
        ...(from ? { gte: new Date(from) } : {}),
        ...(to ? { lte: new Date(to) } : {}),
      },
    };
  };

  const reports: Record<string, ReportDef> = {
    // 1. Regel-overtredingen
    events: {
      title: "Regel-overtredingen",
      columns: [
        "Voertuig",
        "Regel",
        "Ernst",
        "Status",
        "Start",
        "Einde",
        "Duur(s)",
        "Gemeten",
        "Drempel",
        "Lat",
        "Lon",
      ],
      build: async () => {
        const events = await prisma.event.findMany({
          where: {
            ...dateFilter("startTime"),
            vehicle: { deletedAt: null, ...ownerFilter },
          },
          include: {
            rule: { select: { name: true } },
            vehicle: { select: { name: true, displayName: true } },
          },
          orderBy: { startTime: "desc" },
          // B28: sane cap i.p.v. onbeperkte findMany (geheugen/latency).
          take: REPORT_FETCH_CAP,
        });
        return events.map((e) => ({
          Voertuig: e.vehicle.displayName ?? e.vehicle.name,
          Regel: e.rule.name,
          Ernst: e.severity,
          Status: e.status,
          Start: e.startTime.toISOString(),
          Einde: e.endTime?.toISOString() ?? "",
          "Duur(s)": e.durationSec ?? "",
          Gemeten: e.measuredValue ?? "",
          Drempel: e.threshold ?? "",
          Lat: e.latitude ?? "",
          Lon: e.longitude ?? "",
        }));
      },
    },

    // 2. Voertuigactiviteit
    activity: {
      title: "Voertuigactiviteit",
      columns: [
        "Voertuig",
        "Groep",
        "Kenteken",
        "OperationeleStatus",
        "LaatsteLat",
        "LaatsteLon",
        "SnelheidKmh",
        "LaatstGezien",
        "Status",
      ],
      build: async () => {
        const sources = await prisma.ingestSource.findMany({
          where: { deletedAt: null, ...ownerFilter },
          orderBy: { name: "asc" },
          take: REPORT_FETCH_CAP,
        });
        const now = Date.now();
        return sources.map((s) => {
          const age = now - s.receivedAt.getTime();
          const status =
            s.latitude == null ? "no_fix" : age > 120_000 ? "offline" : "online";
          return {
            Voertuig: s.displayName ?? s.name,
            Groep: s.vehicleGroup ?? "",
            Kenteken: s.licensePlate ?? "",
            OperationeleStatus: operationalStatusLabel(s.operationalStatus),
            LaatsteLat: s.latitude ?? "",
            LaatsteLon: s.longitude ?? "",
            SnelheidKmh: s.speedMps != null ? (s.speedMps * 3.6).toFixed(1) : "",
            LaatstGezien: s.receivedAt.toISOString(),
            Status: status,
          };
        });
      },
    },

    // 3. Tracker-beschikbaarheid
    availability: {
      title: "Tracker-beschikbaarheid",
      columns: ["Voertuig", "Bron", "LaatstGezien", "Leeftijd(s)", "GPS-punten"],
      build: async () => {
        const sources = await prisma.ingestSource.findMany({
          where: { deletedAt: null, ...ownerFilter },
          orderBy: { name: "asc" },
          take: REPORT_FETCH_CAP,
        });
        const now = Date.now();
        // Eén groupBy in plaats van een count per voertuig (B6-fix: N+1).
        const counts = await prisma.ingestPoint.groupBy({
          by: ["sourceId"],
          where: { sourceId: { in: sources.map((s) => s.id) } },
          _count: { _all: true },
        });
        const countBySource = new Map(counts.map((c) => [c.sourceId, c._count._all]));
        return sources.map((s) => ({
          Voertuig: s.displayName ?? s.name,
          Bron: s.trackerSource ?? "app",
          LaatstGezien: s.receivedAt.toISOString(),
          "Leeftijd(s)": Math.floor((now - s.receivedAt.getTime()) / 1000),
          "GPS-punten": countBySource.get(s.id) ?? 0,
        }));
      },
    },

    // 4. Kilometerstanden
    distances: {
      title: "Kilometerstanden",
      columns: [
        "Voertuig",
        "Kenteken",
        "StartKm",
        "HuidigeKm",
        "TotaalGeredenKm",
        "LaatsteBerekening",
      ],
      build: async () => {
        const sources = await prisma.ingestSource.findMany({
          where: { deletedAt: null, ...ownerFilter },
          orderBy: { name: "asc" },
          take: REPORT_FETCH_CAP,
        });
        return sources.map((s) => ({
          Voertuig: s.displayName ?? s.name,
          Kenteken: s.licensePlate ?? "",
          StartKm: s.startingKm != null ? s.startingKm.toFixed(1) : "",
          HuidigeKm: s.currentKm != null ? s.currentKm.toFixed(1) : "",
          TotaalGeredenKm:
            s.totalDistanceKm != null ? s.totalDistanceKm.toFixed(2) : "",
          LaatsteBerekening: s.lastCalcAt?.toISOString() ?? "",
        }));
      },
    },

    // 5. Taken
    tasks: {
      title: "Takenoverzicht",
      columns: [
        "Titel",
        "Status",
        "Prioriteit",
        "Voertuig",
        "ToegewezenAan",
        "AangemaaktDoor",
        "Vervaldatum",
        "TeLaat",
        "AangemaaktOp",
        "AfgerondOp",
      ],
      build: async () => {
        const tasks = await prisma.task.findMany({
          where: {
            ...dateFilter("createdAt"),
            ...(isAdmin
              ? {}
              : {
                  OR: [{ assigneeId: requester.id }, { creatorId: requester.id }],
                }),
          },
          include: {
            vehicle: { select: { name: true, displayName: true } },
            assignee: { select: { username: true } },
            creator: { select: { username: true } },
          },
          orderBy: [{ priority: "desc" }, { dueDate: "asc" }],
          take: REPORT_FETCH_CAP,
        });
        const now = Date.now();
        return tasks.map((t) => ({
          Titel: t.title,
          Status: t.status,
          Prioriteit: t.priority,
          Voertuig: t.vehicle ? t.vehicle.displayName ?? t.vehicle.name : "",
          ToegewezenAan: t.assignee?.username ?? "",
          AangemaaktDoor: t.creator.username,
          Vervaldatum: t.dueDate?.toISOString() ?? "",
          TeLaat:
            t.status === "overdue" ||
            (t.dueDate != null && t.dueDate.getTime() < now && ["open", "in_progress"].includes(t.status))
              ? "ja"
              : "nee",
          AangemaaktOp: t.createdAt.toISOString(),
          AfgerondOp: t.completedAt?.toISOString() ?? "",
        }));
      },
    },

    // 6. Brandstof (feature 4.4)
    fuel: {
      title: "Brandstof & verbruik",
      columns: [
        "Voertuig",
        "Datum",
        "Liters",
        "Prijs",
        "KmStand",
        "Notitie",
        "IngevoerdDoor",
      ],
      build: async () => {
        const entries = await prisma.fuelEntry.findMany({
          where: {
            ...dateFilter("at"),
            vehicle: { deletedAt: null, ...ownerFilter },
          },
          include: {
            vehicle: { select: { name: true, displayName: true } },
            creator: { select: { username: true } },
          },
          orderBy: { at: "desc" },
          take: REPORT_FETCH_CAP,
        });
        return entries.map((e) => ({
          Voertuig: e.vehicle.displayName ?? e.vehicle.name,
          Datum: e.at.toISOString(),
          Liters: e.liters,
          Prijs: e.price != null ? e.price.toFixed(2) : "",
          KmStand: e.km,
          Notitie: e.note ?? "",
          IngevoerdDoor: e.creator.username,
        }));
      },
    },

    // 7. Chauffier-scorecards (feature 4.5)
    drivers: {
      title: "Chauffier-scorecards",
      columns: [
        "Chauffeur",
        "Voertuigen",
        "MeldingenTotaal",
        "Snelheid",
        "Geofence",
        "Overig",
        "TakenToegekend",
        "TakenKlaar",
        "TakenOverTijd",
        "Score",
        "FleetRang",
      ],
      build: async () => {
        const cards = await driverScorecards(
          { from: from ?? undefined, to: to ?? undefined },
          { skipFleetRank: false }
        );
        return cards.map((c) => ({
          Chauffeur: c.person.name,
          Voertuigen: c.vehicles.map((v) => v.name).join(", "),
          MeldingenTotaal: c.events.total,
          Snelheid: c.events.speeding,
          Geofence: c.events.geofence,
          Overig: c.events.other,
          TakenToegekend: c.tasks.assigned,
          TakenKlaar: c.tasks.done,
          TakenOverTijd: c.tasks.overdue,
          Score: c.score,
          FleetRang: c.fleetRank ? `${c.fleetRank.rank}/${c.fleetRank.total}` : "—",
        }));
      },
    },

    // 8. Ritten (feature 4.3)
    trips: {
      title: "Ritten",
      columns: [
        "Voertuig",
        "Start",
        "Einde",
        "DuurMin",
        "AfstandKm",
        "MaxSnelheidKmh",
        "Status",
        "StartLat",
        "StartLon",
        "EindLat",
        "EindLon",
      ],
      build: async () => {
        const trips = await prisma.trip.findMany({
          where: {
            vehicle: { deletedAt: null, ...ownerFilter },
            ...(from || to ? dateFilter("startedAt") : {}),
          },
          include: {
            vehicle: { select: { name: true, displayName: true } },
          },
          orderBy: { startedAt: "desc" },
          take: REPORT_FETCH_CAP,
        });
        return trips.map((t) => ({
          Voertuig: t.vehicle.displayName ?? t.vehicle.name,
          Start: t.startedAt.toISOString(),
          Einde: t.endedAt?.toISOString() ?? "",
          DuurMin:
            t.durationS != null ? Math.round(t.durationS / 60) : "",
          AfstandKm: (t.distanceM / 1000).toFixed(2),
          MaxSnelheidKmh: t.maxSpeedKmh ?? "",
          Status: t.endedAt ? "afgerond" : "rijdt nog",
          StartLat: t.startLat ?? "",
          StartLon: t.startLon ?? "",
          EindLat: t.endLat ?? "",
          EindLon: t.endLon ?? "",
        }));
      },
    },
  };

  const report = reports[type];
  if (!report) {
    throw new Error(`Onbekend rapporttype: ${type}`);
  }
  const rows = await report.build(opts.from, opts.to);
  return { title: report.title, columns: report.columns, rows };
}

/**
 * Rows → CSV-string (met BOM; formule-injectiebeveiliging: cellen die
 * beginnen met =, +, - of @ krijgen een voorafgaande apostrof —
 * CSV-injection-bescherming).
 */
export function toCsv(columns: string[], rows: ReportRow[]): string {
  const sanitizeCell = (s: string) => (/^[=+\-@\t\r]/.test(s) ? `'${s}` : s);
  const header = columns.map(sanitizeCell).join(";");
  const csvRows = rows.map((r) =>
    columns
      .map((c) => {
        const v = r[c];
        const s = sanitizeCell(v == null ? "" : String(v));
        return s.includes(";") || s.includes('"') || s.includes("\n")
          ? `"${s.replace(/"/g, '""')}"`
          : s;
      })
      .join(";")
  );
  return "\uFEFF" + [header, ...csvRows].join("\r\n") + "\r\n";
}
