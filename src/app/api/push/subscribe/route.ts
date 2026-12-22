// Web Push subscription-API (feature 4.7).
// GET    /api/push/subscribe — VAPID-publieke sleutel voor de client
// POST   /api/push/subscribe — subscription opslaan (per apparaat)
// DELETE /api/push/subscribe — subscription verwijderen (endpoint in body)
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";
import { z } from "zod";

const subscriptionSchema = z.object({
  endpoint: z.string().url().max(2048),
  keys: z.object({
    p256dh: z.string().min(1).max(256),
    auth: z.string().min(1).max(256),
  }),
});

export async function GET() {
  const { res } = await requireAuth();
  if (res) return res;

  const publicKey = process.env.VAPID_PUBLIC_KEY ?? process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!publicKey) {
    return NextResponse.json(
      { error: "Push niet geconfigureerd (VAPID_PUBLIC_KEY ontbreekt)" },
      { status: 503 }
    );
  }
  return NextResponse.json({ publicKey });
}

export async function POST(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  if (!process.env.VAPID_PUBLIC_KEY) {
    return NextResponse.json(
      { error: "Push niet geconfigureerd (VAPID_PUBLIC_KEY ontbreekt)" },
      { status: 503 }
    );
  }

  const body = await req.json().catch(() => null);
  const parsed = subscriptionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Ongeldige subscription", details: parsed.error.flatten() },
      { status: 400 }
    );
  }

  // Upsert op de unieke endpoint: her-subscriben vanaf hetzelfde apparaat
  // (bv. opnieuw inloggen) werkt en verplaatst de subscription desnoods naar
  // een andere gebruiker.
  const sub = await prisma.pushSubscription.upsert({
    where: { endpoint: parsed.data.endpoint },
    update: {
      userId: auth!.user.id,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      userAgent: req.headers.get("user-agent")?.slice(0, 300) ?? null,
      lastUsedAt: new Date(),
    },
    create: {
      userId: auth!.user.id,
      endpoint: parsed.data.endpoint,
      p256dh: parsed.data.keys.p256dh,
      auth: parsed.data.keys.auth,
      userAgent: req.headers.get("user-agent")?.slice(0, 300) ?? null,
    },
  });

  return NextResponse.json({ ok: true, id: sub.id }, { status: 201 });
}

export async function DELETE(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const body = await req.json().catch(() => null);
  const endpoint = typeof body?.endpoint === "string" ? body.endpoint : null;
  if (!endpoint) {
    return NextResponse.json({ error: "endpoint verplicht" }, { status: 400 });
  }

  // Alleen eigen subscriptions verwijderen (tenancy).
  const removed = await prisma.pushSubscription.deleteMany({
    where: { endpoint, userId: auth!.user.id },
  });
  return NextResponse.json({ ok: true, removed: removed.count });
}
