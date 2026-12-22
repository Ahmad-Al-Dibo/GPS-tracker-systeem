"use client";

// Herbruikbare upload-UI voor foto's/documenten (Phase 3).
//   <FileUploader>   sleep-en-leg-of-klik upload met voortgang + foutmeldingen
//   <DocumentList>   bijlagen met voorvertoning (foto) of download (pdf),
//                    verwijderen met bevestiging.
// Beide praten met /api/uploads (multipart) — dezelfde component werkt voor
// voertuigen en personen via entityType/entityId.
import { useCallback, useEffect, useRef, useState } from "react";

export type UploadDocument = {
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

function fmtSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Sleep-en-leg zone + bestandskiezer + voortgangsbalk. */
export function FileUploader({
  entityType,
  entityId,
  label,
  accept = "image/jpeg,image/png,image/webp,application/pdf",
  compact = false,
  onUploaded,
}: {
  entityType: "vehicle" | "person" | "report";
  entityId: string;
  label: string;
  accept?: string;
  compact?: boolean;
  onUploaded?: (doc: UploadDocument) => void;
}) {
  const [dragging, setDragging] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const upload = useCallback(
    async (file: File) => {
      setError(null);
      setProgress(0);
      try {
        const body = new FormData();
        body.append("entityType", entityType);
        body.append("entityId", entityId);
        body.append("file", file);
        const doc = await new Promise<UploadDocument>((resolve, reject) => {
          // XHR i.p.v. fetch: fetch heeft geen upload-progress.
          const xhr = new XMLHttpRequest();
          xhr.open("POST", "/api/uploads");
          xhr.upload.onprogress = (e) => {
            if (e.lengthComputable) setProgress(Math.round((e.loaded / e.total) * 100));
          };
          xhr.onload = () => {
            try {
              const data = JSON.parse(xhr.responseText ?? "{}");
              if (xhr.status >= 200 && xhr.status < 300 && data.document) resolve(data.document);
              else reject(new Error(data.error ?? `Upload mislukt (${xhr.status})`));
            } catch {
              reject(new Error("Ongeldig antwoord van de server"));
            }
          };
          xhr.onerror = () => reject(new Error("Netwerkfout tijdens upload"));
          xhr.send(body);
        });
        onUploaded?.(doc);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Upload mislukt");
      } finally {
        setProgress(null);
      }
    },
    [entityType, entityId, onUploaded]
  );

  const pick = (files: FileList | null) => {
    const file = files?.[0];
    if (file) void upload(file);
  };

  return (
    <div>
      <div
        role="button"
        tabIndex={0}
        aria-label={label}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") inputRef.current?.click();
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          pick(e.dataTransfer.files);
        }}
        className={`cursor-pointer rounded-xl border-2 border-dashed text-center transition-colors ${
          dragging ? "border-blue-400 bg-blue-50" : "border-slate-200 hover:border-slate-300"
        } ${compact ? "px-3 py-3" : "px-4 py-6"}`}
      >
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          className="hidden"
          onChange={(e) => pick(e.target.files)}
        />
        {progress !== null ? (
          <div className="mx-auto max-w-xs">
            <div className="text-xs text-slate-500">Uploaden… {progress}%</div>
            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-100">
              <div className="h-full rounded-full bg-blue-500 transition-all" style={{ width: `${progress}%` }} />
            </div>
          </div>
        ) : (
          <div className="text-xs text-slate-500">
            <div className="text-lg">📎</div>
            <div>{label}</div>
            <div className="mt-0.5 text-slate-400">of sleep een bestand hierheen</div>
          </div>
        )}
      </div>
      {error && <p className="mt-1.5 text-xs text-red-600">{error}</p>}
    </div>
  );
}

/** Lijst van bijlagen met voorvertoning/download + verwijderen. */
export function DocumentList({
  documents,
  onChanged,
}: {
  documents: UploadDocument[];
  onChanged?: () => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);

  const remove = async (doc: UploadDocument) => {
    if (!window.confirm(`"${doc.originalName}" definitief verwijderen?`)) return;
    setBusyId(doc.id);
    try {
      const res = await fetch(`/api/uploads/${doc.id}`, { method: "DELETE" });
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error ?? `Verwijderen mislukt (${res.status})`);
      }
      onChanged?.();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : "Verwijderen mislukt");
    } finally {
      setBusyId(null);
    }
  };

  if (documents.length === 0) return null;

  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {documents.map((doc) => (
        <li key={doc.id} className="rounded-xl border border-slate-200 bg-white p-2">
          {doc.kind === "photo" ? (
            <a href={doc.url} target="_blank" rel="noreferrer" className="block">
              {/* eslint-disable-next-line @next/next/no-img-element -- auth-gated API-route; next/image kan hier niet optimaliseren */}
              <img
                src={doc.url}
                alt={doc.originalName}
                loading="lazy"
                className="h-24 w-full rounded-lg object-cover"
              />
            </a>
          ) : (
            <a
              href={doc.url}
              className="flex h-24 w-full flex-col items-center justify-center rounded-lg bg-slate-50 text-slate-500"
            >
              <span className="text-2xl">📄</span>
              <span className="mt-1 max-w-full truncate px-1 text-[10px]">{doc.originalName}</span>
            </a>
          )}
          <div className="mt-1.5 flex items-center justify-between gap-1">
            <span className="truncate text-[10px] text-slate-400">{fmtSize(doc.sizeBytes)}</span>
            <button
              type="button"
              onClick={() => void remove(doc)}
              disabled={busyId === doc.id}
              className="rounded px-1.5 py-0.5 text-[10px] text-red-500 hover:bg-red-50 disabled:opacity-50"
            >
              {busyId === doc.id ? "…" : "Verwijder"}
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Haalt de bijlagen van een entiteit op (met verversfunctie). */
export function useDocuments(
  entityType: "vehicle" | "person" | "report",
  entityId: string,
  kind?: "photo" | "document"
) {
  const [documents, setDocuments] = useState<UploadDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ entityType, entityId });
    if (kind) params.set("kind", kind);
    fetch(`/api/uploads?${params.toString()}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { documents: [] }))
      .then((d: { documents?: UploadDocument[] }) => {
        if (active) setDocuments(d.documents ?? []);
      })
      .catch(() => {
        if (active) setDocuments([]);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [entityType, entityId, kind, tick]);

  return { documents, loading, refresh: useCallback(() => setTick((t) => t + 1), []) };
}

/** Batch-variant: eerste foto per entiteit (bv. avatars in een tabel).
 *  ids als comma-string zodat de referentie stabiel blijft tussen renders. */
export function usePhotoMap(
  entityType: "vehicle" | "person",
  entityIds: string,
  kind: "photo" | "document" = "photo"
): Record<string, UploadDocument> {
  const [map, setMap] = useState<Record<string, UploadDocument>>({});

  useEffect(() => {
    if (!entityIds) {
      setMap({});
      return;
    }
    let active = true;
    const params = new URLSearchParams({ entityType, entityIds, kind });
    fetch(`/api/uploads?${params.toString()}`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : { documents: [] }))
      .then((d: { documents?: UploadDocument[] }) => {
        if (!active) return;
        const next: Record<string, UploadDocument> = {};
        for (const doc of d.documents ?? []) {
          // Lijst is nieuwste-eerst → eerste treft = nieuwste foto.
          if (!(doc.entityId in next)) next[doc.entityId] = doc;
        }
        setMap(next);
      })
      .catch(() => {
        if (active) setMap({});
      });
    return () => {
      active = false;
    };
  }, [entityType, entityIds, kind]);

  return map;
}
