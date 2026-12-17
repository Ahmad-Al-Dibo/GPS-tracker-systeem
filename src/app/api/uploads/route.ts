// POST /api/uploads — bestand uploaden bij een entiteit (voertuig/persoon).
// GET  /api/uploads?entityType=&entityId= — bijlagen van een entiteit.
//
// Multipart-formulier (request.formData()): velden entityType, entityId, file.
// Validatie serverzijde: MIME (jpeg/png/webp/pdf), max 10 MB, entiteitstoegang
// (tenancy). Bestandsbytes gaan naar schijf (UPLOAD_DIR), alleen metadata in DB.
import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import {
  jsonError,
  requireAuth,
  resolveDocumentEntityAccess,
  resolveDocumentEntityAccessBatch,
} from "@/lib/api-helpers";
import { logAudit } from "@/lib/audit";
import { logger } from "@/lib/logger";
import {
  MAX_FILE_BYTES,
  isAllowedMime,
  kindForMime,
  saveUploadFile,
} from "@/lib/uploads";

export type DocumentDto = {
  id: string;
  entityType: string;
  entityId: string;
  kind: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  url: string;
};

function toDto(doc: {
  id: string;
  entityType: string;
  entityId: string;
  kind: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: Date;
}): DocumentDto {
  return {
    id: doc.id,
    entityType: doc.entityType,
    entityId: doc.entityId,
    kind: doc.kind,
    originalName: doc.originalName,
    mimeType: doc.mimeType,
    sizeBytes: doc.sizeBytes,
    createdAt: doc.createdAt.toISOString(),
    url: `/api/uploads/${doc.id}`,
  };
}

export async function POST(req: NextRequest) {
  const result = await requireAuth();
  if (result.res) return result.res;
  const auth = result.auth!;

  // Grote bodies vóór het parsen afwijzen: het multipart-overschot is klein,
  // en de body-parser zelf faalt rommelig boven ~10 MB (400 i.p.v. nette 413).
  const contentLength = Number(req.headers.get("content-length") ?? 0);
  if (contentLength > MAX_FILE_BYTES + 1024) {
    return jsonError(`Bestand is te groot (max ${Math.round(MAX_FILE_BYTES / 1024 / 1024)} MB)`, 413);
  }

  // B31-fix: zonder content-length (chunked) werd de bovenstaande controle
  // overgeslagen en laadde formData() de body onbeperkt in geheugen vóór
  // file.size gecheckt werd. Nu een harde cap op de bytestroom zelf.
  const contentType = req.headers.get("content-type") ?? "";
  let form: FormData | null = null;
  let bodyTooLarge = false;
  let streamed = 0;
  try {
    const body = req.body
      ? req.body.pipeThrough(
          new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, ctrl) {
              streamed += chunk.byteLength;
              if (streamed > MAX_FILE_BYTES + 1024 * 1024) {
                bodyTooLarge = true;
                ctrl.error(new Error("upload te groot"));
              } else {
                ctrl.enqueue(chunk);
              }
            },
          })
        )
      : null;
    form = await new Response(body, { headers: { "Content-Type": contentType } }).formData();
  } catch {
    if (bodyTooLarge) {
      return jsonError(`Bestand is te groot (max ${Math.round(MAX_FILE_BYTES / 1024 / 1024)} MB)`, 413);
    }
  }
  if (!form) return jsonError("Ongeldig formulier (multipart verwacht)", 400);

  const entityType = String(form.get("entityType") ?? "");
  const entityId = String(form.get("entityId") ?? "");
  const file = form.get("file");

  if (!(file instanceof File)) return jsonError("Bestand ontbreekt", 400);
  if (!entityType || !entityId) return jsonError("entityType en entityId zijn verplicht", 400);

  const access = await resolveDocumentEntityAccess(entityType, entityId, auth);
  if (!access) return jsonError("Entiteit niet gevonden of geen toegang", 404);

  if (file.size > MAX_FILE_BYTES) {
    return jsonError(`Bestand is te groot (max ${Math.round(MAX_FILE_BYTES / 1024 / 1024)} MB)`, 413);
  }
  const mime = file.type || "application/octet-stream";
  if (!isAllowedMime(mime)) {
    return jsonError("Bestandstype niet toegestaan (alleen JPEG, PNG, WebP of PDF)", 415);
  }
  const kind = kindForMime(mime)!;

  const bytes = new Uint8Array(await file.arrayBuffer());
  const storedName = await saveUploadFile(entityType, entityId, mime, bytes);

  const doc = await prisma.document.create({
    data: {
      entityType,
      entityId,
      kind,
      originalName: file.name.slice(0, 255) || "bestand",
      storedName,
      mimeType: mime,
      sizeBytes: bytes.length,
      uploadedBy: auth.user.id,
    },
  });

  // Eerste foto van een voertuig wordt direct de weergavefoto (iconUrl was
  // een ongebruikt veld — nu betekenisvol voor UI en toekomstige imports).
  if (kind === "photo" && entityType === "vehicle") {
    const existing = await prisma.document.count({
      where: { entityType, entityId, kind: "photo" },
    });
    if (existing === 1) {
      await prisma.ingestSource
        .update({ where: { id: entityId }, data: { iconUrl: `/api/uploads/${doc.id}` } })
        .catch(() => {});
    }
  }

  await logAudit(auth.user.id, "document.uploaded", entityType, entityId, {
    documentId: doc.id,
    kind,
    sizeBytes: bytes.length,
  });
  logger.info("document uploaded", {
    documentId: doc.id,
    entityType,
    entityId,
    kind,
    sizeBytes: bytes.length,
  });

  return NextResponse.json({ ok: true, document: toDto(doc) }, { status: 201 });
}

export async function GET(req: NextRequest) {
  const result = await requireAuth();
  if (result.res) return result.res;
  const auth = result.auth!;

  const url = new URL(req.url);
  const entityType = url.searchParams.get("entityType") ?? "";
  const entityId = url.searchParams.get("entityId") ?? "";
  const entityIds = url.searchParams.get("entityIds") ?? ""; // batch: a,b,c (max 100)
  const kind = url.searchParams.get("kind"); // optioneel filteren: photo|document

  // Batch-variant (bv. tabelweergave): meerdere entiteiten in één verzoek.
  if (entityIds) {
    const ids = entityIds.split(",").filter(Boolean).slice(0, 100);
    // B19-fix: één query per entityType i.p.v. een lus met 1-2 queries per id.
    const allowedIds = await resolveDocumentEntityAccessBatch(entityType, ids, auth);
    const docs = await prisma.document.findMany({
      where: {
        entityType,
        entityId: { in: allowedIds },
        ...(kind === "photo" || kind === "document" ? { kind } : {}),
      },
      orderBy: { createdAt: "desc" },
    });
    return NextResponse.json({ documents: docs.map(toDto) });
  }

  const access = await resolveDocumentEntityAccess(entityType, entityId, auth);
  if (!access) return jsonError("Entiteit niet gevonden of geen toegang", 404);

  const docs = await prisma.document.findMany({
    where: {
      entityType,
      entityId,
      ...(kind === "photo" || kind === "document" ? { kind } : {}),
    },
    orderBy: { createdAt: "desc" },
  });

  return NextResponse.json({ documents: docs.map(toDto) });
}
