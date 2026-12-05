import { EndType, JoinType, inflatePathsD } from "clipper2-ts";
import { fromPaths, intersectPolygons, totalArea, unionPolygons } from "@/lib/geo/polygons";
import type { LocalProjection } from "@/lib/geo/local-projection";
import type { LngLat, Polygon2, Ring2, Vec2 } from "@/types/geo";

/**
 * Public roads around the plot, and where they overlap it.
 *
 * Road POSITIONS are OpenStreetMap centrelines (from the basemap's OpenMapTiles `transportation` layer, the same
 * data the map draws). Road WIDTHS are not in that data: the right-of-way of the road the plot faces is the one the
 * user entered; every other road's is estimated from its class (ROAD_CLASS_WIDTH_M). No cadastral right-of-way
 * boundaries are available, so a road boundary is always centreline ± half the width.
 *
 * Two kinds of overlap, treated differently:
 * - VERIFIED: a mapped road centreline runs through the plot. The road certainly occupies the plot there, so its
 *   corridor (and the ข้อ 50 road setback from it) is removed from the buildable space. Only its width is uncertain.
 * - ESTIMATED: the centreline is outside the plot, but its estimated right-of-way reaches into it. This is reported
 *   as a warning and drawn as an estimated boundary; it is not removed, because the overlap depends on a width
 *   estimate and on a centreline whose position in OSM is only good to a few metres.
 */

/** Road classes of the OpenMapTiles schema treated as public roads. Service roads, tracks and paths are not. */
export const ROAD_CLASS_WIDTH_M: Record<string, number> = {
  motorway: 30,
  trunk: 30,
  primary: 24,
  secondary: 18,
  tertiary: 12,
  minor: 8,
  busway: 12,
};
export const ROAD_CLASS_LABEL: Record<string, string> = {
  motorway: "Motorway",
  trunk: "Trunk road",
  primary: "Primary road",
  secondary: "Secondary road",
  tertiary: "Tertiary road",
  minor: "Local road (soi)",
  busway: "Busway",
};

/** Overlaps shallower than this (m into the plot) are within the accuracy of OSM centrelines: not reported. */
export const ESTIMATED_MIN_DEPTH_M = 1;
/** …or smaller than this (m²). */
export const MIN_OVERLAP_M2 = 1;
/** A centreline must run at least this far inside the plot to count as verified. */
export const VERIFIED_MIN_LENGTH_M = 2;
/** The road the plot faces: roughly parallel to the road edge (degrees) and within this distance of it (m). */
const FACING_MAX_ANGLE_DEG = 25;
const FACING_MAX_GAP_M = 12;

/** A road as collected from the map: centreline in lng/lat, OSM class, name if the data has one. */
export interface MappedRoad {
  id: string;
  cls: string;
  name: string | null;
  line: LngLat[];
  /** Bridge or tunnel (OpenMapTiles `brunnel`); tunnels are ignored, bridges counted. */
  brunnel: string | null;
}

export type WidthSource = "entered" | "estimated";

export interface LocalRoad {
  id: string;
  label: string;
  line: Vec2[];
  widthM: number;
  widthSource: WidthSource;
}

export interface RoadOverlap {
  road: LocalRoad;
  kind: "verified" | "estimated";
  /** True for the road the plot's road edge faces. */
  facing: boolean;
  /** Plot area inside the road's (estimated) right-of-way. */
  areaM2: number;
  /** How far the road boundary reaches into the plot (m): half the width minus the centreline's distance to the plot. */
  depthM: number;
  /** Corridor ∩ plot. */
  polygons: Polygon2[];
}

export interface RoadAnalysis {
  /** Roads near the plot, with their corridors (for drawing). */
  roads: { road: LocalRoad; corridor: Polygon2[]; facing: boolean }[];
  overlaps: RoadOverlap[];
  /** Roads whose centreline runs through the plot: removed from the buildable space. */
  verified: LocalRoad[];
}

const PRECISION = 3;

/** Corridor of a centreline: everything within `half` metres of it (flat ends). */
export function corridor(line: Vec2[], half: number): Polygon2[] {
  if (line.length < 2 || !(half > 0)) return [];
  return fromPaths(inflatePathsD([line.map(({ x, y }) => ({ x, y, z: 0 }))], half, JoinType.Round, EndType.Butt, 2, PRECISION, 0.05));
}

const plotPolys = (plot: Ring2): Polygon2[] => [{ outer: plot, holes: [] }];

function segDist(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}
const distToRing = (p: Vec2, r: Ring2) => Math.min(...r.map((a, i) => segDist(p, a, r[(i + 1) % r.length])));
const distToLine = (p: Vec2, l: Vec2[]) => Math.min(...l.slice(1).map((b, i) => segDist(p, l[i], b)));

/** Length of a polyline inside the plot (sampled every metre: plots and roads are small). */
function lengthInside(line: Vec2[], plot: Ring2): number {
  const inside = (p: Vec2) => {
    let c = false;
    for (let i = 0, j = plot.length - 1; i < plot.length; j = i++) {
      const [a, b] = [plot[i], plot[j]];
      if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
    }
    return c;
  };
  let len = 0;
  for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1], line[i]];
    const segLen = Math.hypot(b.x - a.x, b.y - a.y);
    const n = Math.max(1, Math.ceil(segLen));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      if (inside({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t })) len += segLen / n;
    }
  }
  return len;
}

