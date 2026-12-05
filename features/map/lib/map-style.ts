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
/** Opens over the example site (Ekkamai), so loading it is a short move. */
export const BANGKOK_DEFAULT_VIEW = { center: [100.5876, 13.7354] as [number, number], zoom: 15.5 };

export const FALLBACK_BUILDINGS_LAYER_ID = "fallback-buildings-3d";

/**
 * Surrounding buildings: low buildings in warm plaster tones, towers cooling
 * towards blue-grey glass, as Bangkok's streets read. Buildings with a known
 * height (recorded, or estimated from floors) keep a slightly different ramp
 * from each other, and buildings with no height data are pale and flat, so the
 * legend can still say where each height came from.
 */
export const HEIGHT_SOURCE_RAMPS = {
  recorded: { low: "#e3dcd1", high: "#93a5b6" },
  levels: { low: "#ece6dc", high: "#adbac6" },
  default: { low: "#efebe5", high: "#efebe5" },
} as const;
/** Height (m) at which the ramp reaches its "high" colour. */
const RAMP_TOP_M = 120;

/** CSS swatch for a ramp, for the legend. */
export const rampSwatch = (r: { low: string; high: string }) => `linear-gradient(135deg, ${r.low}, ${r.high})`;

const ramp = (r: { low: string; high: string }, height: ExpressionSpecification): ExpressionSpecification => [
  "interpolate",
  ["linear"],
  height,
  0,
  r.low,
  RAMP_TOP_M,
  r.high,
];

const heightRamp: ExpressionSpecification = [
  "match",
  ["get", "heightSource"],
  "recorded",
  ramp(HEIGHT_SOURCE_RAMPS.recorded, ["get", "heightM"]),
  "levels",
  ramp(HEIGHT_SOURCE_RAMPS.levels, ["get", "heightM"]),
  HEIGHT_SOURCE_RAMPS.default.low,
];

/** Facade colour: the OSM `building:colour` where mapped, otherwise the height-source ramp. */
export const contextBuildingColour: ExpressionSpecification = ["coalesce", ["get", "colour"], heightRamp];

/** Layer ids of the OSM surroundings: buildings with a known height, and those drawn at the nominal height. */
export const CONTEXT_LAYER_ID = "context-3d";
export const CONTEXT_UNKNOWN_LAYER_ID = "context-3d-unknown";
/** Buildings with no height in OSM are drawn see-through, so they never read as measured volumes. */
export const UNKNOWN_HEIGHT_OPACITY = 0.55;

/** Mapped trees (OSM `natural=tree`): flat crowns on the ground at their recorded or assumed diameter. */
export const TREE_COLOUR = "#5f8f45";
export const treeRadius: ExpressionSpecification = [
  "interpolate",
  ["exponential", 2],
  ["zoom"],
  12,
  ["max", 0.6, ["*", ["get", "crownM"], 0.0135]],
  20,
  ["*", ["get", "crownM"], 3.45],
];

/** Shared look for every extruded building on the map. */
export const BUILDING_EXTRUSION_PAINT = {
  "fill-extrusion-opacity": 1,
  "fill-extrusion-vertical-gradient": true,
} as const;

export const EXCLUSION_COLOURS: Record<string, string> = {
  "bc.highrise-setback": "#3b82f6",
  "bc.road-setback": "#ef4444",
  "bc.openings": "#f59e0b",
  "bc.around": "#a855f7",
  "road.mapped-surface": "#52525b",
  "road.mapped-setback": "#f43f5e",
  "collision.building": "#dc2626",
  "collision.water": "#b91c1c",
  "collision.rail": "#991b1b",
  "collision.restricted": "#7f1d1d",
};

/** Collision overlay: mapped restrictions on the plot. Red = kept clear; slate = marked for demolition; amber = advisory. */
export const COLLISION_COLOURS = { "keep-out": "#dc2626", demolish: "#64748b", advisory: "#d97706" } as const;

/** Road right-of-way lines drawn by the road-overlap check. */
export const ROAD_ROW_COLOURS = { entered: "#2563eb", estimated: "#71717a", verified: "#3f3f46", possible: "#ea580c" } as const;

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
        "fill-extrusion-color": ramp(HEIGHT_SOURCE_RAMPS.levels, ["coalesce", ["get", "render_height"], 6]),
        "fill-extrusion-height": ["coalesce", ["get", "render_height"], 6],
        "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
        ...BUILDING_EXTRUSION_PAINT,
      },
    },
    before,
  );
}

/**
 * Optional aerial imagery: Esri World Imagery (Maxar, Earthstar Geographics and others). Used under Esri's terms
 * for this non-commercial feasibility aid, with the attribution shown on the map; a production deployment would
 * use an ArcGIS Location Platform key. The imagery is in Web Mercator like the map, but it is orthorectified to
 * the ground, so tall buildings lean and OSM outlines can sit a few metres off their roofs.
 */
export const SATELLITE_SOURCE_ID = "satellite";
export const SATELLITE_LAYER_ID = "satellite-imagery";
export const SATELLITE_ATTRIBUTION =
  'Imagery <a href="https://www.esri.com/" target="_blank" rel="noreferrer">© Esri</a>, Maxar, Earthstar Geographics, and the GIS User Community';

