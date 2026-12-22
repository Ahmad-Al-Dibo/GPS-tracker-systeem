// Opslaglogica voor uploads (foto's + documenten) — alleen server-side.
//
// Principes (Phase 0, A3/A4):
//   - bestandsbytes NOOIT in de database; alleen metadata (model Document);
//   - gestructureerde map: UPLOAD_DIR/<entityType>/<entityId>/<uuid>.<ext>;
//   - MIME/size-validatie op de server, ook als de client al valideert;
//   - bestandsnamen zijn server-gegenereerd (uuid) — geen path traversal;
//   - verwijderen wist zowel DB-rij als bestand.
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";

export const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

export const ALLOWED_MIME_TYPES: Record<string, { ext: string; kind: "photo" | "document" }> = {
  "image/jpeg": { ext: ".jpg", kind: "photo" },
  "image/png": { ext: ".png", kind: "photo" },
  "image/webp": { ext: ".webp", kind: "photo" },
  "application/pdf": { ext: ".pdf", kind: "document" },
  // Rapport-CSV's die de plannings-job zelf wegschrijft (feature 4.10).
  "text/csv": { ext: ".csv", kind: "document" },
};

export function isAllowedMime(mime: string): boolean {
  return mime in ALLOWED_MIME_TYPES;
}

/** Afgeleid uploadtype: foto's (images) vs documenten (pdf). */
export function kindForMime(mime: string): "photo" | "document" | null {
  return ALLOWED_MIME_TYPES[mime]?.kind ?? null;
}

function uploadRoot(): string {
  // Standaard BUITEN de bronboom (os.tmpdir): uploads in de projectmap laten
  // de dev-server herladen bij elke upload (file-watcher). Productie zet
  // UPLOAD_DIR expliciet op een persistente map (bv. /var/lib/gps-tracking/uploads).
  return process.env.UPLOAD_DIR ?? path.join(os.tmpdir(), "gps-uploads");
}

/** Slaat een upload op schijf op. Retourneert de relatieve opslagnaam. */
export async function saveUploadFile(
  entityType: string,
  entityId: string,
  mimeType: string,
  bytes: Uint8Array
): Promise<string> {
  const ext = ALLOWED_MIME_TYPES[mimeType]?.ext ?? "";
  const storedName = `${randomUUID()}${ext}`;
  const dir = path.join(uploadRoot(), entityType, entityId);
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, storedName), bytes);
  return storedName;
}

/** Absoluut pad van een opgeslagen bestand (alleen server-gegenereerde namen). */
export function uploadFilePath(
  entityType: string,
  entityId: string,
  storedName: string
): string {
  return path.join(uploadRoot(), entityType, entityId, storedName);
}

export function uploadFileExists(entityType: string, entityId: string, storedName: string): boolean {
  return existsSync(uploadFilePath(entityType, entityId, storedName));
}

/** Verwijdert het bestand van schijf (DB-rij wordt apart verwijderd).
 *  Niet-fataal als het bestand al weg is. */
export async function deleteUploadFile(
  entityType: string,
  entityId: string,
  storedName: string
): Promise<void> {
  try {
    await unlink(uploadFilePath(entityType, entityId, storedName));
  } catch {
    // bestand al afwezig — DB-rij wordt toch verwijderd
  }
}
