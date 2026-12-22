// Voertuig API: GET (detail), PATCH (bewerken), DELETE (soft delete) + ?permanent=true
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAuth, requireAdmin, requireUuid } from "@/lib/api-helpers";
import { logAudit } from "@/lib/audit";
import { deviceConnectionState, sourceTrackingState, liveSpeedKmh, lastKnownSpeedKmh, connectionStateLabel } from "@/lib/tracking-state";
import { operationalStatusLabel } from "@/lib/vehicle-status";
import { vehicleBaseSchema } from "@/lib/validation";
import { softDeleteEntity } from "@/lib/soft-delete";
import { z } from "zod";

// D11: PATCH-variant = base.partial() — dezelfde velddefinitie als POST;
// `isActive` bestaat alleen bij bewerken (aan/uit), vandaar de extend.
const vehicleUpdateSchema = vehicleBaseSchema
  .partial()
  .extend({ isActive: z.boolean().optional() });

type Params = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id } = await params;
  // Niet-UUID (bv. kenteken in de URL) → nette 404 i.p.v. Prisma-500.
  const badId = requireUuid(id);
  if (badId) return badId;
  const vehicle = await prisma.ingestSource.findUnique({
    where: { id },
    include: {
      devices: {
        where: { deletedAt: null },
        orderBy: { createdAt: "desc" },
      },
      persons: {
        where: { person: { deletedAt: null } },
        include: {
          person: { select: { id: true, name: true, email: true, phone: true } },
        },
      },
      events: {
        include: { rule: { select: { name: true } } },
        orderBy: { startTime: "desc" },
        take: 20,
      },
      tasks: {
        include: { assignee: { select: { username: true } } },
        orderBy: { createdAt: "desc" },
        take: 10,
      },
    },
  });
  if (!vehicle || vehicle.deletedAt) {
    return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });
  }
  if (auth!.user.role !== "admin" && vehicle.ownerUserId !== auth!.user.id) {
    return NextResponse.json({ error: "Geen toegang tot dit voertuig" }, { status: 403 });
  }

  return NextResponse.json({
    ...vehicle,
    // Terugval op de interne naam: zonder weergave-naam krijg je anders een
    // lege detailkop (het formulier stuurt "" i.p.v. null bij leeg veld).
    displayName: vehicle.displayName || vehicle.name,
    // Operationele status (feature 4.1) — label voor directe weergave.
    operationalStatusLabel: operationalStatusLabel(vehicle.operationalStatus),
    // SPEED-CONTRACT: speedKmh = alleen live snelheid (centrale tracking-state);
    // lastSpeedKmh = laatst bekende waarde, expliciet als historisch.
    speedKmh: liveSpeedKmh(sourceTrackingState(vehicle), vehicle.speedMps),
    lastSpeedKmh: lastKnownSpeedKmh(vehicle.speedMps),
    trackingState: sourceTrackingState(vehicle),
    sampledAt: vehicle.sampledAt?.toISOString() ?? null,
    receivedAt: vehicle.receivedAt.toISOString(),
    createdAt: vehicle.createdAt.toISOString(),
    updatedAt: vehicle.updatedAt.toISOString(),
    devices: vehicle.devices.map((d) => {
      const trackingState = deviceConnectionState(d.lastSeenAt, d.status);
      return {
        id: d.id,
        imei: d.imei,
        label: d.label,
        brand: d.brand,
        model: d.model,
        status: d.status,
        trackingState,
        connectionState: connectionStateLabel(trackingState),
        lastSeenAt: d.lastSeenAt?.toISOString() ?? null,
        lastFixAt: d.lastFixAt?.toISOString() ?? null,
      };
    }),
    persons: vehicle.persons.map((p) => ({
      id: p.person.id,
      name: p.person.name,
      email: p.person.email,
      phone: p.person.phone,
    })),
    events: vehicle.events.map((e) => ({
      id: e.id,
      ruleName: e.rule.name,
      severity: e.severity,
      status: e.status,
      startTime: e.startTime.toISOString(),
    })),
    tasks: vehicle.tasks.map((t) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      priority: t.priority,
      assignee: t.assignee?.username ?? null,
    })),
  });
}

