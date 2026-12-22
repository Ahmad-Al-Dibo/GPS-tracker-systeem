// POST /api/auth/2fa/verify — tweede stap van de login: ruilt een geldige
// TOTP-code (of een eenmalige backup-code) in voor een sessie.
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { readPendingToken, verifyTotp, matchBackupCode } from "@/lib/two-fa";
import { createSession, isUuid } from "@/lib/auth-session";
import { logger } from "@/lib/logger";
import { logAudit } from "@/lib/audit";
import { createRateLimiter } from "@/lib/rate-limit";
import { clientIp } from "@/lib/client-ip";

// Brute-force-bescherming:5 pogingen per5 min per IP+token. Het token
// zelf verloopt na10 minuten, dus een aanvaller heeft beide nodig.
const WINDOW_MS = 5 * 60_000;
const MAX_ATTEMPTS = 5;
const limiter = createRateLimiter(WINDOW_MS);

export async function POST(req: NextRequest) {
  const ip = clientIp(req);
  const body = await req.json().catch(() => null);
  const token = typeof body?.token === "string" ? body.token : "";
  const code = typeof body?.code === "string" ? body.code.trim() : "";
  if (!token || !code) {
    return NextResponse.json({ error: "Ontbrekende code of aanvraag" }, { status: 400 });
  }

  // Key = het volledige pending-token: elk token vereist een geldige
  // wachtwoordcheck om te verkrijgen, en de login-rate-limit begrenst hoe
  // veel tokens er per15 min bestaan — samen voorkomt dit token-hoppen én
  // houdt het tokenspecifiek (een eerdere aanvraag blokkeert de volgende niet).
  const idKey = `2fa:${ip}:${token}`;
  if (limiter.isLimited(idKey, MAX_ATTEMPTS)) {
    logger.warn("2fa verify rate-limited", { ip });
    return NextResponse.json(
      { error: "Te veel pogingen. Wacht5 minuten of log opnieuw in." },
      { status: 429, headers: { "Retry-After": String(Math.ceil(WINDOW_MS / 1000)) } }
    );
  }

  // Eerst de userId uit het token decoderen (nog NIET vertrouwd), gebruiker
  // ophalen, en dán de handtekening valideren tegen diens bcrypt-hash —
  // pas na die check telt de userId. Zie lib/two-fa.ts voor de constructie.
  let userId = "";
  try {
    userId = Buffer.from(token.split(".")[0] ?? "", "base64url").toString("utf8");
  } catch {
    userId = "";
  }
  // Niet-UUID (bv. "AAAA" in een nep-token) → nooit in de Uuid-kolom van
  // prisma.user — die gooide een PrismaClientValidationError → 500.
  const user =
    userId && isUuid(userId) ? await prisma.user.findUnique({ where: { id: userId } }) : null;
  if (!user || !readPendingToken(token, user.passwordHash)) {
    return NextResponse.json(
      { error: "Ongeldige of verlopen aanvraag — log opnieuw in" },
      { status: 401 }
    );
  }
  if (!user.totpEnabled || !user.totpSecret) {
    return NextResponse.json({ error: "Twee-factor is niet ingeschakeld" }, { status: 400 });
  }

  // Backup-code (eenmalig) óf TOTP-code
  const backupIndex = matchBackupCode(code, user.totpBackupCodes);
  let backupCodesRemaining: number | null = null;
  if (backupIndex !== null) {
    const remaining = user.totpBackupCodes.filter((_, i) => i !== backupIndex);
    backupCodesRemaining = remaining.length;
    await prisma.user.update({
      where: { id: user.id },
      data: { totpBackupCodes: remaining },
    });
    logger.info("2fa login met backup-code", { userId: user.id, ip, remaining: remaining.length });
    await logAudit(user.id, "auth.login_2fa_backup", "user", user.id, { ip });
  } else if (verifyTotp(user.totpSecret, code)) {
    logger.info("2fa login geslaagd", { userId: user.id, ip });
    await logAudit(user.id, "auth.login_2fa", "user", user.id, { ip });
  } else {
    limiter.record(idKey);
    logger.warn("2fa verify: onjuiste code", { userId: user.id, ip });
    return NextResponse.json({ error: "Onjuiste code" }, { status: 401 });
  }

  limiter.clear(idKey);
  await createSession(user.id);

  return NextResponse.json({
    id: user.id,
    email: user.email,
    username: user.username,
    role: user.role,
    usedBackupCode: backupIndex !== null,
    // Restantal ná gebruik (B8-fix: het oude array-lengte gaf het aantal vóór
    // gebruik terug → structureel 1 te veel).
    backupCodesRemaining: backupCodesRemaining ?? undefined,
  });
}
