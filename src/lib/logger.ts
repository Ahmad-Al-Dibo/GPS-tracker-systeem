// Structured JSON logging voor de web-app (Phase 2 WP8).
// Vorm: {ts, level, service, msg, ...velden} — nooit geheimen loggen
// (geen wachtwoorden, API-keys, sessie-cookies).
import { randomUUID } from "node:crypto";
import { recordAppError } from "@/lib/error-log";

type Level = "debug" | "info" | "warn" | "error";
type Fields = Record<string, unknown>;

// ── In-memory request-ring voor de developer-pagina ──
// Vangt alle logregels met een reqId (requests + fouten). Max500 entries;
// overleeft geen server-herstart — precies goed voor een debug-view.
export type RequestLogEntry = {
  ts: number;
  level: Level;
  msg: string;
  reqId?: string;
  method?: string;
  path?: string;
  route?: string;
  status?: number;
};

const REQUEST_RING: RequestLogEntry[] = [];
const REQUEST_RING_MAX = 500;

function pushRequestEntry(e: RequestLogEntry) {
  REQUEST_RING.push(e);
  if (REQUEST_RING.length > REQUEST_RING_MAX) REQUEST_RING.shift();
}

/** Laatste N request-logregels (nieuwste eerst). */
export function getRequestLog(limit = 80): RequestLogEntry[] {
  return REQUEST_RING.slice(-limit).reverse();
}

/** Aggregaten voor de grafiek op de developer-pagina. */
export function getRequestStats(windowMinutes = 30) {
  const since = Date.now() - windowMinutes * 60_000;
  const requests = REQUEST_RING.filter((e) => e.msg === "request" && e.ts >= since);
  const problems = REQUEST_RING.filter(
    (e) => e.ts >= since && (e.level === "error" || e.level === "warn")
  );

  // Balken per minuut (nieuwste minuut als laatste)
  const buckets = new Map<number, { count: number; problems: number }>();
  const nowMin = Math.floor(Date.now() / 60_000);
  for (let m = nowMin - (windowMinutes - 1); m <= nowMin; m++) {
    buckets.set(m, { count: 0, problems: 0 });
  }
  for (const e of requests) {
    const b = buckets.get(Math.floor(e.ts / 60_000));
    if (b) b.count++;
  }
  for (const e of problems) {
    const b = buckets.get(Math.floor(e.ts / 60_000));
    if (b) b.problems++;
  }

  // Top-paden
  const byPath = new Map<string, number>();
  for (const e of requests) {
    const p = e.path ?? "onbekend";
    byPath.set(p, (byPath.get(p) ?? 0) + 1);
  }
  const topPaths = [...byPath.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([path, count]) => ({ path, count }));

  return {
    windowMinutes,
    total: requests.length,
    problems: problems.length,
    topPaths,
    buckets: [...buckets.entries()].map(([minute, v]) => ({ minute, ...v })),
  };
}

function emit(level: Level, msg: string, fields: Fields = {}) {
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    service: "gps-web",
    msg,
    ...fields,
  });
  // Ring voor de dev-pagina: elke regel met reqId is request-gerelateerd
  if (typeof fields.reqId === "string") {
    pushRequestEntry({
      ts: Date.now(),
      level,
      msg,
      reqId: fields.reqId,
      method: typeof fields.method === "string" ? fields.method : undefined,
      path: typeof fields.path === "string" ? fields.path : undefined,
      route: typeof fields.route === "string" ? fields.route : undefined,
      status: typeof fields.status === "number" ? fields.status : undefined,
    });
  }
  if (level === "error" || level === "warn") {
    process.stderr.write(line + "\n");
    // Ook in de in-app foutenring voor de developer-pagina (debug-buffer).
    recordAppError(level, msg, fields);
  } else {
    process.stdout.write(line + "\n");
  }
}

export const logger = {
  debug: (msg: string, fields?: Fields) => emit("debug", msg, fields),
  info: (msg: string, fields?: Fields) => emit("info", msg, fields),
  warn: (msg: string, fields?: Fields) => emit("warn", msg, fields),
  error: (msg: string, fields?: Fields) => emit("error", msg, fields),
};

/** Haal of genereer een correlation-id per request (X-Request-Id).
 *  Client-opgegeven waarden worden bekort zodat logstromen niet vervuilen. */
export function correlationId(req: Request): string {
  const incoming = req.headers.get("x-request-id");
  return incoming ? incoming.slice(0, 64) : randomUUID();
}

/** Log een API-aanroep in één regel met correlation-id. */
export function logRequest(
  req: Request,
  reqId: string,
  fields: Fields = {}
) {
  emit("info", "request", {
    reqId,
    method: req.method,
    path: new URL(req.url).pathname,
    ...fields,
  });
}

/** Log een API-fout met correlation-id (zonder gevoelige payload). */
export function logError(reqId: string, msg: string, err: unknown, fields: Fields = {}) {
  emit("error", msg, {
    reqId,
    error: err instanceof Error ? err.message : String(err),
    ...fields,
  });
}