export async function PATCH(req: NextRequest, { params }: Params) {
  const { auth, res } = await requireAuth();
  if (res) return res;

  const { id } = await params;
  const badId = requireUuid(id);
  if (badId) return badId;
  const existing = await prisma.ingestSource.findUnique({ where: { id } });
  if (!existing || existing.deletedAt) {
    return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });
  }
  if (auth!.user.role !== "admin" && existing.ownerUserId !== auth!.user.id) {
    return NextResponse.json({ error: "Geen toegang tot dit voertuig" }, { status: 403 });
  }

  const body = await req.json().catch(() => null);
  const parsed = vehicleUpdateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: "Ongeldige invoer" }, { status: 400 });
  }

  // Naam-wijziging uniek checken
  if (parsed.data.name && parsed.data.name !== existing.name) {
    const dupe = await prisma.ingestSource.findUnique({ where: { name: parsed.data.name } });
    if (dupe) {
      if (dupe.deletedAt) {
        return NextResponse.json(
          { error: "Naam staat in de prullenbak — herstel of verwijder dat voertuig eerst definitief" },
          { status: 409 }
        );
      }
      return NextResponse.json({ error: "Naam bestaat al" }, { status: 409 });
    }
  }

  const updated = await prisma.ingestSource.update({
    where: { id },
    // Lege string → null (zelfde normalisatie als POST): "" zou de
    // terugval `displayName || name` in de weergaven blokkeren.
    data: {
      ...parsed.data,
      ...(parsed.data.displayName !== undefined
        ? { displayName: parsed.data.displayName || null }
        : {}),
    },
  });

  return NextResponse.json({
    ...updated,
    displayName: updated.displayName || updated.name,
    createdAt: updated.createdAt.toISOString(),
    updatedAt: updated.updatedAt.toISOString(),
  });
}

/**
 * DELETE /api/vehicles/[id] — soft delete (gaat naar prullenbak;
 * GPS-geschiedenis, events, taken en koppelingen blijven bewaard).
 * DELETE /api/vehicles/[id]?permanent=true&confirm=true — definitief
 * verwijderen (admin, alleen uit de prullenbak; cascade wordt eerst geteld
 * en moet met confirm=true worden bevestigd).
 */
export async function DELETE(req: NextRequest, { params }: Params) {
  const url = new URL(req.url);
  const permanent = url.searchParams.get("permanent") === "true";
  const confirm = url.searchParams.get("confirm") === "true";

  const { id } = await params;
  const badId = requireUuid(id);
  if (badId) return badId;
  const existing = await prisma.ingestSource.findUnique({
    where: { id },
    include: {
      _count: { select: { points: true, events: true, tasks: true, persons: true } },
    },
  });
  if (!existing) return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });

  // ── Definitief verwijderen (admin + bevestiging) ──
  if (permanent) {
    const { auth, res } = await requireAdmin();
    if (res) return res;

    if (!existing.deletedAt) {
      return NextResponse.json(
        { error: "Alleen verwijderde records kunnen definitief worden verwijderd" },
        { status: 400 }
      );
    }

    const dependencies = {
      gpsPoints: existing._count.points,
      events: existing._count.events,
      tasks: existing._count.tasks,
      links: existing._count.persons,
    };
    // Bevestiging is altijd verplicht bij definitief verwijderen
    if (!confirm) {
      return NextResponse.json(
        {
          error: "Bevestiging vereist voor definitief verwijderen",
          code: "needs_confirmation",
          dependencies,
        },
        { status: 409 }
      );
    }

    // Cascade: points + events (+ event_points) definitief weg;
    // taken behouden hun record maar verliezen de voertuigkoppeling (SetNull).
    await prisma.ingestSource.delete({ where: { id } });

    await logAudit(auth.user.id, "vehicle.purge", "vehicle", id, {
      name: existing.name,
      removed: dependencies,
    });

    return NextResponse.json({ ok: true, purged: true, removed: dependencies });
  }

  // ── Soft delete (naar prullenbak) ──
  const { auth, res } = await requireAuth();
  if (res) return res;

  // Eigenaarscontrole (IDOR-fix): dezelfde guard als GET/PATCH — een
  // niet-admin mag alleen eigen voertuigen verwijderen; bulk-delete hanteert
  // dezelfde regel (ownerFilter), enkelvoudig moest dit nog doen.
  if (auth.user.role !== "admin" && existing.ownerUserId !== auth.user.id) {
    return NextResponse.json({ error: "Geen toegang tot dit voertuig" }, { status: 403 });
  }

  // Enkel zichtbaarheid verbergen: isActive (tracker-actief) en toegangsrechten
  // blijven ongewijzigd; herstel zet dus niets automatisch terug/actief.
  // D5: gedeelde semantiek (409 + audit + response) in lib/soft-delete.
  return softDeleteEntity({
    existing,
    apply: () =>
      prisma.ingestSource.update({
        where: { id },
        data: { deletedAt: new Date(), deletedBy: auth.user.id },
      }),
    actorId: auth.user.id,
    auditAction: "vehicle.delete",
    targetType: "vehicle",
    targetId: id,
    auditDetail: {
      name: existing.name,
      gpsPoints: existing._count.points,
      events: existing._count.events,
      links: existing._count.persons,
    },
  });
}
