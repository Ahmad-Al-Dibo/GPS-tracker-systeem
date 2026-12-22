// Gedeelde prullenbak-operaties (audit D5).
//
// Het patroon "bestaat? → al verwijderd? → deletedAt/deletedBy zetten →
// logAudit → {ok, softDeleted}" stond ~10× gekopieerd (voertuigen, personen,
// locaties, apparaten, ingest-sources, bulk-delete) — en het is precies
// waar de B1-IDOR kon ontstaan: op één plek een guard vergeten = direct lek.
// Auth/ownership blijft per route (verschilt per entiteit); deze helper
// centraliseert de semantiek, de 404/409/400-responses en de audit-roep.
import { NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { logAudit } from "@/lib/audit";

type Row = { deletedAt: Date | null };

/**
 * Voert een soft delete uit met unified-responses:
 *  - rij niet gevonden → 404;
 *  - al in de prullenbak → 409;
 *  - anders: `apply()` (zet deletedAt[+deletedBy]) + audit + {ok, softDeleted}.
 * De aanroeper doet vóór deze helper zelf de auth/ownership-check.
 */
export async function softDeleteEntity(opts: {
  existing: Row | null;
  apply: () => Promise<unknown>;
  actorId: string;
  auditAction: string;
  targetType: string;
  targetId: string;
  auditDetail?: Prisma.InputJsonValue;
  /** Extra velden náást {ok, softDeleted} in het antwoord. */
  extra?: Record<string, unknown>;
}): Promise<NextResponse> {
  if (!opts.existing) {
    return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });
  }
  if (opts.existing.deletedAt) {
    return NextResponse.json({ error: "Staat al in de prullenbak" }, { status: 409 });
  }
  await opts.apply();
  await logAudit(
    opts.actorId,
    opts.auditAction,
    opts.targetType,
    opts.targetId,
    opts.auditDetail
  );
  return NextResponse.json({ ok: true, softDeleted: true, ...(opts.extra ?? {}) });
}

/**
 * Herstelt een rij uit de prullenbak met unified-responses:
 *  - niet gevonden → 404; ownership-guard (optioneel) → eigen statuscode;
 *  - niet verwijderd → 400; anders `apply()` + audit + `response()`.
 */
export async function restoreEntity<T extends Row>(opts: {
  row: T | null;
  /** Ownership-guard per entiteit; retourneert een response bij weigering. */
  authorize?: (row: T) => NextResponse | null;
  apply: () => Promise<T>;
  actorId: string;
  auditAction: string;
  targetType: string;
  targetId: string;
  auditDetail?: Prisma.InputJsonValue;
  /** Succes-body — verschilt per entiteit (extra velden). */
  response: (restored: T) => NextResponse;
}): Promise<NextResponse> {
  if (!opts.row) {
    return NextResponse.json({ error: "Niet gevonden" }, { status: 404 });
  }
  const denied = opts.authorize?.(opts.row);
  if (denied) return denied;
  if (!opts.row.deletedAt) {
    return NextResponse.json({ error: "Staat niet in de prullenbak" }, { status: 400 });
  }
  const restored = await opts.apply();
  await logAudit(
    opts.actorId,
    opts.auditAction,
    opts.targetType,
    opts.targetId,
    opts.auditDetail
  );
  return opts.response(restored);
}