export function addSatelliteLayer(map: MapLibreMap) {
  if (map.getSource(SATELLITE_SOURCE_ID)) return;
  map.addSource(SATELLITE_SOURCE_ID, {
    type: "raster",
    tiles: ["https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"],
    tileSize: 256,
    maxzoom: 19,
    attribution: SATELLITE_ATTRIBUTION,
  });
  // Directly above the background, below every vector layer.
  const above = map.getStyle().layers.find((l) => l.type !== "background")?.id;
  map.addLayer(
    { id: SATELLITE_LAYER_ID, type: "raster", source: SATELLITE_SOURCE_ID, layout: { visibility: "none" }, paint: { "raster-fade-duration": 150, "raster-saturation": -0.1, "raster-contrast": 0.05 } },
    above,
  );
}

/**
 * Switch between the drawn basemap and aerial imagery. With imagery on, the basemap's own fills and lines are
 * hidden (the photo shows the real ground, roads and trees); its labels stay, and so do all of this app's
 * layers. `basemapLayerIds` are the style's layers before the app added its own.
 */
export function setSatellite(map: MapLibreMap, on: boolean, basemapLayerIds: string[]) {
  if (!map.getLayer(SATELLITE_LAYER_ID)) return;
  map.setLayoutProperty(SATELLITE_LAYER_ID, "visibility", on ? "visible" : "none");
  for (const id of basemapLayerIds) {
    const layer = map.getLayer(id);
    if (!layer || layer.type === "symbol" || layer.type === "background") continue;
    map.setLayoutProperty(id, "visibility", on ? "none" : "visible");
  }
}

/** Road width in pixels for a carriageway of `m` metres, at Bangkok's latitude (exponential with zoom, so it stays to scale). */
const metres = (m: number, minPx = 0.5): ExpressionSpecification => [
  "interpolate",
  ["exponential", 2],
  ["zoom"],
  12,
  Math.max(minPx, m * 0.027),
  20,
  m * 6.9,
];

type Paint = [layer: string, property: Parameters<MapLibreMap["setPaintProperty"]>[1], value: Parameters<MapLibreMap["setPaintProperty"]>[2]];

/**
 * Re-colours the pale Positron basemap into a quiet but recognisable city:
 * green parks, blue water, asphalt roads drawn to their real width with light
 * kerbs, warm ground, and a sky with haze at the horizon when the view tilts.
 * Only paint properties change; the basemap's data, labels and attribution are
 * untouched, and missing layers are skipped.
 */
export function applyRealisticBasemap(map: MapLibreMap) {
  const paints: Paint[] = [
    ["background", "background-color", "#ebe7df"],
    ["landuse_residential", "fill-color", "#e6e1d8"],
    ["park", "fill-color", "#c9dfb5"],
    ["landcover_wood", "fill-color", "#b4d39c"],
    ["water", "fill-color", "#9cc3dd"],
    ["waterway", "line-color", "#8cb8d6"],
    ["building", "fill-color", "#ddd6cb"],
    ["building", "fill-outline-color", "#cfc6b8"],
    ["highway_path", "line-color", "#f6f2ea"],
    ["highway_path", "line-width", metres(2, 0.5)],
    ["highway_minor", "line-color", "#b3b3af"],
    ["highway_minor", "line-width", metres(7)],
    ["highway_major_casing", "line-color", "#f4f1ea"],
    ["highway_major_casing", "line-width", metres(22, 1)],
    ["highway_major_inner", "line-color", "#a3a3a0"],
    ["highway_major_inner", "line-width", metres(18, 0.8)],
    ["highway_motorway_casing", "line-color", "#f4f1ea"],
    ["highway_motorway_casing", "line-width", metres(30, 1.2)],
    ["highway_motorway_inner", "line-color", "#959592"],
    ["highway_motorway_inner", "line-width", metres(26, 1)],
    ["highway_motorway_bridge_casing", "line-color", "#f4f1ea"],
    ["highway_motorway_bridge_casing", "line-width", metres(30, 1.2)],
    ["highway_motorway_bridge_inner", "line-color", "#8d8d8a"],
    ["highway_motorway_bridge_inner", "line-width", metres(26, 1)],
    ["railway_transit", "line-color", "#7c818a"],
    ["railway_transit", "line-width", metres(9, 1)],
    ["railway", "line-color", "#8b9098"],
    ["highway-name-minor", "text-color", "#f8fafc"],
    ["highway-name-minor", "text-halo-color", "#6b7280"],
    ["highway-name-major", "text-color", "#f8fafc"],
    ["highway-name-major", "text-halo-color", "#57534e"],
  ];
  for (const [layer, property, value] of paints) {
    if (map.getLayer(layer)) map.setPaintProperty(layer, property, value);
  }
  // Sunlight from the south-west, high in the sky: walls facing it are bright, the others shaded.
  // Radial 1.5, azimuth 210° (from the south-south-west), 35° from vertical: a late-morning tropical sun.
  map.setLight({ anchor: "map", position: [1.5, 210, 35], color: "#fff6e5", intensity: 0.36 });
  map.setSky({
    "sky-color": "#a9cbe8",
    "horizon-color": "#e9eef2",
    "fog-color": "#e9eef2",
    "sky-horizon-blend": 0.6,
    "horizon-fog-blend": 0.7,
    "fog-ground-blend": 0.85,
    "atmosphere-blend": 0,
  });
}
