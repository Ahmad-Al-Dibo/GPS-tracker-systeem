"use client";

// GPS Manager — sidebar (desktop) + bottom-nav (mobiel)
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useCallback, useRef } from "react";
import { apiRequest, jsonRequest } from "@/lib/http";
import ToastHost from "@/components/toast-stack";
import ParallaxStarsBackground from "@/components/parallax-stars";
import { Onboarding } from "@/components/onboarding";
import PushSubscribe, { unsubscribePush } from "@/components/push-subscribe";

type NavItem = { href: string; label: string; icon: string };

// Hoofdsecties — desktop-sidebar, mobiele overlay én bottom-nav renderen
// allemaal uit deze lijst (zelfde volgorde).
const NAV_ITEMS: NavItem[] = [
  { href: "/app", label: "Dashboard", icon: "🏠" },
  { href: "/app/map", label: "Kaart", icon: "🗺️" },
  { href: "/app/vehicles", label: "Voertuigen", icon: "🚗" },
  { href: "/app/persons", label: "Personen", icon: "👥" },
  { href: "/app/devices", label: "GPS-apparaten", icon: "📡" },
  { href: "/app/geofences", label: "Geofences", icon: "📍" },
  { href: "/app/rules", label: "Regels", icon: "📋" },
  { href: "/app/locations", label: "Locaties", icon: "📌" },
  { href: "/app/tasks", label: "Taken", icon: "✅" },
  { href: "/app/alerts", label: "Alerts", icon: "⚠️" },
  { href: "/app/notifications", label: "Meldingen", icon: "🔔" },
  { href: "/app/reports", label: "Rapportages", icon: "📊" },
];

// Mobiele bottom-nav: alleen de kern-items (flex-1 verdeelt de breedte);
// de volledige lijst blijft in de sidebar (desktop) en het ☰-menu (mobiel).
const MOBILE_NAV: NavItem[] = [
  { href: "/app", label: "Dashboard", icon: "🏠" },
  { href: "/app/map", label: "Kaart", icon: "🗺️" },
  { href: "/app/vehicles", label: "Voertuigen", icon: "🚗" },
  { href: "/app/tasks", label: "Taken", icon: "✅" },
];

// Admin-hulpmiddelen onder de hoofdnavigatie (niet in de bottom-nav).
const FOOTER_LINKS: { href: string; label: string; adminOnly?: boolean }[] = [
  { href: "/app/settings", label: "Instellingen" },
  { href: "/app/trash", label: "Prullenbak" },
  { href: "/app/dev", label: "Developer", adminOnly: true },
];

/** Stille admin-links onder de nav (desktop-sidebar + mobiele overlay). */
function NavFooterLinks({
  pathname,
  role,
  className = "",
}: {
  pathname: string;
  role?: string;
  className?: string;
}) {
  return (
    <div className={`px-2.5 ${className}`}>
      {FOOTER_LINKS.filter((item) => !item.adminOnly || role === "admin").map((item) => {
        const active =
          pathname === item.href || pathname.startsWith(item.href + "/");
        return (
          <Link
            key={item.href}
            href={item.href}
            className={`block rounded-lg px-3 py-1 text-[11px] transition-colors ${
              active
                ? "text-slate-300"
                : "text-slate-500 hover:bg-slate-800 hover:text-slate-300"
            }`}
            aria-current={active ? "page" : undefined}
          >
            {item.label}
          </Link>
        );
      })}
    </div>
  );
}

/** Notificatie-bel met ongelezen-teller + dropdown (Phase 4b).
 *  Pollt /api/notifications elke 10 s; speelt bij nieuwe notificaties een
 *  geluidje (dempen via 🔇 in de dropdown); markeert alles als gelezen. */
type Notif = {
  id: string;
  title?: string | null;
  body?: string | null;
  dedupeCount?: number;
  isRead: boolean;
  createdAt: string;
};

// ─── Notificatiegeluid ───
// WebAudio-tweetonig signaal (geen audiobestand nodig). Autoplay-beleid: de
// AudioContext wordt op de eerste gebruikersinteractie geunlockt.
let notifAudioCtx: AudioContext | null = null;

function primeNotificationAudio() {
  try {
    if (!notifAudioCtx) notifAudioCtx = new AudioContext();
    if (notifAudioCtx.state === "suspended") void notifAudioCtx.resume();
  } catch {
    // audio niet beschikbaar — geluid is best-effort
  }
}

