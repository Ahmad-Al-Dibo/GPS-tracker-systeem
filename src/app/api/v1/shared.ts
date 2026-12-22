// Gedeelde laag voor de publieke API v1 (feature 4.9):
//  - key-auth via X-API-Key (of Authorization: Bearer) met scope-check;
//  - consistente foutvorm: { error: { code, message } };
//  - cursor-paginatie: { data: [...], nextCursor }.
// De proxy maakt /api/v1/* sessieloos (key-auth in de handler); handlers
// blijven hun eigen authenticatie draaien (defence-in-depth).
import { NextRequest, NextResponse } from "next/server";
import { validateApiKey, hasScope, type V1Scope } from "@/lib/api-keys";
import { createRateLimiter } from "@/lib/rate-limit";
import type { ApiKey, User } from "@prisma/client";

// Eigen limiter voor derden: strenger dan de interne ingest-limiet.
const v1Limiter = createRateLimiter(60 * 60_000);
const V1_MAX_PER_HOUR = 600;

export type V1KeyContext = ApiKey & { user: User };

export type V1ErrorBody = {
  error: { code: string; message: string };
};

/** Consistente foutvorm van de v1-API. */
export function v1Error(code: string, message: string, status: number): NextResponse {
  const body: V1ErrorBody = { error: { code, message } };
  return NextResponse.json(body, { status });
}

/**
 * Authenticeer de API-key en controleer de scope. Retourneert de context of
 * een fout-response (401 ongeldige key, 403 onvoldoende scope, 429 rate-limit).
 */
export async function requireV1Key(
  req: NextRequest,
  scope: V1Scope
): Promise<{ key: V1KeyContext } | { res: NextResponse }> {
  const raw =
    req.headers.get("x-api-key") ??
    req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");

  if (!raw) {
    return { res: v1Error("unauthorized", "X-API-key ontbreekt", 401) };
  }

  const key = await validateApiKey(raw);
  if (!key) {
    return { res: v1Error("unauthorized", "Ongeldige of ingetrokken API-key", 401) };
  }

  // Rate-limit per key (gewogen per aanroep = 1).
  const limiterKey = `v1:${key.id}`;
  if (v1Limiter.isLimited(limiterKey, V1_MAX_PER_HOUR)) {
    return {
      res: v1Error("rate_limited", "Te veel aanroepen; probeer later opnieuw", 429),
    };
  }
  v1Limiter.record(limiterKey);

  if (!hasScope(key, scope)) {
    return {
      res: v1Error(
        "insufficient_scope",
        `Deze key mist de scope "${scope}"`,
        403
      ),
    };
  }

  return { key };
}

// ── Cursor-paginatie ──

export const V1_DEFAULT_LIMIT = 50;
export const V1_MAX_LIMIT = 200;

export function parseV1Limit(raw: string | null): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 1) return V1_DEFAULT_LIMIT;
  return Math.min(Math.floor(n), V1_MAX_LIMIT);
}

/** Cursor = base64url van "createdAtIso|id" (stabiele sortering). */
export function encodeCursor(createdAt: Date, id: string): string {
  return Buffer.from(`${createdAt.toISOString()}|${id}`).toString("base64url");
}

export function decodeCursor(
  raw: string | null
): { createdAt: Date; id: string } | null {
  if (!raw) return null;
  try {
    const [iso, id] = Buffer.from(raw, "base64url").toString("utf8").split("|");
    const createdAt = new Date(iso);
    if (!id || Number.isNaN(createdAt.getTime())) return null;
    return { createdAt, id };
  } catch {
    return null;
  }
}

/**
 * Bouw het paginatie-antwoord: geeft `rows` (max limit+1 gehaald) terug met
 * `nextCursor` als er meer zijn. `createdAt` wordt naar een ISO-string
 * geconverteerd; de rest van de rij blijft ongewijzigd.
 */
export function v1Page<T extends { id: string; createdAt: Date }>(
  rows: T[],
  limit: number
): {
  data: Array<Omit<T, "createdAt"> & { createdAt: string }>;
  nextCursor: string | null;
} {
  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const last = page[page.length - 1];
  return {
    data: page.map((r) => ({
      ...r,
      createdAt: r.createdAt.toISOString(),
    })),
    nextCursor: hasMore && last ? encodeCursor(last.createdAt, last.id) : null,
  };
}
