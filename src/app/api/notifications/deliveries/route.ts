// Deliveries-overzicht (feature 4.6) — alleen admin: verzendingen via
// email/webhook met status, pogingen en laatste fout (meldcentrale-beheer).
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";
import { parseLimit } from "@/lib/http";

export async function GET(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;
  if (auth!.user.role !== "admin") {
    return NextResponse.json({ error: "Alleen admins" }, { status: 403 });
  }

  const url = new URL(req.url);
  const status = url.searchParams.get("status");
  const limit = parseLimit(url.searchParams.get("limit"), 50, 1, 200);

  const where = {
    ...(status && ["pending", "sent", "failed"].includes(status)
      ? { status: status as "pending" | "sent" | "failed" }
      : {}),
  };

  const [deliveries, counts] = await Promise.all([
    prisma.notificationChannelDelivery.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
    }),
    prisma.notificationChannelDelivery.groupBy({
      by: ["status"],
      where: {},
      _count: { _all: true },
    }),
  ]);

  return NextResponse.json({
    counts: Object.fromEntries(counts.map((c) => [c.status, c._count._all])),
    deliveries: deliveries.map((d) => ({
      id: d.id,
      channel: d.channel,
      target: d.target,
      title: d.title,
      severity: d.severity,
      status: d.status,
      attempts: d.attempts,
      lastError: d.lastError,
      sentAt: d.sentAt?.toISOString() ?? null,
      nextAttemptAt: d.nextAttemptAt.toISOString(),
      createdAt: d.createdAt.toISOString(),
    })),
  });
}
