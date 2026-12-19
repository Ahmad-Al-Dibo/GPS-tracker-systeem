"use client";

// API Keys — light theme, mockup-stijl
import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorBanner } from "@/components/ui";
import { Modal } from "@/components/modal";
import { apiRequest, jsonRequest } from "@/lib/http";
import { copyText as copyTextToClipboard } from "@/lib/clipboard";

type ApiKeyRow = {
  id: string;
  keyPrefix: string;
  label: string;
  scopes: string[];
  isActive: boolean;
  createdAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
};

/** Beschikbare v1-scopes (feature 4.9) — moet overeenkomen met lib/api-keys. */
const V1_SCOPES: { scope: string; label: string; desc: string }[] = [
  { scope: "vehicles:read", label: "Voertuigen uitlezen", desc: "GET /api/v1/vehicles" },
  { scope: "events:read", label: "Events uitlezen", desc: "GET /api/v1/events" },
];

export default function ApiKeysPage() {
  const [keys, setKeys] = useState<ApiKeyRow[]>([]);
  const [showCreate, setShowCreate] = useState(false);
  const [label, setLabel] = useState("");
  const [scopes, setScopes] = useState<string[]>([]);
  const [createdKey, setCreatedKey] = useState<{ raw: string; label: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  // Succes-timers bijhouden: een setTimeout na unmount zou setState op een
  // niet meer bestaande component aanroepen.
  const successTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    return () => {
      if (successTimerRef.current) clearTimeout(successTimerRef.current);
    };
  }, []);

  function flashSuccess(msg: string, ms: number) {
    setSuccess(msg);
    if (successTimerRef.current) clearTimeout(successTimerRef.current);
    successTimerRef.current = setTimeout(() => setSuccess(null), ms);
  }

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/keys");
      if (!res.ok) throw new Error(`Fout ${res.status}`);
      const d = await res.json();
      setKeys(d.keys);
    } catch {
      setError("API-keys laden mislukt");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function createKey() {
    setCreating(true);
    setError(null);
    try {
      const r = await apiRequest<{ apiKey: string; label: string }>(
        "/api/keys",
        jsonRequest("POST", { label: label.trim() || "Default", scopes })
      );
      if (!r.ok) {
        setError(r.error);
        return;
      }
      setCreatedKey({ raw: r.data.apiKey, label: r.data.label });
      setShowCreate(false);
      setLabel("");
      setScopes([]);
      flashSuccess("API-key succesvol aangemaakt!", 4000);
      void load();
    } finally {
      setCreating(false);
    }
  }

  async function revokeKey(id: string) {
    if (!confirm("Deze key intrekken? Verzoeken ermee worden geweigerd.")) return;
    const r = await apiRequest(`/api/keys/${id}`, { method: "DELETE" });
    if (!r.ok) {
      setError(r.error);
      return;
    }
    void load();
  }

  async function copyKey(raw: string) {
    if (await copyTextToClipboard(raw)) {
      flashSuccess("Gekopieerd!", 2000);
    } else {
      flashSuccess("Kopiëren mislukt — selecteer de key handmatig.", 3000);
    }
  }

  return (
    <div className="p-4 lg:p-6">
      <div className="mb-4 lg:mb-6">
        <h1 className="text-xl font-bold lg:text-2xl">API Keys</h1>
        <p className="text-sm text-slate-500">
          API-keys stellen externe systemen en integraties in staat om veilig te communiceren met je GPS-systeem.
        </p>
        <p className="mt-1 text-xs text-slate-400">
          Publieke API v1:{" "}
          <a
            href="/api/v1/openapi"
            target="_blank"
            rel="noreferrer"
            className="text-blue-600 hover:underline"
          >
            OpenAPI-documentatie
          </a>{" "}
          · authenticatie via <code className="rounded bg-slate-100 px-1">X-API-Key</code>{" "}
          op <code className="rounded bg-slate-100 px-1">/api/v1/*</code>
        </p>
      </div>

      {success && (
        <p className="mb-4 rounded-lg bg-green-50 px-4 py-2.5 text-sm text-green-700">
          ✓ {success}
        </p>
      )}
      <ErrorBanner>{error}</ErrorBanner>

      <button
        onClick={() => setShowCreate(true)}
        className="mb-6 w-full rounded-lg bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 sm:w-auto sm:px-6"
      >
        + Create API Key
      </button>

      {/* Create form — centrale modal */}
      {showCreate && (
        <Modal open={showCreate} onClose={() => setShowCreate(false)} title="Nieuwe API-key">
          <label className="block text-sm text-slate-700">
            Label
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Bijv. Production Key"
              autoFocus
              className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 placeholder-slate-400 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
            />
          </label>

          {/* Scopes voor de publieke API v1 (feature 4.9) */}
          <div className="mt-4">
            <p className="text-sm text-slate-700">
              Scopes voor de publieke API v1
            </p>
            <p className="mb-2 text-xs text-slate-400">
              Zonder scopes kan de key alleen de interne API gebruiken; met scopes
              ook <code className="rounded bg-slate-100 px-1">/api/v1</code> voor
              derden.
            </p>
            <div className="space-y-1.5">
              {V1_SCOPES.map((s) => (
                <label
                  key={s.scope}
                  className="flex items-start gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm hover:bg-slate-50"
                >
                  <input
                    type="checkbox"
                    checked={scopes.includes(s.scope)}
                    onChange={() =>
                      setScopes((prev) =>
                        prev.includes(s.scope)
                          ? prev.filter((x) => x !== s.scope)
                          : [...prev, s.scope]
                      )
                    }
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-medium text-slate-800">{s.label}</span>
                    <span className="ml-2 font-mono text-xs text-slate-400">
                      {s.scope}
                    </span>
                    <span className="block text-xs text-slate-400">{s.desc}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>
          <div className="mt-4 flex gap-2">
            <button onClick={createKey} disabled={creating}
              className="rounded-lg bg-blue-600 px-5 py-2 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50">
              {creating ? "Bezig…" : "Aanmaken"}
            </button>
            <button onClick={() => setShowCreate(false)}
              className="rounded-lg border border-slate-300 px-5 py-2 text-sm text-slate-700 hover:bg-slate-50">
              Annuleren
            </button>
          </div>
        </Modal>
      )}

      {/* Created key popup */}
      {createdKey && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <div className="mb-3 flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-green-100 text-green-600">✓</span>
              <div>
                <h3 className="font-semibold text-slate-900">API key created successfully!</h3>
                <p className="text-sm text-slate-500">
                  Zorg dat je de key nu kopieert — je kunt hem daarna niet meer zien.
                </p>
              </div>
            </div>
            <div className="mb-4 rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="break-all font-mono text-sm text-slate-800">{createdKey.raw}</p>
            </div>
            <div className="flex justify-end gap-2">
              <button onClick={() => void copyKey(createdKey.raw)}
                className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">
                📋 Copy
              </button>
              <button onClick={() => setCreatedKey(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm text-slate-700 hover:bg-slate-50">
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Key list */}
      {loading ? (
        <p className="text-sm text-slate-400">Laden…</p>
      ) : keys.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
          <p className="text-3xl">🔑</p>
          <p className="mt-2 text-sm text-slate-400">
            Nog geen API-keys. Maak er een om te beginnen.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {keys.map((k) => (
            <li key={k.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-sm">🔑</span>
                    <p className="truncate font-semibold text-slate-900">{k.label}</p>
                  </div>
                  <p className="mt-0.5 font-mono text-xs text-blue-600">{k.keyPrefix}</p>
                  {k.scopes.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {k.scopes.map((s) => (
                        <span
                          key={s}
                          className="rounded-full bg-indigo-50 px-2 py-0.5 font-mono text-[10px] text-indigo-700"
                          title="Scope voor de publieke API v1"
                        >
                          {s}
                        </span>
                      ))}
                    </div>
                  )}
                  <p className="mt-1 text-xs text-slate-400">
                    Aangemaakt: {new Date(k.createdAt).toLocaleDateString()}
                    {k.lastUsedAt && ` · Laatst gebruikt: ${new Date(k.lastUsedAt).toLocaleDateString()}`}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium ${
                    k.isActive ? "bg-green-50 text-green-700" : "bg-red-50 text-red-600"
                  }`}>
                    {k.isActive ? "● Active" : "● Revoked"}
                  </span>
                  {k.isActive && (
                    <button onClick={() => void revokeKey(k.id)}
                      className="rounded-lg px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50">
                      Revoke
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
