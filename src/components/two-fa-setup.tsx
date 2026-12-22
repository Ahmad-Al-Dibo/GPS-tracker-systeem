"use client";

// Twee-factor setup als doorlopende popup (3 stappen):
// 1) uitleg + QR-code + sleutel, 2) code uit de app bevestigen,
// 3) backup-codes bewaren (één keer getoond). Sluiten vóór stap3 betekent
// "Later":2FA blijft uit en de setup wordt opnieuw aangeboden bij de
// volgende login.
import { useEffect, useState } from "react";
import { Modal } from "@/components/modal";
import { copyText } from "@/lib/clipboard";

type Step = "intro" | "code" | "done";

export interface TwoFaSetupProps {
  /** Afronden =2FA staat aan → daarna gaat de rondleiding van start. */
  onDone: () => void;
  /** Later/sluiterknop: setup overslaan (nog niet ingeschakeld). */
  onSkip: () => void;
}

export function TwoFaSetup({ onDone, onSkip }: TwoFaSetupProps) {
  const [step, setStep] = useState<Step>("intro");
  const [qr, setQr] = useState<string | null>(null);
  const [secret, setSecret] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [backupCodes, setBackupCodes] = useState<string[]>([]);
  const [copied, setCopied] = useState<string | null>(null);

  // Stap1: sleutel + QR ophalen
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/auth/2fa/setup", { method: "POST" });
        if (!res.ok) {
          const d = await res.json().catch(() => null);
          if (alive) setError(d?.error ?? "Installatie kon niet gestart worden");
          return;
        }
        const d = await res.json();
        if (alive) {
          setQr(d.qr);
          setSecret(d.secret);
        }
      } catch {
        if (alive) setError("Netwerkfout");
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  async function confirmCode(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/auth/2fa/enable", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code }),
      });
      const d = await res.json().catch(() => null);
      if (!res.ok) {
        setError(d?.error ?? "Bevestigen mislukt");
        return;
      }
      setBackupCodes(d.backupCodes ?? []);
      setStep("done");
    } catch {
      setError("Netwerkfout");
    } finally {
      setBusy(false);
    }
  }

  async function copy(value: string, key: string) {
    const ok = await copyText(value);
    if (ok) {
      setCopied(key);
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 2000);
    }
  }

  return (
    <Modal
      open
      onClose={onSkip}
      title={step === "done" ? "Backup-codes bewaren" : "Twee-factor inschakelen"}
    >
      {step === "intro" && (
        <div className="space-y-4">
          <p className="text-sm leading-6 text-slate-600">
            Met twee-factor-authenticatie logt u in met uw wachtwoord{" "}
            <strong>én</strong> een code uit een app op uw telefoon. Zo kan
            iemand met uw wachtwoord er niet in.
          </p>

          <ol className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-700">
            <li>
              <strong>1.</strong> Open een authenticator-app (bijv. Google
              Authenticator, Microsoft Authenticator of1Password).
            </li>
            <li>
              <strong>2.</strong> Scan de QR-code hieronder, of voer de
              sleutel handmatig in.
            </li>
            <li>
              <strong>3.</strong> Voer de6-cijferige code die de app toont in
              ter bevestiging.
            </li>
          </ol>

          <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
            <div
              className="flex-shrink-0 rounded-xl border border-slate-200 bg-white p-2"
              aria-label="QR-code voor authenticator-app"
              // QR komt van onze eigen server (SVG), geen gebruikersinvoer
              dangerouslySetInnerHTML={{ __html: qr ?? "" }}
            />
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium uppercase tracking-wide text-slate-500">
                Sleutel (voor handmatige invoer)
              </p>
              <p className="mt-1 break-all rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-mono text-xs text-slate-800 select-all">
                {secret ?? "Laden…"}
              </p>
              <button
                type="button"
                onClick={() => secret && void copy(secret, "secret")}
                className="mt-2 rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
              >
                {copied === "secret" ? "✓ Gekopieerd" : "Sleutel kopiëren"}
              </button>
            </div>
          </div>

          {error && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>
          )}

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setStep("code")}
              disabled={!secret}
              className="flex-1 rounded-lg bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              Ik heb de app gescand →
            </button>
            <button
              type="button"
              onClick={onSkip}
              className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm text-slate-600 hover:bg-slate-50"
            >
              Later
            </button>
          </div>
        </div>
      )}

      {step === "code" && (
        <form onSubmit={confirmCode} className="space-y-4">
          <p className="text-sm leading-6 text-slate-600">
            Voer de <strong>6 cijfers</strong> in die nu in je app staan. De
            code verandert elke30 seconden — snel invoeren is prima.
          </p>
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            required
            inputMode="numeric"
            autoComplete="one-time-code"
            autoFocus
            placeholder="123456"
            className="w-full rounded-lg border border-slate-300 bg-white px-4 py-3 text-center font-mono text-2xl tracking-[0.4em] text-slate-900 placeholder-slate-300 focus:border-blue-500 focus:ring-2 focus:ring-blue-100"
          />
          {error && (
            <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-600">{error}</p>
          )}
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={busy || code.replace(/\D/g, "").length !== 6}
              className="flex-1 rounded-lg bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
            >
              {busy ? "Controleren…" : "Bevestigen en inschakelen"}
            </button>
            <button
              type="button"
              onClick={() => setStep("intro")}
              className="rounded-lg border border-slate-300 px-4 py-2.5 text-sm text-slate-600 hover:bg-slate-50"
            >
              Terug
            </button>
          </div>
        </form>
      )}

      {step === "done" && (
        <div className="space-y-4">
          <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm font-medium text-emerald-700">
            ✓ Twee-factor is nu ingeschakeld.
          </p>
          <p className="text-sm leading-6 text-slate-600">
            Bewaar deze <strong>backup-codes</strong> op een veilige plek
            (bijv. een wachtwoordmanager of een briefje in je kluis). Elk code
            werkt <strong>één keer</strong> — als je telefoon kwijt bent.
          </p>
          <ul className="grid grid-cols-2 gap-2">
            {backupCodes.map((c) => (
              <li
                key={c}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-center font-mono text-sm text-slate-800 select-all"
              >
                {c}
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => void copy(backupCodes.join("\n"), "backup")}
            className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
          >
            {copied === "backup" ? "✓ Alle codes gekopieerd" : "Alle codes kopiëren"}
          </button>
          <button
            type="button"
            onClick={onDone}
            className="w-full rounded-lg bg-blue-600 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
          >
            Ik heb ze bewaard → verder
          </button>
        </div>
      )}
    </Modal>
  );
}

export default TwoFaSetup;
