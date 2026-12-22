"use client";

// Toast-stack (design-spec): vaste stack rechtsboven, slide-in van rechts,
// severity-rand links (emerald/oranje/rood), 10px ondertitel.
// Toont alléén NOTIFICATIES die na de eerste lading binnenkomen.
import { useEffect, useRef, useState } from "react";

type Toast = {
  id: string;
  title: string;
  message: string | null;
  severity: string;
  createdAt: string;
};

const TONE: Record<string, string> = {
  info: "border-l-blue-500",
  warning: "border-l-orange-500",
  critical: "border-l-red-500",
};

export default function ToastHost() {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const seenRef = useRef<Set<string> | null>(null);

  useEffect(() => {
    let alive = true;
    const tick = async () => {
      try {
        const res = await fetch("/api/notifications?limit=10", { cache: "no-store" });
        if (!res.ok || !alive) return;
        const d = (await res.json()) as { notifications?: Toast[] };
        const list = d.notifications ?? [];
        const seen = seenRef.current;
        if (seen !== null) {
          const fresh = list.filter((n) => !seen.has(n.id)).slice(0, 3);
          if (fresh.length > 0) {
            setToasts((prev) => [...prev, ...fresh].slice(-4));
            for (const f of fresh) {
              window.setTimeout(
                () => setToasts((prev) => prev.filter((t) => t.id !== f.id)),
                6000
              );
            }
          }
        }
        const next = new Set(seen ?? []);
        for (const n of list) next.add(n.id);
        seenRef.current = next;
      } catch {
        // tijdelijke netwerkfout — volgende poll probeert opnieuw
      }
    };
    void tick();
    const t = setInterval(() => void tick(), 10_000);
    return () => {
      alive = false;
      clearInterval(t);
    };
  }, []);

  if (toasts.length === 0) return null;
  return (
    <div
      className="fixed right-6 top-6 z-[200] flex w-[320px] flex-col gap-2"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`toast-in rounded-2xl border border-l-4 border-slate-200 ${
            TONE[t.severity] ?? "border-l-blue-500"
          } bg-white p-3 shadow-lg`}
        >
          <p className="truncate text-[13px] font-semibold text-slate-900">{t.title}</p>
          {t.message && (
            <p className="mt-0.5 line-clamp-2 text-[10px] text-slate-500">{t.message}</p>
          )}
          <p className="mt-1 text-[10px] text-slate-400">
            {new Date(t.createdAt).toLocaleTimeString("nl-NL")}
          </p>
        </div>
      ))}
    </div>
  );
}
