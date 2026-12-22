// Auth-helpers: DB-sessie in httpOnly cookie
import { cookies } from "next/headers";
import { randomUUID } from "crypto";
import { prisma } from "@/lib/db";

export const SESSION_COOKIE = "gps_session_id";
// Sessieduur:7 dagen basis, met sliding expiration in de proxy — een
// actieve gebruiker wordt bij elk verzoek verlengd zodat hij nooit midden
// in het werk uitlogt; een inactieve sessie vervalt na7 dagen.
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 dagen
// Maximaal zoveel gelijktijdige sessies per gebruiker (bv. laptop + telefoon).
// De oudste sessie wordt verwijderd zodra het maximum bereikt is.
export const MAX_SESSIONS_PER_USER = 5;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True als de string een geldig UUID-vorm heeft. Voorkomt dat een
 *  corrupte/wijzigbare cookie-waarde in een Prisma Uuid-kolom belandt
 *  (PrismaClientValidationError → HTTP 500 i.p.v. een nette 401). */
export function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

export type AuthUser = {
  id: string;
  email: string;
  username: string;
  role: "user" | "admin";
};

export type AuthContext = {
  user: AuthUser;
  sessionId: string;
};

export async function createSession(userId: string): Promise<void> {
  const sessionId = randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);

  // Maximaal MAX_SESSIONS_PER_USER gelijktijdige sessies (laptop, telefoon,
  // tweede browser). De oudste wordt verwijderd — in plaats van voorheen
  // ALLE sessies, waardoor een login op één apparaat het andere direct
  // uitlogde ("elke keer moet ik opnieuw inloggen").
  const existing = await prisma.session.findMany({
    where: { userId },
    orderBy: { expiresAt: "desc" },
    select: { id: true },
  });
  if (existing.length >= MAX_SESSIONS_PER_USER) {
    const stale = existing.slice(MAX_SESSIONS_PER_USER - 1).map((s) => s.id);
    await prisma.session.deleteMany({ where: { id: { in: stale } } });
  }

  await prisma.session.create({
    data: { id: sessionId, userId, expiresAt, lastHeartbeatAt: new Date() },
  });

  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, sessionId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
}

export async function revokeSession(sessionId: string): Promise<void> {
  await prisma.session.deleteMany({ where: { id: sessionId } });
  const cookieStore = await cookies();
  cookieStore.delete(SESSION_COOKIE);
}

export async function getAuth(): Promise<AuthContext | null> {
  const cookieStore = await cookies();
  const sessionId = cookieStore.get(SESSION_COOKIE)?.value;
  // Niet-UUID (corrupte/gewijzigde cookie) → geen sessie, nooit een
  // Prisma-validatiefout (gaf anders 500 op logout/requireAuth).
  if (!sessionId || !isUuid(sessionId)) return null;

  const session = await prisma.session.findUnique({
    where: { id: sessionId },
    include: { user: true },
  });
  if (!session) return null;
  if (session.revokedAt) return null;
  if (session.expiresAt.getTime() <= Date.now()) return null;

  return {
    user: {
      id: session.user.id,
      email: session.user.email,
      username: session.user.username,
      role: session.user.role,
    },
    sessionId: session.id,
  };
}
