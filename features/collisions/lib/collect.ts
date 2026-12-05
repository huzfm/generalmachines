import { featureCollection, polygon, union } from "@turf/turf";
import type { Feature, MultiPolygon, Polygon } from "geojson";
import type { TileLineFeature } from "@/features/roads/lib/collect";
import type { ContextBuildings } from "@/features/site-context/lib/context-buildings";
import type { LngLat } from "@/types/geo";
import { RAIL_CORRIDOR_M, WATERWAY_WIDTH_M, lineRestriction, polygonRestriction, ringsBbox, type MappedRestriction, type RestrictionKind } from "./collisions";

/** Existing OSM buildings as restrictions (id `osm:<id>`, so a demolition mark survives a reload). */
export function buildingRestrictions(fc: ContextBuildings): MappedRestriction[] {
  const out: MappedRestriction[] = [];
  for (const f of fc.features) {
    const p = f.properties;
    const label = p.name ?? (p.levels ? `Building, ${p.levels} storeys` : "Building");
    const r = polygonRestriction(`osm:${p.osmId}`, "building", label, f.geometry.coordinates, { part: p.part });
    if (r) out.push(r);
  }
  return out;
}

const WATER_CLASSES: Record<string, { label: string; advisory?: boolean }> = {
  river: { label: "River or canal (khlong)" },
  lake: { label: "Lake" },
  ocean: { label: "Sea" },
  pond: { label: "Pond", advisory: true },
  // swimming_pool: not a restriction
};
const WATERWAY_LABEL: Record<string, string> = { river: "River", canal: "Canal (khlong)", stream: "Stream", drain: "Drain", ditch: "Ditch" };
const RAIL_CLASSES = new Set(["rail", "transit"]);
const LANDUSE_RESTRICTED: Record<string, { kind: RestrictionKind; label: string }> = {
  military: { kind: "restricted", label: "Military land" },
  railway: { kind: "rail", label: "Railway land" },
};

function polysOf(f: TileLineFeature): LngLat[][][] {
  if (f.geometry.type === "Polygon") return [f.geometry.coordinates as LngLat[][]];
  if (f.geometry.type === "MultiPolygon") return f.geometry.coordinates as LngLat[][][];
  return [];
}
function linesOf(f: TileLineFeature): LngLat[][] {
  if (f.geometry.type === "LineString") return [f.geometry.coordinates as LngLat[]];
  if (f.geometry.type === "MultiLineString") return f.geometry.coordinates as LngLat[][];
  return [];
}
const bboxesOverlap = (a: number[], b: number[]) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

/** Union same-class pieces (vector tiles repeat a feature in each tile's buffer) into one restriction per polygon. */
function merge(key: string, kind: RestrictionKind, label: string, pieces: MappedRestriction[], advisory?: boolean): MappedRestriction[] {
  if (pieces.length <= 1) return pieces.map((p) => ({ ...p, id: `${key}:0`, advisory }));
  let u: Feature<Polygon | MultiPolygon> | null = null;
  try {
    u = union(featureCollection(pieces.map((p) => polygon(p.rings)))) as Feature<Polygon | MultiPolygon> | null;
  } catch {
    return pieces.map((p, i) => ({ ...p, id: `${key}:${i}`, advisory }));
  }
  if (!u) return [];
  const polys = u.geometry.type === "Polygon" ? [u.geometry.coordinates as LngLat[][]] : (u.geometry.coordinates as LngLat[][][]);
  return polys.map((rings, i) => ({ id: `${key}:${i}`, kind, label, rings, bbox: ringsBbox(rings), advisory }));
}

/**
 * Water, rail and restricted land near the plot, from the basemap's vector tiles (OpenMapTiles schema). `query`
 * returns a source layer's features (MapLibre `querySourceFeatures`); `bbox` is the plot's padded lng/lat box.
 */
export function collectTileRestrictions(query: (sourceLayer: string) => TileLineFeature[], bbox: [number, number, number, number]): MappedRestriction[] {
  const groups = new Map<string, { kind: RestrictionKind; label: string; advisory?: boolean; pieces: MappedRestriction[] }>();
  const add = (key: string, kind: RestrictionKind, label: string, r: MappedRestriction | null, advisory?: boolean) => {
    if (!r || !bboxesOverlap(r.bbox, bbox)) return;
    const g = groups.get(key) ?? { kind, label, advisory, pieces: [] };
    groups.set(key, g);
    g.pieces.push(r);
  };

  for (const f of query("water")) {
    const cls = String(f.properties.class ?? "");
    const w = WATER_CLASSES[cls];
    if (!w || f.properties.brunnel === "tunnel") continue;
    for (const rings of polysOf(f)) add(`water:${cls}`, "water", w.label, polygonRestriction("", "water", w.label, rings), w.advisory);
  }
  for (const f of query("waterway")) {
    const cls = String(f.properties.class ?? "");
    const width = WATERWAY_WIDTH_M[cls];
    if (!width || f.properties.brunnel === "tunnel") continue;
    const name = f.properties["name:en"] ?? f.properties.name;
    const label = `${name ? String(name) : WATERWAY_LABEL[cls]} (centreline, ${width} m width assumed)`;
    for (const line of linesOf(f)) add(`waterway:${cls}:${name ?? ""}`, "water", label, lineRestriction("", "water", label, line, width));
  }
  for (const f of query("transportation")) {
    const cls = String(f.properties.class ?? "");
    if (!RAIL_CLASSES.has(cls) || f.properties.brunnel === "tunnel") continue;
    const sub = f.properties.subclass ? String(f.properties.subclass) : cls;
    const label = `${sub === "subway" || sub === "light_rail" || sub === "monorail" || cls === "transit" ? "Rail transit line" : "Railway"} (centreline, ${RAIL_CORRIDOR_M} m corridor assumed)`;
    for (const line of linesOf(f)) add(`rail:${cls}`, "rail", label, lineRestriction("", "rail", label, line, RAIL_CORRIDOR_M));
  }
  for (const f of query("landuse")) {
    const cls = String(f.properties.class ?? "");
    const l = LANDUSE_RESTRICTED[cls];
    if (!l) continue;
    for (const rings of polysOf(f)) add(`landuse:${cls}`, l.kind, l.label, polygonRestriction("", l.kind, l.label, rings));
  }

  return [...groups.entries()].flatMap(([key, g]) => merge(key, g.kind, g.label, g.pieces, g.advisory));
}

/** Stable signature, so the pipeline re-runs only when the restriction set really changed. */
export const restrictionsSignature = (rs: MappedRestriction[]) =>
  rs.map((r) => `${r.id}:${r.rings[0].length}:${r.bbox.map((v) => v.toFixed(6)).join(",")}`).sort().join("|");
