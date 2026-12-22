// POST /api/auth/2fa/enable — bevestig de TOTP-code uit de app; daarna
// wordt2FA actief en krijgt de gebruiker één keer zijn backup-codes
// (elk werkt precies een keer als de telefoon kwijt is).
import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/api-helpers";
import { prisma } from "@/lib/db";
import { verifyTotp, generateBackupCodes } from "@/lib/two-fa";
import { logger } from "@/lib/logger";
import { logAudit } from "@/lib/audit";
import { createRateLimiter } from "@/lib/rate-limit";
import { clientIp } from "@/lib/client-ip";

// Max10 bevestigingspogingen per uur per IP — voorkomt code-gokken op een
// net gestarte setup.
const limiter = createRateLimiter(60 * 60_000);

export async function POST(req: NextRequest) {
  // D18: gedeelde guard i.p.v. losse getAuth()+401 (zelfde bericht/status).
  const { auth, res } = await requireAuth();
  if (res) return res;

  const ip = clientIp(req);
  if (limiter.isLimited(`2fa-enable:${ip}`, 10)) {
    return NextResponse.json({ error: "Te veel pogingen — probeer het later opnieuw" }, { status: 429 });
  }

  const body = await req.json().catch(() => null);
  const code = typeof body?.code === "string" ? body.code.trim() : "";
  if (!code) return NextResponse.json({ error: "Voer de6-cijferige code in" }, { status: 400 });

  const user = await prisma.user.findUnique({
    where: { id: auth.user.id },
    select: { totpEnabled: true, totpSecret: true },
  });
  if (!user) return NextResponse.json({ error: "Gebruiker niet gevonden" }, { status: 404 });
  if (user.totpEnabled) {
    return NextResponse.json({ error: "Twee-factor is al ingeschakeld" }, { status: 400 });
  }
  if (!user.totpSecret) {
    return NextResponse.json({ error: "Start eerst de installatie (stap1)" }, { status: 400 });
  }

  if (!verifyTotp(user.totpSecret, code)) {
    limiter.record(`2fa-enable:${ip}`);
    logger.warn("2fa enable: onjuiste code", { userId: auth.user.id, ip });
    return NextResponse.json(
      { error: "Onjuiste code — controleer of de tijd in je app klopt" },
      { status: 401 }
    );
  }

  const { codes, hashes } = generateBackupCodes();
  await prisma.user.update({
    where: { id: auth.user.id },
    data: { totpEnabled: true, totpBackupCodes: hashes },
  });
  limiter.clear(`2fa-enable:${ip}`);

  logger.info("2fa enabled", { userId: auth.user.id, ip });
  await logAudit(auth.user.id, "auth.2fa_enabled", "user", auth.user.id, { ip });

  // Backup-codes: exact één keer tonen (server bewaart alleen hashes).
  return NextResponse.json({ backupCodes: codes });
}
