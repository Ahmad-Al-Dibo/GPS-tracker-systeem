"use client";

// Parallax Stars Background — ruimte-achtergrond met parallax box-shadow-sterren
// en radiaal verloop (geadopteerd uit de referentie-implementatie).
// Geen externe afhankelijkheden; `title` is optioneel (leeg = alleen sterren).
// Structuur: aparte absolute achtergrondlaag (eigen overflow) zodat kinderen
// nooit geclipt worden; `fill` = hoogte volgt de ouder (voor app-pagina's).
import React, { useMemo } from "react";

export interface ParallaxStarsBackgroundProps {
  /** Meerdige regels via \n; leeg = geen titel (alleen sterrenhemel) */
  title?: string;
  children?: React.ReactNode;
  className?: string;
  /** Animatiesnelheid (hoger = sneller) */
  speed?: number;
  /** Helderheid van de sterrenlagen (0–1); lager = subtieler */
  starOpacity?: number;
  /** Volle hoogte i.p.v. min-h-screen (dashboard in app-shell) */
  fill?: boolean;
  /** Vaste achtergrondlaag over de hele viewport (app-layout) */
  fixed?: boolean;
}

/** Willekeurige box-shadow-coördinaten voor "duizenden" sterren. */
const generateBoxShadows = (n: number): string => {
  let value = `${Math.floor(Math.random() * 2000)}px ${Math.floor(Math.random() * 2000)}px #FFF`;
  for (let i = 2; i <= n; i++) {
    value += `, ${Math.floor(Math.random() * 2000)}px ${Math.floor(Math.random() * 2000)}px #FFF`;
  }
  return value;
};

export function ParallaxStarsBackground({
  title = "",
  children,
  className = "",
  speed = 1,
  starOpacity = 1,
  fill = false,
  fixed = false,
}: ParallaxStarsBackgroundProps) {
  // Eénmalig genereren — geen herbouw bij re-renders
  const shadowsSmall = useMemo(() => generateBoxShadows(700), []);
  const shadowsMedium = useMemo(() => generateBoxShadows(200), []);
  const shadowsBig = useMemo(() => generateBoxShadows(100), []);
  const lines = title ? title.split("\n") : [];

  // Vaste modus = puur achtergrondlaagje (geen children, geen hoogte-gedoe)
  const rootClass = fixed
    ? `pointer-events-none fixed inset-0 overflow-hidden ${className}`
    : `relative w-full ${fill ? "h-full" : "min-h-screen"} ${className}`;

  return (
    <div className={rootClass}>
      <style>{`
        .bg-radial-space {
          background: radial-gradient(ellipse at bottom, #1B2735 0%, #090A0F 100%);
        }
        @keyframes animStar {
          from { transform: translateY(0px); }
          to { transform: translateY(-2000px); }
        }
        .text-gradient-clip {
          background: linear-gradient(to bottom, white 0%, #38495a 100%);
          -webkit-background-clip: text;
          -webkit-text-fill-color: transparent;
        }
      `}</style>

      {/* Achtergrondlaag: eigen overflow zodat sterren niets overschrijven */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="bg-radial-space absolute inset-0 z-0"
          style={fixed ? { opacity: starOpacity } : undefined}
        />

        {/* Sterrenlagen (dimbaar via starOpacity — subtiel bij content) */}
        <div className="absolute inset-0" style={{ opacity: starOpacity }}>
          {/* Sterrenlaag 1 (klein) */}
          <div
            className="absolute left-0 top-0 h-[1px] w-[1px] animate-[animStar_50s_linear_infinite] bg-transparent"
            style={{ boxShadow: shadowsSmall, animationDuration: `${50 / speed}s` }}
          >
            <div
              className="absolute top-[2000px] h-[1px] w-[1px] bg-transparent"
              style={{ boxShadow: shadowsSmall }}
            />
          </div>

          {/* Sterrenlaag 2 (middel) */}
          <div
            className="absolute left-0 top-0 h-[2px] w-[2px] animate-[animStar_100s_linear_infinite] bg-transparent"
            style={{ boxShadow: shadowsMedium, animationDuration: `${100 / speed}s` }}
          >
            <div
              className="absolute top-[2000px] h-[2px] w-[2px] bg-transparent"
              style={{ boxShadow: shadowsMedium }}
            />
          </div>

          {/* Sterrenlaag 3 (groot) */}
          <div
            className="absolute left-0 top-0 h-[3px] w-[3px] animate-[animStar_150s_linear_infinite] bg-transparent"
            style={{ boxShadow: shadowsBig, animationDuration: `${150 / speed}s` }}
          >
            <div
              className="absolute top-[2000px] h-[3px] w-[3px] bg-transparent"
              style={{ boxShadow: shadowsBig }}
            />
          </div>
        </div>
      </div>

      {/* Titel (alleen bij opgegeven tekst) */}
      {lines.length > 0 && (
        <div className="absolute left-0 right-0 top-1/2 z-20 -mt-[60px] px-4 text-center">
          <h1 className="text-[30px] font-light leading-tight tracking-[10px] text-white md:text-[50px]">
            {lines.map((line, i) => (
              <React.Fragment key={i}>
                <span className="text-gradient-clip">{line}</span>
                {i < lines.length - 1 && <br />}
              </React.Fragment>
            ))}
          </h1>
        </div>
      )}

      {/* Inhoud boven de sterrenhemel */}
      {children && <div className="relative z-20">{children}</div>}
    </div>
  );
}

export default ParallaxStarsBackground;
