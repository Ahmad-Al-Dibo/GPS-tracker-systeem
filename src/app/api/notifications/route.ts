// Notifications API — inbox 2.0 (feature 4.12)
// GET  /api/notifications            — lijst met filters (severity, archief,
//                                      zoekterm, voertuig, ongelezen) + tellers
// POST /api/notifications            — bulk-acties: gelezen/ongelezen/
//                                      archiveren/herstellen (ids of alle)
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/api-helpers";
import { parseLimit } from "@/lib/http";
import type { Prisma } from "@prisma/client";

const SEVERITIES = ["info", "warning", "critical"] as const;
type Severity = (typeof SEVERITIES)[number];

function isSeverity(v: string | null): v is Severity {
  return !!v && (SEVERITIES as readonly string[]).includes(v);
}

export async function GET(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const url = new URL(req.url);
  const unreadOnly = url.searchParams.get("unread") === "1";
  const archivedParam = url.searchParams.get("archived");
  const severity = url.searchParams.get("severity");
  const vehicleId = url.searchParams.get("vehicleId");
  const q = url.searchParams.get("q")?.trim();
  const limit = parseLimit(url.searchParams.get("limit"), 50, 1, 200);

  // Archief-scoping: standaard alleen de inbox (niet-archief); archived=1 toont
  // alleen het archief; archived=all negeert de filter (voor tellers).
  const scope: Prisma.NotificationWhereInput =
    archivedParam === "1"
      ? { archived: true }
      : archivedParam === "all"
        ? {}
        : { archived: false };

  const where: Prisma.NotificationWhereInput = {
    userId: auth.user.id,
    ...scope,
    ...(unreadOnly ? { isRead: false } : {}),
    ...(isSeverity(severity) ? { severity } : {}),
    ...(vehicleId ? { event: { vehicleId } } : {}),
    ...(q
      ? {
          OR: [
            { title: { contains: q, mode: "insensitive" } },
            { body: { contains: q, mode: "insensitive" } },
          ],
        }
      : {}),
  };

  const [notifications, unreadCount, archivedCount, total] = await Promise.all([
    prisma.notification.findMany({
      where,
      orderBy: { createdAt: "desc" },
      take: limit,
      include: {
        event: {
          select: {
            vehicleId: true,
            vehicle: { select: { name: true, displayName: true } },
          },
        },
      },
    }),
    // Ongelezen in de inbox (bel-badge telt alleen niet-archief).
    prisma.notification.count({
      where: { userId: auth.user.id, archived: false, isRead: false },
    }),
    prisma.notification.count({
      where: { userId: auth.user.id, archived: true },
    }),
    prisma.notification.count({ where }),
  ]);

  return NextResponse.json({
    unreadCount,
    archivedCount,
    total,
    notifications: notifications.map((n) => ({
      id: n.id,
      title: n.title,
      body: n.body,
      severity: n.severity,
      isRead: n.isRead,
      archived: n.archived,
      dedupeKey: n.dedupeKey,
      dedupeCount: n.dedupeCount,
      lastSeenAt: n.lastSeenAt?.toISOString() ?? null,
      eventId: n.eventId,
      vehicleId: n.event?.vehicleId ?? null,
      vehicleName:
        n.event?.vehicle.displayName ?? n.event?.vehicle.name ?? null,
      createdAt: n.createdAt.toISOString(),
    })),
  });
}

/** POST /api/notifications — bulk-acties (zie header). */
export async function POST(req: NextRequest) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const body = await req.json().catch(() => ({}));

  // Actie: read (standaard, compat met oude client) | unread | archive | unarchive
  const action: string =
    typeof body.action === "string"
      ? body.action
      : body.archived === true
        ? "archive"
        : body.archived === false
          ? "unarchive"
          : "read";

  // Ids-normalisatie: {ids:[…]} | {id} | {all:true}
  const ids: string[] = Array.isArray(body.ids)
    ? body.ids.filter((x: unknown): x is string => typeof x === "string")
    : typeof body.id === "string"
      ? [body.id]
      : [];
  const all = body.all === true;

  // Veiligheid: "all" is bewust alleen voor read (bestaande bel-dropdown).
  // Archiveren/terugzetten vereist expliciete ids — voorkomt dat één verkeerde
  // knop de hele inbox wegvist.
  if (ids.length === 0 && !all) {
    return NextResponse.json({ error: "ids of all vereist" }, { status: 400 });
  }
  if (all && action !== "read") {
    return NextResponse.json(
      { error: "all is alleen toegestaan bij actie=read" },
      { status: 400 }
    );
  }

  const scope: Prisma.NotificationWhereInput = {
    userId: auth.user.id, // tenancy: alleen eigen meldingen
    ...(ids.length > 0 ? { id: { in: ids } } : {}),
    ...(all && action === "read" ? { isRead: false, archived: false } : {}),
  };

  const data: Prisma.NotificationUpdateManyMutationInput =
    action === "read"
      ? { isRead: true }
      : action === "unread"
        ? { isRead: false }
        : action === "archive"
          ? { archived: true }
          : { archived: false };

  const updated = await prisma.notification.updateMany({ where: scope, data });

  return NextResponse.json({ ok: true, updated: updated.count });
}
