// POST /api/auth/login — email of username + wachtwoord
// Brute-force-bescherming: in-memory rate-limit (5 mislukte pogingen per
// 15 min per IP+identifier, plus 20 per IP alleen) → 429. Zie lib/rate-limit.
import { NextRequest, NextResponse } from "next/server";
import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/db";
import { loginSchema } from "@/lib/validation";
import { createSession } from "@/lib/auth-session";
import { createPendingToken } from "@/lib/two-fa";
import { logger } from "@/lib/logger";
import { logAudit } from "@/lib/audit";
import { createRateLimiter } from "@/lib/rate-limit";
import { clientIp } from "@/lib/client-ip";

const WINDOW_MS = 15 * 60_000;
const MAX_PER_IDENTIFIER = 5;
const MAX_PER_IP = 20;

const limiter = createRateLimiter(WINDOW_MS);

// Eén echte bcrypt-hash van een willekeurige waarde voor tijdsnormalisatie
// bij onbekende gebruikers (enumeratie-fix).
const DUMMY_HASH = bcrypt.hashSync(randomBytes(16).toString("hex"), 10);

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Ongeldige invoer" }, { status: 400 });
  }

  const { identifier, password } = parsed.data;
  const ip = clientIp(req);
  const idKey = `id:${ip}:${identifier.toLowerCase()}`;
  const ipKey = `ip:${ip}`;

  if (limiter.isLimited(idKey, MAX_PER_IDENTIFIER) || limiter.isLimited(ipKey, MAX_PER_IP)) {
    logger.warn("login rate-limited", { ip, identifier });
    return NextResponse.json(
      { error: "Te veel inlogpogingen. Probeer het over 15 minuten opnieuw." },
      { status: 429, headers: { "Retry-After": String(Math.ceil(WINDOW_MS / 1000)) } }
    );
  }

  const user = await prisma.user.findFirst({
    where: { OR: [{ email: identifier }, { username: identifier }] },
  });
  // Altijd bcrypt vergelijken — ook bij een onbekende gebruiker (tegen een
  // dummy-hash) zodat het tijdsverschil geen gebruikers-enumeratie mogelijk
  // maakt (CODE-REVIEW #14). De dummy is één echte hash van een willekeurige
  // waarde, berekend bij het laden van de module.
  const valid =
    (await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH)) && !!user;

  if (!user || !valid) {
    limiter.record(idKey);
    limiter.record(ipKey);
    // Nooit het onderscheid loggen tussen "onbekend" en "fout wachtwoord".
    logger.warn("login failed", { ip, identifier });
    await logAudit(null, "auth.login_failed", "user", undefined, { identifier, ip });
    return NextResponse.json(
      { error: "Ongeldige inloggegevens" },
      { status: 401 }
    );
  }

  limiter.clear(idKey);
  limiter.clear(ipKey);

  // ── Twee-factor (TOTP) ──
  // Wachtwoord klopt, maar als2FA aan staat krijgt de client géén sessie:
  // alleen een pending-token (10 min geldig, getekend met de bcrypt-hash →
  // niet zelf te forgeren). De sessie komt pas ná een geldige code via
  // /api/auth/2fa/verify.
  if (user.totpEnabled) {
    const token = createPendingToken(user.id, user.passwordHash);
    logger.info("login: 2FA required", { ip, userId: user.id });
    await logAudit(user.id, "auth.login_2fa_pending", "user", user.id, { ip });
    return NextResponse.json({ requires2FA: true, token });
  }

  await createSession(user.id);
  logger.info("login succeeded", { ip, userId: user.id });
  await logAudit(user.id, "auth.login", "user", user.id, { ip });

  return NextResponse.json({
    id: user.id,
    email: user.email,
    username: user.username,
    role: user.role,
  });
}
