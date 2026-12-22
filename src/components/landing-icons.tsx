// Professionele SVG-iconen voor de landingpagina (lucide-stijl, geen deps).
// Stroke-iconen delen currentColor; voertuig-silhouetten matchen het
// auto-icoon van de dashboard-kaart (gevulde body + ramen + wielen).

type IconProps = { className?: string };

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

export function MapPinIcon({ className = "h-5 w-5" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...stroke}>
      <path d="M20 10c0 4.993-5.539 10.193-7.399 11.799a1 1 0 0 1-1.202 0C9.539 20.193 4 14.993 4 10a8 8 0 0 1 16 0" />
      <circle cx="12" cy="10" r="3" />
    </svg>
  );
}

export function SlidersIcon({ className = "h-5 w-5" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...stroke}>
      <path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6" />
    </svg>
  );
}

export function BellIcon({ className = "h-5 w-5" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...stroke}>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}

export function MapIcon({ className = "h-5 w-5" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...stroke}>
      <path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z" />
      <path d="M15 5.764v15M9 3.236v15" />
    </svg>
  );
}

export function ChartIcon({ className = "h-5 w-5" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...stroke}>
      <path d="M3 3v16a2 2 0 0 0 2 2h16" />
      <path d="M18 17V9M13 17V5M8 17v-3" />
    </svg>
  );
}

export function CarStrokeIcon({ className = "h-5 w-5" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...stroke}>
      <path d="M19 17h2c.6 0 1-.4 1-1v-3c0-.9-.7-1.7-1.5-1.9C18.7 10.6 16 10 16 10s-1.3-1.4-2.2-2.3c-.5-.4-1.1-.7-1.8-.7H5c-.6 0-1.1.4-1.4.9l-1.4 2.9A3.7 3.7 0 0 0 2 12v4c0 .6.4 1 1 1h2" />
      <circle cx="7" cy="17" r="2" />
      <circle cx="17" cy="17" r="2" />
    </svg>
  );
}

export function AntennaIcon({ className = "h-5 w-5" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...stroke}>
      <path d="M4.9 16.1C1 12.2 1 5.8 4.9 1.9M7.8 4.7a6.15 6.15 0 0 0-.8 7.5" />
      <circle cx="12" cy="9" r="2" />
      <path d="M16.2 4.8c2 2 2.26 5.11.8 7.47M19.1 1.9a9.96 9.96 0 0 1 0 14.1M9.5 18h5M8 22h8" />
    </svg>
  );
}

export function CheckIcon({ className = "h-5 w-5" }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true" {...stroke}>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

type VehicleProps = { className?: string; color?: string };

/** Busje — dezelfde bouwstijl als het auto-icoon op de dashboard-kaart. */
export function VanSilhouette({ className = "h-10 w-16", color = "#4ade80" }: VehicleProps) {
  return (
    <svg viewBox="0 0 48 28" className={className} aria-hidden="true">
      <rect x="3" y="5" width="29" height="15" rx="3" fill={color} />
      <path d="M32 9h7l6 6v5H32z" fill={color} />
      <rect x="6" y="8" width="10" height="7" rx="1.5" fill="#fff" fillOpacity="0.55" />
      <rect x="34.5" y="11" width="5" height="4.5" rx="1" fill="#fff" fillOpacity="0.55" />
      <circle cx="13" cy="21" r="4" fill="#0f172a" />
      <circle cx="13" cy="21" r="1.8" fill="#e2e8f0" />
      <circle cx="37" cy="21" r="4" fill="#0f172a" />
      <circle cx="37" cy="21" r="1.8" fill="#e2e8f0" />
    </svg>
  );
}

/** Vrachtwagen — cabine + laadbox. */
export function TruckSilhouette({ className = "h-10 w-16", color = "#38bdf8" }: VehicleProps) {
  return (
    <svg viewBox="0 0 48 28" className={className} aria-hidden="true">
      <rect x="2" y="6" width="27" height="14" rx="2" fill={color} />
      <path d="M29 10h7l6 5v5H29z" fill={color} />
      <rect x="5" y="9" width="9" height="7" rx="1" fill="#fff" fillOpacity="0.5" />
      <rect x="31.5" y="12" width="5" height="4" rx="1" fill="#fff" fillOpacity="0.5" />
      <circle cx="11" cy="21" r="3.8" fill="#0f172a" />
      <circle cx="11" cy="21" r="1.6" fill="#e2e8f0" />
      <circle cx="36" cy="21" r="3.8" fill="#0f172a" />
      <circle cx="36" cy="21" r="1.6" fill="#e2e8f0" />
    </svg>
  );
}

/** Sedan — zijkant, zelfde taal als de dashboard-marker. */
export function CarSilhouette({ className = "h-8 w-14", color = "#64748b" }: VehicleProps) {
  return (
    <svg viewBox="0 0 48 24" className={className} aria-hidden="true">
      <path d="M5 17v-4c0-1.6 1-3 2.6-3.5L14 7h10l4.5 3.5c1.6.5 2.5 1.8 2.5 3.4V17z" fill={color} />
      <rect x="14.5" y="8.5" width="7.5" height="5" rx="1" fill="#fff" fillOpacity="0.55" />
      <rect x="23" y="8.5" width="7" height="5" rx="1" fill="#fff" fillOpacity="0.55" />
      <circle cx="13" cy="18" r="3.8" fill="#0f172a" />
      <circle cx="13" cy="18" r="1.6" fill="#e2e8f0" />
      <circle cx="31" cy="18" r="3.8" fill="#0f172a" />
      <circle cx="31" cy="18" r="1.6" fill="#e2e8f0" />
    </svg>
  );
}
