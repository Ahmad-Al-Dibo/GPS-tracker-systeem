// API-key service: genereren, hashen, valideren
// Best practice: nooit raw key opslaan — alleen SHA-256 hash + prefix
import { createHash, randomBytes } from "crypto";
import { prisma } from "@/lib/db";

export const API_KEY_PREFIX = "gpta_";

// ── Publieke API v1 (feature 4.9) ──
/** Alle scopes die een key kan hebben. */
export const V1_SCOPES = ["vehicles:read", "events:read"] as const;
export type V1Scope = (typeof V1_SCOPES)[number];

export function isV1Scope(v: unknown): v is V1Scope {
  return typeof v === "string" && (V1_SCOPES as readonly string[]).includes(v);
}

/** Heeft de key deze scope? (leeg scopes-array = geen v1-toegang) */
export function hasScope(
  key: { scopes?: string[] } | null | undefined,
  scope: V1Scope
): boolean {
  return !!key?.scopes?.includes(scope);
}

/** Genereert een nieuwe raw API-key (alleen 1× zichtbaar voor de gebruiker). */
export function generateApiKey(): { raw: string; hash: string; prefix: string } {
  const raw = API_KEY_PREFIX + randomBytes(24).toString("hex");
  const hash = sha256(raw);
  const prefix = raw.slice(0, API_KEY_PREFIX.length + 6) + "…";
  return { raw, hash, prefix };
}

export function sha256(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

/** Zoekt een actieve key op hash; updated last_used_at. */
export async function validateApiKey(rawKey: string) {
  if (!rawKey || !rawKey.startsWith(API_KEY_PREFIX)) return null;
  const keyHash = sha256(rawKey);

  const key = await prisma.apiKey.findUnique({
    where: { keyHash },
    include: { user: true },
  });

  if (!key || !key.isActive || key.revokedAt) return null;

  // Fire-and-forget last_used_at
  prisma.apiKey
    .update({ where: { id: key.id }, data: { lastUsedAt: new Date() } })
    .catch(() => {});

  return key;
}