/** Index of the road (in `roads`) that runs along the plot's road edge, or -1. */
function facingRoad(roads: { line: Vec2[] }[], plot: Ring2, roadEdgeIndex: number): number {
  const a = plot[roadEdgeIndex % plot.length];
  const b = plot[(roadEdgeIndex + 1) % plot.length];
  const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  const edgeAngle = Math.atan2(b.y - a.y, b.x - a.x);
  let best = -1;
  let bestD = Infinity;
  roads.forEach((r, i) => {
    for (let k = 1; k < r.line.length; k++) {
      const [p, q] = [r.line[k - 1], r.line[k]];
      const d = segDist(mid, p, q);
      let ang = Math.abs(Math.atan2(q.y - p.y, q.x - p.x) - edgeAngle) % Math.PI;
      ang = Math.min(ang, Math.PI - ang);
      if (ang <= (FACING_MAX_ANGLE_DEG * Math.PI) / 180 && d < bestD) [best, bestD] = [i, d];
    }
  });
  return best;
}

/**
 * Overlaps between the plot and the public roads around it. `enteredWidthM` is the right-of-way the user entered for
 * the road edge; it is used for the road the plot faces, when one is found.
 */
export function analyseRoads(
  plot: Ring2,
  projection: LocalProjection,
  mapped: MappedRoad[],
  roadEdgeIndex: number,
  enteredWidthM: number,
): RoadAnalysis {
  const candidates = mapped
    .filter((r) => ROAD_CLASS_WIDTH_M[r.cls] !== undefined && r.brunnel !== "tunnel" && r.line.length >= 2)
    .map((r) => ({ src: r, line: r.line.map((p) => projection.toLocal(p)) }))
    // Only roads whose widest plausible corridor could reach the plot.
    .filter(({ src, line }) => Math.min(...plot.map((p) => distToLine(p, line))) <= Math.max(ROAD_CLASS_WIDTH_M[src.cls], enteredWidthM) / 2 + 30);

  // The road along the road edge: the nearest roughly parallel centreline, if it is within half its width + a margin.
  const fi = facingRoad(candidates, plot, roadEdgeIndex);
  const facingOk =
    fi >= 0 &&
    (() => {
      const a = plot[roadEdgeIndex % plot.length];
      const b = plot[(roadEdgeIndex + 1) % plot.length];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      return distToLine(mid, candidates[fi].line) <= Math.max(enteredWidthM, ROAD_CLASS_WIDTH_M[candidates[fi].src.cls]) / 2 + FACING_MAX_GAP_M;
    })();

  const roads: RoadAnalysis["roads"] = [];
  const overlaps: RoadOverlap[] = [];
  const verified: LocalRoad[] = [];
  candidates.forEach(({ src, line }, i) => {
    const facing = facingOk && i === fi && Number.isFinite(enteredWidthM) && enteredWidthM > 0;
    const road: LocalRoad = {
      id: src.id,
      label: src.name ?? ROAD_CLASS_LABEL[src.cls] ?? src.cls,
      line,
      widthM: facing ? enteredWidthM : ROAD_CLASS_WIDTH_M[src.cls],
      widthSource: facing ? "entered" : "estimated",
    };
    const cor = corridor(line, road.widthM / 2);
    roads.push({ road, corridor: cor, facing });
    const inPlot = intersectPolygons(cor, plotPolys(plot));
    const areaM2 = totalArea(inPlot);
    const isVerified = lengthInside(line, plot) >= VERIFIED_MIN_LENGTH_M;
    // How far the road boundary reaches past the plot point nearest the centreline (the whole half-width when the
    // centreline itself is inside).
    const nearest = isVerified ? 0 : Math.min(...plot.map((p) => distToLine(p, line)), ...line.map((p) => distToRing(p, plot)));
    const depthM = Math.max(0, road.widthM / 2 - nearest);
    if (isVerified) verified.push(road);
    if (areaM2 >= MIN_OVERLAP_M2 && (isVerified || depthM >= ESTIMATED_MIN_DEPTH_M))
      overlaps.push({ road, kind: isVerified ? "verified" : "estimated", facing, areaM2, depthM, polygons: inPlot });
  });
  overlaps.sort((a, b) => (a.kind === b.kind ? b.areaM2 - a.areaM2 : a.kind === "verified" ? -1 : 1));
  return { roads, overlaps, verified };
}

/**
 * Space kept free of building by verified roads through the plot: each road's corridor widened by the road setback
 * that applies to it (`setbackFromBoundaryM(widthM)`, ordinance ข้อ 50), clipped to the plot.
 */
export function roadKeepOut(plot: Ring2, roads: LocalRoad[], setbackFromBoundaryM: (widthM: number) => number): Polygon2[] {
  if (!roads.length) return [];
  const zones = roads.flatMap((r) => corridor(r.line, r.widthM / 2 + Math.max(0, setbackFromBoundaryM(r.widthM))));
  return intersectPolygons(unionPolygons(zones), plotPolys(plot));
}

/** Corridors alone (the road surface itself), clipped to the plot. */
export function roadSurface(plot: Ring2, roads: LocalRoad[]): Polygon2[] {
  return roadKeepOut(plot, roads, () => 0);
}
