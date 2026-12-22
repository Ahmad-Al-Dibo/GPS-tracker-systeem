// POST /api/dev/unlock — extra verificatielaag voor de developer-terminal.
// Zelfs met een open admin-sessie (bijv. een onbeheerde laptop) kan iemand
// de terminal niet gebruiken zonder het wachtwoord opnieuw in te voeren —
// en als2FA aan staat ook de verificatiecode. Het resultaat is een token
// van15 minuten dat /api/dev/exec verlangt.
import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { requireAdmin } from "@/lib/api-helpers";
import { prisma } from "@/lib/db";
import { createPendingToken, verifyTotp, matchBackupCode } from "@/lib/two-fa";
import { logger } from "@/lib/logger";
import { logAudit } from "@/lib/audit";
import { createRateLimiter } from "@/lib/rate-limit";
import { clientIp } from "@/lib/client-ip";

const WINDOW_MS = 15 * 60_000;
const MAX_ATTEMPTS = 10;
const UNLOCK_TTL_MS = 15 * 60_000;
const limiter = createRateLimiter(WINDOW_MS);

export async function POST(req: NextRequest) {
  const admin = await requireAdmin();
  if (admin.res) return admin.res;
  const user = admin.auth.user;
  const ip = clientIp(req);
  const key = `dev-unlock:${ip}:${user.id}`;

  if (limiter.isLimited(key, MAX_ATTEMPTS)) {
    return NextResponse.json(
      { error: "Te veel pogingen — probeer het over15 minuten opnieuw" },
      { status: 429, headers: { "Retry-After": String(Math.ceil(WINDOW_MS / 1000)) } }
    );
  }

  const body = await req.json().catch(() => null);
  const password = typeof body?.password === "string" ? body.password : "";
  const code = typeof body?.code === "string" ? body.code.trim() : "";
  if (!password) {
    return NextResponse.json({ error: "Voer je wachtwoord in" }, { status: 400 });
  }

  const dbUser = await prisma.user.findUnique({ where: { id: user.id } });
  if (!dbUser) return NextResponse.json({ error: "Gebruiker niet gevonden" }, { status: 404 });

  const pwOk = await bcrypt.compare(password, dbUser.passwordHash);
  if (!pwOk) {
    limiter.record(key);
    logger.warn("dev unlock: onjuist wachtwoord", { userId: user.id, ip });
    await logAudit(user.id, "auth.dev_unlock_failed", "user", user.id, { ip });
    return NextResponse.json({ error: "Onjuist wachtwoord" }, { status: 401 });
  }

  // Met2FA actief is ook een geldige code nodig: dat is precies de extra
  // laag die een gestolen browsersessie tegenhoudt in de terminal.
  if (dbUser.totpEnabled) {
    if (!code) {
      return NextResponse.json(
        { requiresCode: true, error: "Voer ook je verificatiecode in" },
        { status: 401 }
      );
    }
    const codeOk =
      (!!dbUser.totpSecret && verifyTotp(dbUser.totpSecret, code)) ||
      matchBackupCode(code, dbUser.totpBackupCodes) !== null;
    if (!codeOk) {
      limiter.record(key);
      logger.warn("dev unlock: onjuiste verificatiecode", { userId: user.id, ip });
      return NextResponse.json({ error: "Onjuiste verificatiecode" }, { status: 401 });
    }
  }

  limiter.clear(key);
  const token = createPendingToken(user.id, dbUser.passwordHash, UNLOCK_TTL_MS);
  logger.info("dev unlock geslaagd", { userId: user.id, ip, twoFa: dbUser.totpEnabled });
  await logAudit(user.id, "auth.dev_unlock", "user", user.id, { ip });
  return NextResponse.json({ token, expiresInMs: UNLOCK_TTL_MS });
}
