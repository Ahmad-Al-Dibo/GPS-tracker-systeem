// GET /api/auth/2fa/status — is2FA ingeschakeld voor de ingelogde gebruiker?
import { NextResponse } from "next/server";
import { getAuth } from "@/lib/auth-session";
import { prisma } from "@/lib/db";

export async function GET() {
  const auth = await getAuth();
  if (!auth) return NextResponse.json({ error: "Niet ingelogd" }, { status: 401 });

  const user = await prisma.user.findUnique({
    where: { id: auth.user.id },
    select: { totpEnabled: true },
  });
  return NextResponse.json({ enabled: !!user?.totpEnabled });
}
