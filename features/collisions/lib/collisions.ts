import { area as turfArea, bbox as turfBbox, booleanIntersects, booleanPointInPolygon, buffer, featureCollection, intersect, lineString, point, polygon, union } from "@turf/turf";
import type { Feature, MultiPolygon, Polygon } from "geojson";
import type { LngLat, LngLatRing } from "@/types/geo";

/**
 * Spatial collision detection between the plot and MAPPED restrictions, done with Turf.js in longitude/latitude
 * (areas are geodesic m²):
 *   - existing buildings (OpenStreetMap outlines, from the context-building snapshot or Overpass),
 *   - water (OpenMapTiles `water` polygons and `waterway` centrelines buffered by an assumed width),
 *   - railways (OpenMapTiles `transportation` rail/transit centrelines buffered by an assumed corridor),
 *   - other restricted land (OpenMapTiles `landuse` military and railway land).
 * Public roads are handled by the road-overlap check (features/roads).
 *
 * MAPPED is not LEGAL: every position here is crowd-sourced map data, good to a few metres, and every width of a
 * line feature is an assumption. None of it is a surveyed or legally verified boundary (only a cadastral survey
 * by the Department of Lands establishes that). The tool still treats a mapped restriction as a hard limit, because a
 * design that sits on a mapped canal or an existing building is almost certainly wrong, and says so.
 *
 * Treatments:
 *   - keep-out:  removed from the buildable space; a design touching it fails the compliance check.
 *   - demolish:  an existing building the user has explicitly marked for demolition / redevelopment: allowed.
 *   - advisory:  reported, not removed (a sliver along the boundary within map accuracy, or a pond that may be filled).
 */

export type RestrictionKind = "building" | "water" | "rail" | "restricted";

export const RESTRICTION_LABEL: Record<RestrictionKind, string> = {
  building: "Existing building",
  water: "Water body",
  rail: "Railway",
  restricted: "Restricted land",
};

/** Keep-out rule ids, one per kind (drawn, toggled and reported like other exclusion zones). */
export const COLLISION_RULE_ID: Record<RestrictionKind, string> = {
  building: "collision.building",
  water: "collision.water",
  rail: "collision.rail",
  restricted: "collision.restricted",
};

/** A mapped restriction, as a polygon in lng/lat (outer ring first, then holes). */
export interface MappedRestriction {
  /** Stable id: `osm:<id>` for OSM buildings, otherwise derived from the tile feature. */
  id: string;
  kind: RestrictionKind;
  label: string;
  rings: LngLat[][];
  /** A pond or similar: reported, never removed. */
  advisory?: boolean;
  /** A `building:part` volume (merged into its building when one is mapped). */
  part?: boolean;
  /** Bounding box, precomputed once for the prefilter. */
  bbox: [number, number, number, number];
}

/** Where the data came from and whether it covers the plot. */
export type SourceStatus = "ready" | "loading" | "unavailable";

export interface RestrictionSources {
  /** Existing buildings, from OSM. */
  buildings: { status: SourceStatus; items: MappedRestriction[]; origin: string };
  /** Water, rail and restricted land from the basemap tiles. */
  tiles: { status: SourceStatus; items: MappedRestriction[] };
}

export interface Demolition {
  /** Every existing building on the plot is marked for demolition / redevelopment. */
  all: boolean;
  /** Restriction ids of individually marked buildings. */
  ids: string[];
}

export const NO_DEMOLITION: Demolition = { all: false, ids: [] };

export type Treatment = "keep-out" | "demolish" | "advisory";

export interface CollisionItem {
  id: string;
  kind: RestrictionKind;
  label: string;
  treatment: Treatment;
  /** Why an item is advisory. */
  note?: string;
  /** Area of plot ∩ restriction (geodesic m²). */
  areaM2: number;
  /** Share of the restriction's own area inside the plot (1 = wholly on the plot). */
  shareInside: number;
  /** plot ∩ restriction, lng/lat polygons (rings closed). */
  overlap: LngLat[][][];
}

export interface CollisionAnalysis {
  items: CollisionItem[];
  /** Keep-out area per kind (union of the keep-out overlaps), lng/lat polygons. */
  zones: { kind: RestrictionKind; polygons: LngLat[][][]; areaM2: number }[];
  /** Status of each source for this plot. */
  status: { buildings: SourceStatus; tiles: SourceStatus };
  buildingsOrigin: string;
  plotAreaM2: number;
  keepOutM2: number;
}

/** Overlaps smaller than this are noise. */
export const MIN_OVERLAP_M2 = 1;
/** A building or area crossing the plot boundary by less than this is within map accuracy: advisory only. */
export const SLIVER_M2 = 6;
/** Assumed widths (m) of mapped line features, which carry no width in the data. */
export const WATERWAY_WIDTH_M: Record<string, number> = { river: 30, canal: 12, stream: 4, drain: 3, ditch: 2 };
export const RAIL_CORRIDOR_M = 10;

type Poly = Feature<Polygon | MultiPolygon>;

const closeRing = (r: LngLat[]): LngLat[] => {
  if (r.length < 3) return r;
  const [a, b] = [r[0], r[r.length - 1]];
  return a[0] === b[0] && a[1] === b[1] ? r : [...r, a];
};

export function ringsBbox(rings: LngLat[][]): [number, number, number, number] {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of rings[0] ?? []) {
    if (x < w) w = x;
    if (x > e) e = x;
    if (y < s) s = y;
    if (y > n) n = y;
  }
  return [w, s, e, n];
}

const bboxesOverlap = (a: number[], b: number[]) => a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];

