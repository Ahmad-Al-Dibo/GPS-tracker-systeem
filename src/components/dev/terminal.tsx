"use client";

// Developer-terminal: ontgrendelen (wachtwoord + eventuele2FA-code) →
// commando's uit een strikte allowlist uitvoeren (lib/dev-commands). Geen
// vrije shell: alleen deze commando's, dus een onbevoegde met een open
// sessie kan hier niets mee kapotmaken.
import { useEffect, useRef, useState } from "react";
import { Modal } from "@/components/modal";
import { fieldClass } from "@/components/ui";

type Line = { kind: "sys" | "in" | "out" | "err"; text: string };
type CommandMeta = {
  id: string;
  title: string;
  description: string;
  example: string;
  linuxOnly: boolean;
};

const TOKEN_KEY = "gps-dev-unlock";
const WELCOME: Line[] = [
  { kind: "sys", text: "GPS Manager — serverterminal" },
  {
    kind: "sys",
    text: "Alleen vaste, veilige commando's zijn toegestaan. Typ 'help' of klik op Commando's voor de lijst.",
  },
];

function readStoredToken(): string | null {
  try {
    const raw = sessionStorage.getItem(TOKEN_KEY);
    if (!raw) return null;
    const { token, expiresAt } = JSON.parse(raw) as { token: string; expiresAt: number };
    if (typeof token !== "string" || Date.now() >= expiresAt) {
      sessionStorage.removeItem(TOKEN_KEY);
      return null;
    }
    return token;
  } catch {
    return null;
  }
}

