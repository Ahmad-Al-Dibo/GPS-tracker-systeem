"use client";

// Eerste-login-flow:2FA-setup (tot ingeschakeld of overgeslagen) en dán de
// korte rondleiding. Eénmalig per browser voor de rondleiding
// (localStorage); de2FA-setup wordt opnieuw aangeboden tot die daadwerkelijk
// is ingeschakeld. Zo kan een admin die "Later" kiest het later alsnog doen.
import { useEffect, useState } from "react";
import { usePathname } from "next/navigation";
import { TwoFaSetup } from "@/components/two-fa-setup";
import { Tour, TOUR_STORAGE_KEY } from "@/components/tour";

type Phase = "check" | "2fa" | "tour" | "done";

export function Onboarding() {
  const [phase, setPhase] = useState<Phase>("check");
  const pathname = usePathname();

  useEffect(() => {
    let alive = true;
    void (async () => {
      let tourSeen = false;
      try {
        tourSeen = localStorage.getItem(TOUR_STORAGE_KEY) === "1";
      } catch {
        tourSeen = true; // geen opslag → niet gaan zitten herhalen
      }

      let twoFaEnabled = false;
      try {
        const res = await fetch("/api/auth/2fa/status", { cache: "no-store" });
        if (!res.ok) {
          if (alive) setPhase("done"); // niet ingelogd / geen toegang
          return;
        }
        const d = await res.json();
        twoFaEnabled = !!d.enabled;
      } catch {
        if (alive) setPhase("done");
        return;
      }

      if (!alive) return;
      if (tourSeen) setPhase(twoFaEnabled ? "done" : "2fa");
      else setPhase(twoFaEnabled ? "tour" : "2fa");
    })();
    return () => {
      alive = false;
    };
  }, []);

  if (phase === "2fa") {
    // Alleen op het dashboard: geen popups die tijdens het werken op een
    // andere pagina (kaart, taken, …) voorbij het scherm komen.
    if (pathname !== "/app") return null;
    return (
      <TwoFaSetup
        onDone={() => setPhase("tour")}
        onSkip={() => setPhase("tour")}
      />
    );
  }

  if (phase === "tour") {
    if (pathname !== "/app") return null;
    return (
      <Tour
        onClose={() => {
          try {
            localStorage.setItem(TOUR_STORAGE_KEY, "1");
          } catch {
            // geen opslag beschikbaar — volgende login toont de rondleiding opnieuw
          }
          setPhase("done");
        }}
      />
    );
  }

  return null;
}

export default Onboarding;