const polygonsOf = (f: Poly | null): LngLat[][][] =>
  !f ? [] : f.geometry.type === "Polygon" ? [f.geometry.coordinates as LngLat[][]] : (f.geometry.coordinates as LngLat[][][]);

function toFeature(rings: LngLat[][]): Poly | null {
  const closed = rings.map(closeRing).filter((r) => r.length >= 4);
  if (!closed.length) return null;
  try {
    return polygon(closed);
  } catch {
    return null;
  }
}

/** A buffered line (waterway, railway) as a restriction polygon. */
export function lineRestriction(id: string, kind: RestrictionKind, label: string, line: LngLat[], widthM: number): MappedRestriction | null {
  if (line.length < 2 || !(widthM > 0)) return null;
  const f = buffer(lineString(line), widthM / 2, { units: "meters", steps: 4 }) as Poly | undefined;
  const rings = polygonsOf(f ?? null)[0];
  return rings ? { id, kind, label, rings, bbox: ringsBbox(rings) } : null;
}

export function polygonRestriction(id: string, kind: RestrictionKind, label: string, rings: LngLat[][], extra: Partial<MappedRestriction> = {}): MappedRestriction | null {
  const closed = rings.map(closeRing).filter((r) => r.length >= 4);
  return closed.length ? { id, kind, label, rings: closed, bbox: ringsBbox(closed), ...extra } : null;
}

const isDemolished = (d: Demolition, id: string) => d.all || d.ids.includes(id);

/**
 * Collisions between the plot and the mapped restrictions. Cheap enough to run on every plot change: a bounding-box
 * prefilter leaves only the few features near the plot for the exact Turf tests (booleanIntersects, then intersect).
 */
export function analyseCollisions(plot: LngLatRing, sources: RestrictionSources | null, demolition: Demolition = NO_DEMOLITION): CollisionAnalysis {
  const plotF = toFeature([plot as LngLat[]]);
  const empty: CollisionAnalysis = {
    items: [],
    zones: [],
    status: { buildings: sources?.buildings.status ?? "loading", tiles: sources?.tiles.status ?? "loading" },
    buildingsOrigin: sources?.buildings.origin ?? "",
    plotAreaM2: plotF ? turfArea(plotF) : 0,
    keepOutM2: 0,
  };
  if (!plotF || !sources) return empty;
  const pb = turfBbox(plotF);
  const candidates = [...sources.buildings.items, ...sources.tiles.items].filter((r) => bboxesOverlap(r.bbox, pb));

  // Building parts inside a mapped building outline belong to it: drop them, so a building is listed (and marked) once.
  const outlines = candidates.filter((r) => r.kind === "building" && !r.part).map((r) => ({ r, f: toFeature(r.rings) }));
  const kept = candidates.filter((r) => {
    if (!(r.kind === "building" && r.part)) return true;
    const c = point(r.rings[0][0]);
    return !outlines.some(({ r: o, f }) => f && bboxesOverlap(o.bbox, r.bbox) && booleanPointInPolygon(c, f));
  });

  const items: CollisionItem[] = [];
  for (const r of kept) {
    const f = toFeature(r.rings);
    if (!f || !booleanIntersects(plotF, f)) continue;
    let ov: Poly | null = null;
    try {
      ov = intersect(featureCollection([plotF, f])) as Poly | null;
    } catch {
      continue;
    }
    if (!ov) continue;
    const areaM2 = turfArea(ov);
    if (areaM2 < MIN_OVERLAP_M2) continue;
    const own = turfArea(f);
    const shareInside = own > 0 ? Math.min(1, areaM2 / own) : 0;
    let treatment: Treatment = "keep-out";
    let note: string | undefined;
    if (r.kind === "building" && isDemolished(demolition, r.id)) treatment = "demolish";
    else if (r.advisory) [treatment, note] = ["advisory", "A pond may be filled; check before building over it."];
    else if (areaM2 < SLIVER_M2 && shareInside < 0.5)
      [treatment, note] = ["advisory", "A sliver along the plot boundary, within the accuracy of mapped outlines: check the boundary on site."];
    items.push({ id: r.id, kind: r.kind, label: r.label, treatment, note, areaM2, shareInside, overlap: polygonsOf(ov) });
  }

  // Keep-out zones per kind: union, so duplicates (the same canal repeated in neighbouring tiles) count once.
  const zones: CollisionAnalysis["zones"] = [];
  for (const kind of Object.keys(RESTRICTION_LABEL) as RestrictionKind[]) {
    const parts = items.filter((i) => i.kind === kind && i.treatment === "keep-out").flatMap((i) => i.overlap.map((p) => polygon(p)));
    if (!parts.length) continue;
    let u: Poly | null = parts.length === 1 ? parts[0] : null;
    if (!u) {
      try {
        u = union(featureCollection(parts)) as Poly | null;
      } catch {
        u = parts[0];
      }
    }
    if (u) zones.push({ kind, polygons: polygonsOf(u), areaM2: turfArea(u) });
  }
  items.sort((a, b) => order(a) - order(b) || b.areaM2 - a.areaM2);
  return { ...empty, items, zones, keepOutM2: zones.reduce((s, z) => s + z.areaM2, 0) };
}

const order = (i: CollisionItem) => ({ "keep-out": 0, demolish: 1, advisory: 2 })[i.treatment];

/** Existing buildings standing on the plot (the ones the user may mark for demolition). */
export const buildingsOnPlot = (a: CollisionAnalysis | null) => (a?.items ?? []).filter((i) => i.kind === "building" && i.treatment !== "advisory");

/** Keep-out area so large that no building can be placed (share of the plot). */
export const BLOCKING_SHARE = 0.98;