export function DevTerminal() {
  const [token, setToken] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [pw, setPw] = useState("");
  const [code, setCode] = useState("");
  const [needCode, setNeedCode] = useState(false);
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const [unlockBusy, setUnlockBusy] = useState(false);

  const [lines, setLines] = useState<Line[]>(WELCOME);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [commands, setCommands] = useState<CommandMeta[] | null>(null);
  const [showCommands, setShowCommands] = useState(false);
  const [selectedCmd, setSelectedCmd] = useState<CommandMeta | null>(null);

  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Token bij laden (sessionStorage overleeft een herload binnen15 min)
  useEffect(() => {
    setToken(readStoredToken());
    setReady(true);
  }, []);

  // Scroll automatisch mee naar de laatste regel
  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines]);

  // Commando-lijst ophalen (één keer, voor de popup)
  useEffect(() => {
    void (async () => {
      try {
        const res = await fetch("/api/dev/commands");
        if (!res.ok) return;
        const d = await res.json();
        setCommands(d.commands ?? []);
      } catch {
        // lijst blijft leeg; 'help' toont dan een melding
      }
    })();
  }, []);

  function push(line: Line) {
    setLines((prev) => [...prev, line]);
  }

  async function unlock(e: React.FormEvent) {
    e.preventDefault();
    setUnlockBusy(true);
    setUnlockError(null);
    try {
      const res = await fetch("/api/dev/unlock", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password: pw, code }),
      });
      const d = await res.json().catch(() => null);
      if (res.status === 401 && d?.requiresCode) {
        setNeedCode(true);
        setUnlockError(null);
        return;
      }
      if (!res.ok) {
        setUnlockError(d?.error ?? "Ontgrendelen mislukt");
        return;
      }
      const expiresAt = Date.now() + (d.expiresInMs ?? 15 * 60_000);
      try {
        sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token: d.token, expiresAt }));
      } catch {
        // geen opslag → token blijft alleen in deze sessie
      }
      setToken(d.token);
      setPw("");
      setCode("");
      push({ kind: "sys", text: "✓ Ontgrendeld — je kunt commando's uitvoeren (15 min geldig)." });
      inputRef.current?.focus();
    } catch {
      setUnlockError("Netwerkfout");
    } finally {
      setUnlockBusy(false);
    }
  }

  async function run(commandLine: string) {
    const trimmed = commandLine.trim();
    if (!trimmed || busy) return;
    push({ kind: "in", text: trimmed });
    setHistory((h) => [trimmed, ...h].slice(0, 50));
    setHistoryIdx(-1);
    setInput("");

    // Client-side commando's
    const [head] = trimmed.split(/\s+/);
    if (head === "clear") {
      setLines([]);
      return;
    }
    if (head === "help") {
      push({
        kind: "sys",
        text: commands
          ? "Commando's: " + commands.map((c) => c.id).join(", ") + " · 'clear' wist het scherm"
          : "Commandolijst nog niet geladen — open de knop Commando's.",
      });
      return;
    }

    if (!token) {
      push({ kind: "err", text: "Ontgrendel eerst (wachtwoord + code)." });
      return;
    }

    // Eerste woord = commando-id, rest = argumenten
    const [id, ...args] = trimmed.split(/\s+/);
    setBusy(true);
    try {
      const res = await fetch("/api/dev/exec", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, id, args }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) {
        push({ kind: "err", text: d?.error ?? `Uitvoering mislukt (${res.status})` });
        if (res.status === 401) {
          setToken(null);
          try {
            sessionStorage.removeItem(TOKEN_KEY);
          } catch {
            // geen opslag
          }
          push({ kind: "sys", text: "Token verlopen — ontgrendel opnieuw." });
        }
      } else {
        push({ kind: d.ok ? "out" : "err", text: d.output ?? "(geen uitvoer)" });
      }
    } catch {
      push({ kind: "err", text: "Netwerkfout" });
    } finally {
      setBusy(false);
      inputRef.current?.focus();
    }
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") {
      void run(input);
      return;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      const next = Math.min(historyIdx + 1, history.length - 1);
      if (next >= 0) {
        setHistoryIdx(next);
        setInput(history[next]);
      }
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      const next = historyIdx - 1;
      setHistoryIdx(next);
      setInput(next >= 0 ? history[next] : "");
    }
  }

  const lineColor: Record<Line["kind"], string> = {
    sys: "text-zinc-500",
    in: "text-emerald-400",
    out: "text-zinc-200",
    err: "text-red-400",
  };

  return (
    <div className="space-y-3">
      {/* ── Ontgrendeling (extra verificatielaag) ── */}
      {ready && !token && (
        <form
          onSubmit={unlock}
          className="glass-panel space-y-3 p-5"
          aria-label="Terminal ontgrendelen"
        >
          <div>
            <h3 className="font-semibold text-slate-900">🔒 Serverterminal ontgrendelen</h3>
            <p className="mt-1 text-sm text-slate-500">
              De terminal kan de server beïnvloeden. Bevestig daarom opnieuw wie je
              bent — dit is extra beveiliging bovenop je ingelogde sessie.
            </p>
          </div>
          <label className="block text-sm text-slate-700">
            Wachtwoord
            <input
              type="password"
              value={pw}
              onChange={(e) => setPw(e.target.value)}
              required
              autoComplete="current-password"
              className={`${fieldClass} mt-1 w-full`}
            />
          </label>
          {needCode && (
            <label className="block text-sm text-slate-700">
              Verificatiecode (uit je authenticator-app)
              <input
                value={code}
                onChange={(e) => setCode(e.target.value)}
                required
                inputMode="numeric"
                autoComplete="one-time-code"
                placeholder="123456"
                className={`${fieldClass} mt-1 w-full font-mono tracking-[0.3em]`}
              />
            </label>
          )}
          {unlockError && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{unlockError}</p>
          )}
          <button
            type="submit"
            disabled={unlockBusy}
            className="w-full rounded-lg bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {unlockBusy ? "Controleren…" : "Ontgrendelen"}
          </button>
        </form>
      )}

      {/* ── Terminal ── */}
      <div className="overflow-hidden rounded-xl border border-zinc-800 bg-[#0A0A0C]">
        <div className="flex items-center justify-between border-b border-zinc-800 bg-[#101013] px-4 py-2">
          <span className="flex items-center gap-2 font-mono text-[11px] text-zinc-500">
            <span className="h-2.5 w-2.5 rounded-full bg-red-500/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-amber-500/70" />
            <span className="h-2.5 w-2.5 rounded-full bg-emerald-500/70" />
            <span className="ml-2">gps-web — terminal</span>
          </span>
          <button
            type="button"
            onClick={() => {
              setSelectedCmd(null);
              setShowCommands(true);
            }}
            className="rounded-lg border border-zinc-700/60 bg-[#18181B] px-3 py-1 text-xs font-semibold text-zinc-200 transition hover:border-blue-500/60 hover:text-white"
          >
            📋 Commando&apos;s
          </button>
        </div>

        <div
          ref={scrollRef}
          className="h-[380px] overflow-y-auto px-4 py-3 font-mono text-[12px] leading-5"
          onClick={() => inputRef.current?.focus()}
        >
          {lines.map((l, i) => (
            <div key={i} className={`whitespace-pre-wrap break-all ${lineColor[l.kind]}`}>
              {l.kind === "in" && <span className="text-blue-400">$ </span>}
              {l.text}
            </div>
          ))}
          {busy && <div className="text-zinc-500">…</div>}
        </div>

        <div className="flex items-center gap-2 border-t border-zinc-800 bg-[#101013] px-4 py-2.5">
          <span className="font-mono text-sm text-emerald-400">$</span>
          <input
            ref={inputRef}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={onKeyDown}
            disabled={!token || busy}
            spellCheck={false}
            autoComplete="off"
            placeholder={token ? "commando typen…" : "eerst ontgrendelen"}
            aria-label="Terminalinvoer"
            className="w-full bg-transparent font-mono text-sm text-zinc-100 outline-none placeholder:text-zinc-600 disabled:cursor-not-allowed"
          />
          <button
            type="button"
            onClick={() => void run(input)}
            disabled={!token || busy || !input.trim()}
            className="rounded-md bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-40"
          >
            ▶
          </button>
        </div>
      </div>

      {/* ── Commando-popup: uitleg + voorbeeld per commando ── */}
      {showCommands && (
        <Modal
          open
          onClose={() => setShowCommands(false)}
          title="Commando's — uitleg en voorbeeld"
          size="md"
        >
          <div className="space-y-2">
            <p className="text-sm text-slate-600">
              Klik een commando om de uitleg te lezen. Met <strong>Invoeren</strong>{" "}
              komt het in de terminal (je kunt het nog aanpassen), met{" "}
              <strong>Uitvoeren</strong> draait het meteen.
            </p>
            {(commands ?? []).map((c) => (
              <div
                key={c.id}
                className={`rounded-xl border p-3 transition ${
                  selectedCmd?.id === c.id
                    ? "border-blue-500/60 bg-blue-500/5"
                    : "border-slate-200 hover:border-blue-300"
                }`}
              >
                {/* Titel-knop (geen geneste buttons — die knipt de browser uit elkaar) */}
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-2 text-left"
                  onClick={() =>
                    setSelectedCmd((cur) => (cur?.id === c.id ? null : c))
                  }
                >
                  <code className="rounded bg-slate-100 px-2 py-0.5 font-mono text-xs font-semibold text-slate-800">
                    {c.example}
                  </code>
                  <span className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    {c.title}
                  </span>
                </button>

                {selectedCmd?.id === c.id && (
                  <div className="mt-2 space-y-2">
                    <p className="text-sm leading-6 text-slate-600">{c.description}</p>
                    {c.linuxOnly && (
                      <p className="text-xs text-amber-600">
                        ⚠ Werkt alleen op de Linux-server (productie), niet lokaal.
                      </p>
                    )}
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setInput(c.example);
                          setShowCommands(false);
                          inputRef.current?.focus();
                        }}
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                      >
                        Invoeren
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowCommands(false);
                          void run(c.example);
                        }}
                        className="rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                      >
                        ▶ Uitvoeren
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}
            {commands === null && (
              <p className="text-sm text-slate-400">Commandolijst laden…</p>
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

export default DevTerminal;
