// POST /api/auth/2fa/setup — genereer een TOTP-sleutel + QR voor de
// authenticator-app. Het secret wordt bewaard met totpEnabled=false; pas
// /api/auth/2fa/enable (met een geldige code) zet2FA daadwerkelijk aan,
// zodat een nooit-bevestigde setup een account nooit buitensluit.
import { NextResponse } from "next/server";
import QRCode from "qrcode";
import { getAuth } from "@/lib/auth-session";
import { prisma } from "@/lib/db";
import { generateTotpSecret, otpauthURI } from "@/lib/two-fa";
import { logger } from "@/lib/logger";
import { logAudit } from "@/lib/audit";

export async function POST() {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Niet ingelogd" }, { status: 401 });

  const user = await prisma.user.findUnique({
    where: { id: auth.user.id },
    select: { totpEnabled: true, totpSecret: true, username: true },
  });
  if (!user) return NextResponse.json({ error: "Gebruiker niet gevonden" }, { status: 404 });
  if (user.totpEnabled) {
    return NextResponse.json({ error: "Twee-factor is al ingeschakeld" }, { status: 400 });
  }

  // Idempotent: als er al een niet-geactiveerd secret staat, geef dát opnieuw
  // (met dezelfde QR). Zonder dit vervangt elke dubbele aanroep — bijv. de
  // dubbele mount in React StrictMode — het secret ná het scannen en faalt
  // de bevestiging met "onjuiste code".
  const secret = user.totpSecret ?? generateTotpSecret();
  if (!user.totpSecret) {
    await prisma.user.update({ where: { id: auth.user.id }, data: { totpSecret: secret } });
  }
  const otpauth = otpauthURI(secret, user.username);

  // SVG-QR (pure-JS renderer in de qrcode-pakket, geen canvas nodig)
  const qr = await QRCode.toString(otpauth, { type: "svg", margin: 1, errorCorrectionLevel: "M" });

  logger.info("2fa setup gestart", { userId: auth.user.id });
  await logAudit(auth.user.id, "auth.2fa_setup", "user", auth.user.id, {});

  return NextResponse.json({ secret, qr, otpauth });
}
