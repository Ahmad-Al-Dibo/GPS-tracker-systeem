// JSON-responses + auth-guards voor API-routes
import { NextResponse } from "next/server";
import type { IngestSource, GpsDevice } from "@prisma/client";
import { getAuth, type AuthContext } from "@/lib/auth-session";
import { prisma } from "@/lib/db";

export function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Guard voor [id]-routes: een niet-UUID (bv. een kenteken of "rdw" in de
 * URL) gaf anders een Prisma-fout → lege HTTP 500. Retourneert 404 bij
 * ongeldige ids, anders null (doorgaan). */
export function requireUuid(id: string): NextResponse | null {
  return UUID_RE.test(id) ? null : jsonError("Niet gevonden", 404);
}

/** Vereist ingelogde gebruiker. */
export async function requireAuth(): Promise<
  { auth: AuthContext; res?: undefined } | { auth?: undefined; res: NextResponse }
> {
  const auth = await getAuth();
  if (!auth) {
    return { res: jsonError("Niet ingelogd", 401) };
  }
  return { auth };
}

/** Vereist admin. */
export async function requireAdmin(): Promise<
  { auth: AuthContext; res?: undefined } | { auth?: undefined; res: NextResponse }
> {
  const result = await requireAuth();
  if (result.res) return result;
  if (result.auth!.user.role !== "admin") {
    return { res: jsonError("Alleen admins", 403) };
  }
  return { auth: result.auth! };
}

/** Vereist sessie + beheer op een tracker (admin óf eigenaar) en geeft de
 * tracker-rij mee — dezelfde regel voor elke tracker-route (geen IDOR).
 *
 * Een "tracker" kan twee dingen zijn:
 *  - `source`  : een IngestSource-rij (voertuig mét tracker-identiteit, of een
 *                mobiele tracker);
 *  - `device`  : een GpsDevice-rij ZONDER voertuigkoppeling — een net via IMEI
 *                ontdekt apparaat waarvoor (bewust) geen voertuig is aangemaakt.
 * Precies één van beide is gevuld. */
export async function requireTrackerAccess(trackerId: string): Promise<
  | { auth: AuthContext; source: IngestSource | null; device: GpsDevice | null; res?: undefined }
  | { auth?: undefined; source?: undefined; device?: undefined; res: NextResponse }
> {
  const result = await requireAuth();
  if (result.res) return { res: result.res };
  const auth = result.auth!;

  const source = await prisma.ingestSource.findUnique({ where: { id: trackerId } });
  if (source) {
    if (source.deletedAt) return { res: jsonError("Niet gevonden", 404) };
    if (auth.user.role !== "admin" && source.ownerUserId !== auth.user.id) {
      return { res: jsonError("Geen toegang", 403) };
    }
    return { auth, source, device: null };
  }

  const device = await prisma.gpsDevice.findUnique({ where: { id: trackerId } });
  if (device) {
    if (device.deletedAt) return { res: jsonError("Niet gevonden", 404) };
    if (auth.user.role !== "admin" && device.ownerUserId !== auth.user.id) {
      return { res: jsonError("Geen toegang", 403) };
    }
    return { auth, source: null, device };
  }

  return { res: jsonError("Niet gevonden", 404) };
}

/**
 * Zoekt een voertuig op ID met tenancy-controle: niet-admins krijgen alleen
 * hun eigen voertuigen (ownerUserId). Retourneert null bij niet-gevonden,
 * verwijderd, of niet-eigen — bewust identiek zodat er geen bestaan-orakel
 * ontstaat (IDOR-fix, zie docs/audits/CODE-REVIEW-2026-11-19.md #2).
 */
export async function findOwnedVehicle(
  vehicleId: string,
  auth: AuthContext
): Promise<IngestSource | null> {
  return prisma.ingestSource.findFirst({
    where: {
      id: vehicleId,
      deletedAt: null,
      ...(auth.user.role === "admin" ? {} : { ownerUserId: auth.user.id }),
    },
  });
}

/**
 * Toegangscontrole voor bijlage-entiteiten (foto's/documenten):
 *   - "vehicle": tenancy via findOwnedVehicle;
 *   - "person": elke ingelogde gebruiker (consistent met /api/persons).
 * Retourneert null bij ongeldige/ontoegankelijke entiteit.
 */
export async function resolveDocumentEntityAccess(
  entityType: string,
  entityId: string,
  auth: AuthContext
): Promise<{ entityType: string; entityId: string } | null> {
  if (entityType === "vehicle") {
    const vehicle = await findOwnedVehicle(entityId, auth);
    return vehicle ? { entityType, entityId } : null;
  }
  if (entityType === "person") {
    const person = await prisma.person.findFirst({
      where: { id: entityId, deletedAt: null },
      select: { id: true },
    });
    return person ? { entityType, entityId } : null;
  }
  if (entityType === "report") {
    // Gepland rapport (4.10): creator of admin mag de opgeslagen CSV zien.
    const schedule = await prisma.reportSchedule.findFirst({
      where: { id: entityId },
      select: { id: true, createdBy: true },
    });
    if (!schedule) return null;
    const allowed = auth.user.role === "admin" || schedule.createdBy === auth.user.id;
    return allowed ? { entityType, entityId } : null;
  }
  return null;
}

/** Batch-versie van resolveDocumentEntityAccess (audit B19): één findMany
 * per entityType in plaats van 1-2 queries per id (100 ids was tot 200
 * sequentiële queries). Retourneert de ids die toegankelijk zijn. */
export async function resolveDocumentEntityAccessBatch(
  entityType: string,
  entityIds: string[],
  auth: AuthContext
): Promise<string[]> {
  if (entityIds.length === 0) return [];
  if (entityType === "vehicle") {
    const vehicles = await prisma.ingestSource.findMany({
      where: {
        id: { in: entityIds },
        deletedAt: null,
        ...(auth.user.role === "admin" ? {} : { ownerUserId: auth.user.id }),
      },
      select: { id: true },
    });
    return vehicles.map((v) => v.id);
  }
  if (entityType === "person") {
    const persons = await prisma.person.findMany({
      where: { id: { in: entityIds }, deletedAt: null },
      select: { id: true },
    });
    return persons.map((p) => p.id);
  }
  if (entityType === "report") {
    const schedules = await prisma.reportSchedule.findMany({
      where: {
        id: { in: entityIds },
        ...(auth.user.role === "admin" ? {} : { createdBy: auth.user.id }),
      },
      select: { id: true },
    });
    return schedules.map((s) => s.id);
  }
  return [];
}

/** Afgeleide verificatiestatus voor apparaat-rijen (zonder IngestSource):
 *  - `revoked`    : ingetrokken door de beheerder;
 *  - `verified`   : gekoppeld aan een voertuig (admin-pairing);
 *  - `unverified` : nieuw / nog niet gekoppeld. */
export function deviceVerificationStatus(device: {
  status: string;
  vehicleId: string | null;
}): "unverified" | "verified" | "revoked" {
  if (device.status === "revoked") return "revoked";
  if (device.vehicleId) return "verified";
  return "unverified";
}
