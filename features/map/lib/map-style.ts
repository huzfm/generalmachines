import type { ExpressionSpecification, Map as MapLibreMap } from "maplibre-gl";

/** OpenFreeMap: free OSM vector tiles in the OpenMapTiles schema, no API key. */
export const BASEMAP_STYLE_URL = "https://tiles.openfreemap.org/styles/positron";

/**
 * The basemap credits OpenFreeMap, OpenMapTiles and OpenStreetMap through its
 * tile metadata. We add the sources the basemap does not know about.
 */
export const ATTRIBUTION = [
  "Zoning: Bangkok Comprehensive Plan 2013, BMA",
  'Buildings and stations: <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap contributors</a> (ODbL)',
];

/** Opening view: the ย.9 area around Ari / Sanam Pao. */
export const BANGKOK_DEFAULT_VIEW = { center: [100.5405, 13.7808] as [number, number], zoom: 15.5 };

export const FALLBACK_BUILDINGS_LAYER_ID = "fallback-buildings-3d";

export const HEIGHT_SOURCE_COLOURS = {
  recorded: "#475569",
  levels: "#94a3b8",
  default: "#e2e8f0",
} as const;

export const EXCLUSION_COLOURS: Record<string, string> = {
  "bc.highrise-setback": "#3b82f6",
  "bc.road-setback": "#ef4444",
  "bc.openings": "#f59e0b",
  "bc.around": "#a855f7",
};

/** Plan colours by land-use category (approximate legend colours of the 2013 plan). */
export const zoneColourExpression: ExpressionSpecification = [
  "case",
  ["get", "supported"],
  "#8B5A2B",
  ["in", ["get", "zone"], ["literal", ["ย.1", "ย.2", "ย.3", "ย.4"]]],
  "#E8C547",
  ["in", ["get", "zone"], ["literal", ["ย.5", "ย.6", "ย.7"]]],
  "#E8923A",
  ["in", ["get", "zone"], ["literal", ["ย.8", "ย.10"]]],
  "#A0663A",
  ["==", ["slice", ["get", "zone"], 0, 1], "พ"],
  "#D7263D",
  ["==", ["slice", ["get", "zone"], 0, 1], "อ"],
  "#8E5CB5",
  ["==", ["slice", ["get", "zone"], 0, 1], "ก"],
  "#4C9A4C",
  ["==", ["slice", ["get", "zone"], 0, 1], "ศ"],
  "#C8A97E",
  "#71717a",
];

const LATIN: Record<string, string> = { ย: "Y", พ: "P", อ: "I", ก: "K", ศ: "S", ส: "G", ล: "L" };

/** “ย.9” → “Y.9”: the basemap's glyph server has no Thai glyphs for map labels. */
export function zoneLatinLabel(zone: string): string {
  return zone.replace(/^([ก-ฮ])/, (c) => LATIN[c] ?? c);
}

/**
 * Fallback 3D context from the basemap's own building layer, shown only when
 * OSM building data cannot be fetched. Its `render_height` mixes recorded and
 * estimated heights indistinguishably, so the legend labels it as unverified.
 */
export function addFallbackBuildings(map: MapLibreMap, before?: string) {
  const source = Object.entries(map.getStyle().sources).find(([, s]) => s.type === "vector")?.[0];
  if (!source || map.getLayer(FALLBACK_BUILDINGS_LAYER_ID)) return;
  map.addLayer(
    {
      id: FALLBACK_BUILDINGS_LAYER_ID,
      type: "fill-extrusion",
      source,
      "source-layer": "building",
      minzoom: 14,
      layout: { visibility: "none" },
      paint: {
        "fill-extrusion-color": "#cbd5e1",
        "fill-extrusion-height": ["coalesce", ["get", "render_height"], 6],
        "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
        "fill-extrusion-opacity": 0.6,
      },
    },
    before,
  );
}
