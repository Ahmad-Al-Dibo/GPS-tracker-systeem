"use client";

// MagicBento-stijl interactieve kaart: spotlight die de muis volgt, glow-rand,
// zwevende deeltjes (sterren), 3D-tilt, magnetism en klik-ripple.
// Bewust ZONDER GSAP/DOM-partikel-deps (zoals de referentie) — pure CSS +
// DOM, zodat de rest van de app geen extra bundle meesleept.
// Let op: content die boven de spotlight moet uitkomen krijgt `relative z-10`;
// de spotlight zelf zit op z-index -1 (ouder heeft `isolation: isolate`).
import { useCallback, useEffect, useRef, type ReactNode } from "react";

export interface BentoCardProps {
  children: ReactNode;
  className?: string;
  /** Zwevende deeltjes (sterren) bij hover */
  enableStars?: boolean;
  /** Radiale gloed die de muis volgt */
  enableSpotlight?: boolean;
  /** Glow-rand rond de muispositie */
  enableBorderGlow?: boolean;
  /** 3D-kanteling bij hover */
  enableTilt?: boolean;
  /** Kaart trekt subtiel naar de cursor */
  enableMagnetism?: boolean;
  /** Ripple-effect bij klikken */
  clickEffect?: boolean;
  /** Aantal deeltjes per hover */
  particleCount?: number;
  /** RGB-string zonder haakjes, bv "59, 130, 246" */
  glowColor?: string;
  /** Straal van de spotlight in px */
  spotlightRadius?: number;
  /** Alles uitzetten (bv. reduced-motion) */
  disableAnimations?: boolean;
}

const DEFAULT_GLOW = "59, 130, 246";
const MOBILE_BREAKPOINT = 768;

export function BentoCard({
  children,
  className = "",
  enableStars = true,
  enableSpotlight = true,
  enableBorderGlow = true,
  enableTilt = true,
  enableMagnetism = true,
  clickEffect = true,
  particleCount = 10,
  glowColor = DEFAULT_GLOW,
  spotlightRadius = 300,
  disableAnimations = false,
}: BentoCardProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const particlesRef = useRef<HTMLDivElement[]>([]);
  const timeoutsRef = useRef<number[]>([]);
  const hoveredRef = useRef(false);
  const activeRef = useRef(true);

  const clearParticles = useCallback(() => {
    timeoutsRef.current.forEach((t) => window.clearTimeout(t));
    timeoutsRef.current = [];
    particlesRef.current.forEach((p) => {
      p.classList.add("is-out");
      window.setTimeout(() => p.remove(), 320);
    });
    particlesRef.current = [];
  }, []);

  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;

    // Effecten alleen op desktop + zonder reduced-motion
    activeRef.current =
      !disableAnimations &&
      window.innerWidth > MOBILE_BREAKPOINT &&
      !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    el.style.setProperty("--bento-glow", `rgba(${glowColor}, 0.15)`);
    el.style.setProperty("--bento-glow-border", `rgba(${glowColor}, 0.8)`);
    el.style.setProperty("--bento-glow-solid", `rgba(${glowColor}, 1)`);
    el.style.setProperty("--bento-radius", `${spotlightRadius}px`);

    const onMouseEnter = () => {
      hoveredRef.current = true;
      if (!activeRef.current || !enableStars) return;
      const { width, height } = el.getBoundingClientRect();
      for (let i = 0; i < particleCount; i++) {
        const id = window.setTimeout(() => {
          if (!hoveredRef.current || !cardRef.current) return;
          const p = document.createElement("div");
          p.className = "bento-particle";
          p.style.setProperty("--dx", `${(Math.random() - 0.5) * 110}px`);
          p.style.setProperty("--dy", `${(Math.random() - 0.5) * 110}px`);
          p.style.left = `${Math.random() * width}px`;
          p.style.top = `${Math.random() * height}px`;
          el.appendChild(p);
          particlesRef.current.push(p);
          window.setTimeout(() => p.remove(), 2800);
        }, i * 90);
        timeoutsRef.current.push(id);
      }
    };

    const onMouseLeave = () => {
      hoveredRef.current = false;
      clearParticles();
      el.style.transform = "";
    };

    const onMouseMove = (e: MouseEvent) => {
      const rect = el.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      if (enableSpotlight || enableBorderGlow) {
        el.style.setProperty("--mouse-x", `${x}px`);
        el.style.setProperty("--mouse-y", `${y}px`);
      }
      if (!activeRef.current) return;
      const cx = rect.width / 2;
      const cy = rect.height / 2;
      const rx = enableTilt ? ((y - cy) / cy) * -7 : 0;
      const ry = enableTilt ? ((x - cx) / cx) * 7 : 0;
      const tx = enableMagnetism ? (x - cx) * 0.04 : 0;
      const ty = enableMagnetism ? (y - cy) * 0.04 : 0;
      el.style.transform =
        `perspective(1000px) rotateX(${rx.toFixed(2)}deg) ` +
        `rotateY(${ry.toFixed(2)}deg) translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px)`;
    };

    const onClick = (e: MouseEvent) => {
      if (!clickEffect || !activeRef.current) return;
      const rect = el.getBoundingClientRect();
      const r = document.createElement("div");
      r.className = "bento-ripple";
      r.style.left = `${e.clientX - rect.left}px`;
      r.style.top = `${e.clientY - rect.top}px`;
      el.appendChild(r);
      window.setTimeout(() => r.remove(), 750);
    };

    el.addEventListener("mouseenter", onMouseEnter);
    el.addEventListener("mouseleave", onMouseLeave);
    el.addEventListener("mousemove", onMouseMove);
    el.addEventListener("click", onClick);
    return () => {
      el.removeEventListener("mouseenter", onMouseEnter);
      el.removeEventListener("mouseleave", onMouseLeave);
      el.removeEventListener("mousemove", onMouseMove);
      el.removeEventListener("click", onClick);
      clearParticles();
    };
  }, [
    disableAnimations,
    enableStars,
    enableSpotlight,
    enableBorderGlow,
    enableTilt,
    enableMagnetism,
    clickEffect,
    particleCount,
    glowColor,
    spotlightRadius,
    clearParticles,
  ]);

  return (
    <div
      ref={cardRef}
      className={`bento-card ${className}`}
      style={{ position: "relative", overflow: "hidden", isolation: "isolate" }}
    >
      {enableSpotlight && <div className="spotlight-overlay" />}
      {enableBorderGlow && <div className="border-glow" />}
      {children}
    </div>
  );
}

export default BentoCard;