async function playNotificationBeep() {
  try {
    if (!notifAudioCtx) notifAudioCtx = new AudioContext();
    if (notifAudioCtx.state === "suspended") await notifAudioCtx.resume();
    const ctx = notifAudioCtx;
    if (!ctx || ctx.state !== "running") return;
    const now = ctx.currentTime;
    const notes: [number, number, number][] = [
      [880, 0, 0.16],
      [1320, 0.18, 0.3],
    ];
    for (const [freq, start, dur] of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + start);
      gain.gain.setValueAtTime(0.0001, now + start);
      gain.gain.exponentialRampToValueAtTime(0.25, now + start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + start);
      osc.stop(now + start + dur + 0.05);
    }
  } catch {
    // best-effort: nooit een crash door geluid
  }
}

function NotificationBell() {
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<Notif[]>([]);
  const [open, setOpen] = useState(false);
  const [muted, setMuted] = useState(
    () =>
      typeof localStorage !== "undefined" &&
      localStorage.getItem("gps-notif-mute") === "1"
  );
  const seenIdsRef = useRef<Set<string> | null>(null);

  const refresh = useCallback(async () => {
    // D12: apiRequest — bij fout blijft de teller op de laatst bekende waarde
    // (zelfde gedrag als de vorige stille try/catch).
    const r = await apiRequest<{ unreadCount: number; notifications: Notif[] }>(
      "/api/notifications?limit=10",
      { cache: "no-store" }
    );
    if (!r.ok) return;
    {
      setUnread(r.data.unreadCount);
      const list = r.data.notifications ?? [];
      setItems(list);

      // Nieuwe notificatie(s) → geluid (niet bij eerste lading, niet gedempt)
      const seen = seenIdsRef.current;
      const fresh = seen === null ? [] : list.filter((n) => !seen.has(n.id));
      const isMuted =
        typeof localStorage !== "undefined" &&
        localStorage.getItem("gps-notif-mute") === "1";
      if (fresh.length > 0 && !isMuted) {
        for (let i = 0; i < Math.min(fresh.length, 3); i++) void playNotificationBeep();
      }
      const next = new Set(seen ?? []);
      for (const n of list) next.add(n.id);
      seenIdsRef.current = next;
    }
  }, []);

  useEffect(() => {
    void refresh();
    const t = setInterval(() => void refresh(), 10_000);
    return () => clearInterval(t);
  }, [refresh]);

  // Audio unlock op eerste interactie (autoplay-beleid browsers)
  useEffect(() => {
    const unlock = () => primeNotificationAudio();
    document.addEventListener("pointerdown", unlock, { once: true });
    document.addEventListener("keydown", unlock, { once: true });
    return () => {
      document.removeEventListener("pointerdown", unlock);
      document.removeEventListener("keydown", unlock);
    };
  }, []);

  return (
    <div className="relative">
      <button
        type="button"
        aria-label={`Notificaties${unread > 0 ? ` (${unread} ongelezen)` : ""}`}
        onClick={() => setOpen((o) => !o)}
        className="relative rounded-full p-1.5 text-slate-500 hover:bg-slate-100"
      >
        🔔
        {unread > 0 && (
          <span
            className="status-pulse absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-blue-500 px-1 text-[9px] font-semibold text-white"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      {open && (
        <div className="absolute right-0 top-full z-50 mt-1 w-72 rounded-xl border border-slate-200 bg-white shadow-lg">
          <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
            <p className="text-xs font-semibold text-slate-600">Notificaties</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                title={muted ? "Geluid aanzetten" : "Geluid uitzetten"}
                aria-label={muted ? "Notificatiegeluid aanzetten" : "Notificatiegeluid uitzetten"}
                onClick={() => {
                  const next = !muted;
                  setMuted(next);
                  try {
                    localStorage.setItem("gps-notif-mute", next ? "1" : "0");
                  } catch {
                    // opslag niet beschikbaar — knop werkt in deze sessie wel
                  }
                  if (!next) primeNotificationAudio();
                }}
                className="text-sm leading-none"
              >
                {muted ? "🔇" : "🔊"}
              </button>
              {unread > 0 && (
                <button
                  type="button"
                  className="text-[11px] text-blue-600 hover:underline"
                  onClick={async () => {
                    await apiRequest("/api/notifications", jsonRequest("POST", { all: true }));
                    void refresh();
                  }}
                >
                  Alles als gelezen
                </button>
              )}
            </div>
          </div>
          <ul className="max-h-72 overflow-y-auto">
            {items.length === 0 ? (
              <li className="px-3 py-4 text-center text-xs text-slate-400">Geen notificaties</li>
            ) : (
              items.map((n) => (
                <li
                  key={n.id}
                  className={`border-b border-slate-50 px-3 py-2 text-xs last:border-0 ${
                    n.isRead ? "text-slate-400" : "bg-blue-50/50 text-slate-700"
                  }`}
                >
                  <p className="font-medium">
                    {n.title ?? n.body ?? "Melding"}
                    {(n.dedupeCount ?? 1) > 1 && (
                      <span className="ml-1 rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-500">
                        {n.dedupeCount}×
                      </span>
                    )}
                  </p>
                  {n.title && n.body && <p className="text-slate-400">{n.body}</p>}
                  <p className="mt-0.5 text-[10px] text-slate-400">
                    {new Date(n.createdAt).toLocaleString("nl-NL", {
                      day: "2-digit",
                      month: "short",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </p>
                </li>
              ))
            )}
          </ul>
          <a
            href="/app/notifications"
            className="block border-t border-slate-100 px-3 py-2 text-center text-xs text-blue-600 hover:underline"
          >
            Naar meldingen-inbox
          </a>
        </div>
      )}
    </div>
  );
}

/** Live SSE-status (/api/stream) — design-spec: groene mono status rechtsboven. */
function StreamStatus() {
  const [status, setStatus] = useState<"live" | "offline">("offline");
  useEffect(() => {
    const es = new EventSource("/api/stream");
    es.onopen = () => setStatus("live");
    es.onerror = () => setStatus("offline");
    return () => es.close();
  }, []);
  return (
    <span
      className={`font-mono text-[11px] font-medium ${
        status === "live" ? "text-emerald-500" : "text-zinc-500"
      }`}
      title={status === "live" ? "Live-verbinding actief" : "Geen live-verbinding"}
    >
      ● {status === "live" ? "LIVE" : "OFFLINE"}
    </span>
  );
}

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [me, setMe] = useState<{ username: string; role: string } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadAttempt, setLoadAttempt] = useState(0);
  // Rol-weergave (design-spec): wisselt de kijkwijze, persisteert in
  // localStorage en staat op de shell als data-role (filtering volgt in fase B).
  const [viewRole, setViewRole] = useState<"ops" | "maint">("ops");
  const [searchQ, setSearchQ] = useState("");
  useEffect(() => {
    try {
      const saved = localStorage.getItem("gps-view-role");
      if (saved === "maint" || saved === "ops") setViewRole(saved);
    } catch {
      // geen opslag beschikbaar — standaard "ops"
    }
  }, []);
  const changeViewRole = (r: "ops" | "maint") => {
    setViewRole(r);
    try {
      localStorage.setItem("gps-view-role", r);
    } catch {
      // geen opslag beschikbaar — voorkeur geldt dan voor deze sessie
    }
  };
  // Actieve-pagina-context vervallen (design-spec topbar: zoek + rol).

  const loadMe = useCallback(
    async (signal?: AbortSignal) => {
      const MAX_ATTEMPTS = 2;
      let lastError = "Onbekende fout";

      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        if (signal?.aborted) return;

        // D12: apiRequest i.p.v. ruwe fetch — aborts worden na de await via
        // `signal` gecontroleerd; HTTP-status (401-redirect, 5xx-retry) komt
        // uit `status` (netwerkfouten hebben dat veld niet).
        const r = await apiRequest<{ username: string; role: string }>("/api/me", { signal });
        if (signal?.aborted) return;

        if (r.ok) {
          setMe(r.data);
          setLoadError(null);
          setLoading(false);
          return;
        }

        if (r.status === 401) {
          router.push("/login");
          return;
        }

        if (r.status == null) {
          // Netwerkfout: altijd opnieuw proberen
          lastError = "Netwerkfout — kon de server niet bereiken";
        } else {
          lastError = `Serverfout (${r.status})`;
          // Alleen 5xx opnieuw proberen (transient); 4xx is een client-fout
          if (r.status < 500) break;
        }

        // Wachttijd vóór volgende poging; aborted → stoppen
        if (attempt < MAX_ATTEMPTS) {
          await new Promise<void>((resolve) => {
            const t = setTimeout(resolve, 500 * attempt);
            signal?.addEventListener("abort", () => { clearTimeout(t); resolve(); }, { once: true });
          });
          if (signal?.aborted) return;
        }
      }

      setLoadError(lastError);
      setLoading(false);
    },
    [router]
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadMe(controller.signal);
    return () => controller.abort();
  }, [loadMe, loadAttempt]);

  // Sluit menu bij navigatie
  useEffect(() => {
    setMenuOpen(false);
  }, [pathname]);

  async function logout() {
    // Push-subscription van dit apparaat verwijderen (feature 4.7) —
    // niet-fataal; de logout gaat altijd door.
    await unsubscribePush();
    // D12: apiRequest vangt netfouten op — toch redirecten (zelfde gedrag).
    await apiRequest("/api/auth/logout", { method: "POST" });
    router.push("/");
  }

  if (loading) {
    return (
      <div className="app-loading flex h-screen items-center justify-center">
        <div className="text-slate-400">Laden…</div>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="app-loading flex h-screen flex-col items-center justify-center gap-4 px-6 text-center">
        <p className="text-sm text-red-600">{loadError}</p>
        <button
          onClick={() => {
            setLoading(true);
            setLoadError(null);
            setLoadAttempt((n) => n + 1);
          }}
          className="rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-700"
        >
          Opnieuw proberen
        </button>
      </div>
    );
  }

  return (
    <div className="app-shell flex min-h-screen" data-role={viewRole}>
      {/* Sterrenhemel als vaste achtergrondlaag achter alle pagina's */}
      <ParallaxStarsBackground fixed speed={0.7} starOpacity={0.4} className="-z-10" />
      {/* Eerste-login-flow:2FA-setup + korte rondleiding (eenmalig) */}
      <Onboarding />
      <ToastHost />
      {/* Sidebar desktop */}
      <aside className="app-sidebar fixed inset-y-0 left-0 z-[100] hidden w-[280px] flex-col lg:flex">
        <div className="app-brand flex items-center gap-3 px-4 py-5">
          <span className="app-brand-mark" aria-hidden="true">
            <svg viewBox="0 0 36 36" fill="none">
              <path d="M18 33s11-10.2 11-19A11 11 0 0 0 7 14c0 8.8 11 19 11 19Z" fill="currentColor" />
              <circle cx="18" cy="14" r="4" fill="#10203a" />
              <path d="M25 5a13 13 0 0 1 6 6M27 1a18 18 0 0 1 8 8" stroke="#60a5fa" strokeWidth="2" strokeLinecap="round" />
            </svg>
          </span>
          <div>
            <p className="text-[13px] font-bold text-white">GPS Manager</p>
            <p className="text-[10px] text-slate-400">Track. Manage. Control.</p>
          </div>
        </div>

        <nav className="app-navigation flex-1 overflow-y-auto px-2.5 py-3" aria-label="Hoofdnavigatie">
          {NAV_ITEMS.map((item) => {
            const active =
              pathname === item.href ||
              (item.href !== "/app" && pathname.startsWith(item.href + "/"));
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`app-nav-link mb-0.5 flex items-center gap-2.5 rounded-lg px-3 py-2 text-[13px] transition-colors ${
                  active
                    ? "is-active font-medium text-white"
                    : "text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                }`}
                aria-current={active ? "page" : undefined}
              >
                <span className="app-nav-icon text-[15px]" aria-hidden="true">{item.icon}</span>
                {item.label}
              </Link>
            );
          })}
        </nav>

        <NavFooterLinks pathname={pathname} role={me?.role} className="pb-2" />

        <div className="app-user border-t border-slate-800 px-3 py-3">
          <div className="mb-2 flex min-w-0 items-center gap-2.5 px-1">
            <span className="app-avatar">{me?.username?.slice(0, 1).toUpperCase() ?? "?"}</span>
            <div className="min-w-0">
              <p className="truncate text-[12px] font-semibold text-white">{me?.username ?? ""}</p>
              <p className="text-[10px] text-slate-400">{me?.role ?? "Beheerder"}</p>
            </div>
          </div>
          <button
            onClick={logout}
            className="app-logout flex w-full items-center gap-2 rounded-lg px-3 py-2 text-[12px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            Uitloggen
          </button>
        </div>
      </aside>

      {/* Mobile header */}
      <div className="app-mobile-header fixed inset-x-0 top-0 z-[100] flex items-center justify-between px-4 py-3 lg:hidden">
        <div className="flex items-center gap-2">
          <span className="app-brand-mark app-brand-mark-small" aria-hidden="true">
            <svg viewBox="0 0 36 36" fill="none">
              <path d="M18 33s11-10.2 11-19A11 11 0 0 0 7 14c0 8.8 11 19 11 19Z" fill="currentColor" />
              <circle cx="18" cy="14" r="4" fill="#10203a" />
            </svg>
          </span>
          <span className="text-sm font-bold">GPS Manager</span>
        </div>
        <div className="flex items-center gap-1">
          <PushSubscribe />
          <NotificationBell />
          <button
            onClick={() => setMenuOpen(!menuOpen)}
            className="app-menu-toggle rounded-lg p-2 text-slate-500 hover:bg-slate-100"
            aria-label="Menu"
            aria-expanded={menuOpen}
          >
            {menuOpen ? "✕" : "☰"}
          </button>
        </div>
      </div>

      {/* Mobile menu overlay */}
      {menuOpen && (
        <div className="fixed inset-0 z-[99] lg:hidden">
          <div className="absolute inset-0 bg-black/30" onClick={() => setMenuOpen(false)} />
          <div className="app-mobile-menu absolute right-0 top-14 w-64 rounded-l-xl p-3 shadow-xl">
            <p className="mb-2 px-3 text-[11px] text-slate-500">
              {me?.username ?? ""}
            </p>
            {NAV_ITEMS.map((item) => {
              const active =
                pathname === item.href ||
                (item.href !== "/app" && pathname.startsWith(item.href + "/"));
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  className={`app-nav-link mb-0.5 flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-[13px] ${
                    active
                      ? "is-active font-medium text-white"
                      : "text-slate-400 hover:bg-slate-800"
                  }`}
                  aria-current={active ? "page" : undefined}
                >
                  <span className="app-nav-icon" aria-hidden="true">{item.icon}</span>
                  {item.label}
                </Link>
              );
            })}
            <NavFooterLinks pathname={pathname} role={me?.role} className="mt-1 pb-0.5" />
            <button
              onClick={logout}
              className="app-logout mt-2 flex w-full items-center gap-2 rounded-lg border-t border-slate-800 px-3 py-2.5 text-[13px] text-slate-400"
            >
              Uitloggen
            </button>
          </div>
        </div>
      )}

      {/* Main content */}
      <div className="flex min-w-0 flex-1 flex-col pb-16 lg:pb-0 lg:pl-[280px]">
        <main className="app-main flex min-h-0 flex-1 flex-col">
          <header className="app-topbar hidden items-center justify-between gap-4 px-6 lg:flex">
            {/* Links: zoekveld + rol-wisselaar (design-spec) */}
            <div className="flex min-w-0 items-center gap-3">
              <form
                className="w-[384px] max-w-[42vw]"
                onSubmit={(e) => {
                  e.preventDefault();
                  const q = searchQ.trim().toLowerCase();
                  if (!q) return;
                  const hit = NAV_ITEMS.find((i) => i.label.toLowerCase().includes(q));
                  if (hit) router.push(hit.href);
                }}
              >
                <input
                  type="search"
                  value={searchQ}
                  onChange={(e) => setSearchQ(e.target.value)}
                  placeholder="Zoek pagina… (Enter)"
                  aria-label="Zoeken"
                  className="w-full rounded-lg border border-zinc-700/60 bg-[#18181B] px-3 py-2 text-[13px] text-zinc-100 placeholder-zinc-500 focus:border-blue-500 focus:outline-none"
                />
              </form>
              <div className="flex shrink-0 origin-left scale-90 items-center gap-1 rounded-full border border-zinc-700/60 bg-[#18181B] p-1 text-[12px] sm:scale-100">
                {(["ops", "maint"] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={viewRole === r}
                    onClick={() => changeViewRole(r)}
                    className={`rounded-full px-3 py-1 font-semibold transition-colors ${
                      viewRole === r
                        ? "bg-[#2563eb] text-white"
                        : "text-zinc-400 hover:text-white"
                    }`}
                  >
                    {r === "ops" ? "Ops" : "Maint"}
                  </button>
                ))}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              <StreamStatus />
              <PushSubscribe />
              <NotificationBell />
              <span className="app-avatar app-avatar-top">
                {me?.username?.slice(0, 1).toUpperCase() ?? "?"}
              </span>
              <div>
                <p className="text-[12px] font-semibold text-zinc-100">{me?.username ?? ""}</p>
                <p className="text-[10px] text-zinc-500">{me?.role ?? "Beheerder"}</p>
              </div>
            </div>
          </header>
          <div className="app-content min-h-0 flex-1">{children}</div>
        </main>
      </div>

      {/* Mobile bottom nav */}
      <nav className="app-bottom-nav fixed inset-x-0 bottom-0 z-[100] flex lg:hidden" aria-label="Mobiele navigatie">
        {MOBILE_NAV.map((item) => {
          const active =
            pathname === item.href ||
            (item.href !== "/app" && pathname.startsWith(item.href + "/"));
          return (
            <Link
              key={item.href}
              href={item.href}
              className={`app-bottom-link flex flex-1 flex-col items-center gap-0.5 py-2 text-[10px] ${
                active ? "text-blue-600" : "text-slate-400"
              }`}
              aria-current={active ? "page" : undefined}
            >
              <span className="app-nav-icon text-lg" aria-hidden="true">{item.icon}</span>
              {item.label}
            </Link>
          );
        })}
      </nav>
    </div>
  );
}
