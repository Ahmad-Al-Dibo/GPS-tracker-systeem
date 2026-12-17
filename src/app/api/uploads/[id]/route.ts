// GET /api/uploads/[id] — bestand serveren (auth + entiteitstoegang).
//   - foto's: inline (voorvertoning in de UI);
//   - documenten: als download (attachment);
//   - Range-request: 206 met Content-Range (pdf-viewers).
// DELETE /api/uploads/[id] — bijlage verwijderen (DB-rij + bestand + audit).
import { NextRequest, NextResponse } from "next/server";
import { readFile, stat } from "node:fs/promises";
import { prisma } from "@/lib/db";
import { jsonError, requireAuth, resolveDocumentEntityAccess } from "@/lib/api-helpers";
import { logAudit } from "@/lib/audit";
import { deleteUploadFile, uploadFilePath, uploadFileExists } from "@/lib/uploads";

type Params = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: Params) {
  const result = await requireAuth();
  if (result.res) return result.res;
  const auth = result.auth!;
  const { id } = await params;

  const doc = await prisma.document.findUnique({ where: { id } });
  if (!doc) return jsonError("Niet gevonden", 404);

  const access = await resolveDocumentEntityAccess(doc.entityType, doc.entityId, auth);
  if (!access) return jsonError("Niet gevonden", 404);

  const filePath = uploadFilePath(doc.entityType, doc.entityId, doc.storedName);
  if (!uploadFileExists(doc.entityType, doc.entityId, doc.storedName)) {
    return jsonError("Bestand niet meer aanwezig op de server", 404);
  }
  const info = await stat(filePath);
  const disposition = doc.kind === "photo" ? "inline" : "attachment";
  const headers: Record<string, string> = {
    "Content-Type": doc.mimeType,
    "Content-Disposition": `${disposition}; filename="${encodeURIComponent(doc.originalName)}"`,
    "Cache-Control": "private, max-age=3600",
  };

  // Range-ondersteuning (bv. pdf.js): byte-range van het bestand.
  // RFC 7233: suffix-ranges ("bytes=-500" = laatste 500 bytes), 416 bij
  // onvervulbare ranges, negeren bij syntaxfouten (B18-fix).
  const range = req.headers.get("range");
  if (range) {
    const m = range.match(/^bytes=(\d*)-(\d*)$/);
    const syntacticallyValid = !!m && (m[1] !== "" || m[2] !== "");
    if (syntacticallyValid) {
      const unsatisfiable =
        m![1] === ""
          ? Number(m![2]) <= 0 || info.size === 0 // suffix 0 of leeg bestand
          : Number(m![1]) >= info.size; // start voorbij EOF
      if (unsatisfiable) {
        return new Response(null, {
          status: 416,
          headers: {
            "Content-Range": `bytes */${info.size}`,
            "Accept-Ranges": "bytes",
          },
        });
      }

      let start: number;
      let end: number;
      if (m![1] === "") {
        // Suffix-range: laatste N bytes (eerder abusievelijk de eerste N).
        start = Math.max(0, info.size - Number(m![2]));
        end = info.size - 1;
      } else {
        start = Number(m![1]);
        end = m![2] !== "" ? Math.min(Number(m![2]), info.size - 1) : info.size - 1;
        // last-byte-pos < first-byte-pos: ongeldige range → valt door naar
        // de volledige 200-respons (Range negeren zoals RFC 7233 voorschrijft).
      }
      if (Number.isFinite(start) && start <= end && start < info.size) {
        const buf = await readFile(filePath);
        return new Response(buf.subarray(start, end + 1), {
          status: 206,
          headers: {
            ...headers,
            "Content-Range": `bytes ${start}-${end}/${info.size}`,
            "Accept-Ranges": "bytes",
            "Content-Length": String(end - start + 1),
          },
        });
      }
    }
  }

  const buf = await readFile(filePath);
  return new Response(buf, {
    status: 200,
    headers: { ...headers, "Accept-Ranges": "bytes", "Content-Length": String(info.size) },
  });
}

export async function DELETE(_req: NextRequest, { params }: Params) {
  const result = await requireAuth();
  if (result.res) return result.res;
  const auth = result.auth!;
  const { id } = await params;

  const doc = await prisma.document.findUnique({ where: { id } });
  if (!doc) return jsonError("Niet gevonden", 404);

  const access = await resolveDocumentEntityAccess(doc.entityType, doc.entityId, auth);
  if (!access) return jsonError("Niet gevonden", 404);

  await prisma.document.delete({ where: { id } });
  await deleteUploadFile(doc.entityType, doc.entityId, doc.storedName);

  // Was dit de weergavefoto van een voertuig? Wijs een volgende foto toe.
  if (doc.kind === "photo" && doc.entityType === "vehicle") {
    const current = await prisma.ingestSource.findUnique({
      where: { id: doc.entityId },
      select: { iconUrl: true },
    });
    if (current?.iconUrl === `/api/uploads/${doc.id}`) {
      const next = await prisma.document.findFirst({
        where: { entityType: doc.entityType, entityId: doc.entityId, kind: "photo" },
        orderBy: { createdAt: "asc" },
      });
      await prisma.ingestSource
        .update({
          where: { id: doc.entityId },
          data: { iconUrl: next ? `/api/uploads/${next.id}` : null },
        })
        .catch(() => {});
    }
  }

  await logAudit(auth.user.id, "document.deleted", doc.entityType, doc.entityId, {
    documentId: doc.id,
    kind: doc.kind,
    originalName: doc.originalName,
  });

  return NextResponse.json({ ok: true });
}
