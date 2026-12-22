// Gedeelde kaart-tileconfig (OSM/CARTO) — gebruikt door TrackingMap én
// PolygonEditor zodat tile-URL's en attributie op één plek staan.
export type TileStyle = "osm" | "voyager" | "carto";

export const TILE_STYLES: Record<
  TileStyle,
  { url: string; attribution: string; maxZoom: number; subdomains?: string }
> = {
  osm: {
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    maxZoom: 18,
  },
  // Standaard kaartkleuren (licht) via CARTO's CDN — betrouwbaarder dan de
  // OSM-tileserver (geen rate-limit bij intensief gebruik) en zonder key.
  voyager: {
    url: `https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png?key=${process.env.NEXT_PUBLIC_CARTO_KEY ?? ""}`,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://carto.com/">CARTO</a>',
    maxZoom: 19,
    subdomains: "abcd",
  },
  carto: {
    url: `https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}{r}.png?key=${process.env.NEXT_PUBLIC_CARTO_KEY ?? ""}`,
    attribution:
      '&copy; <a href="https://www.openstreetmap.org/copyright">OSM</a> &copy; <a href="https://carto.com/">CARTO</a>',
    maxZoom: 18,
    subdomains: "abcd",
  },
};
