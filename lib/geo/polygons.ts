import { EndType, FillRule, JoinType, differenceD, inflatePathsD, intersectD, unionD, type PathsD } from "clipper2-ts";
import { groupPolygons, polygonArea } from "@/features/envelope/lib/setbacks";
import { segmentsIntersect } from "@/features/plot/lib/validate";
import { area } from "@/lib/geo/ring";
import type { Polygon2, Ring2, Vec2 } from "@/types/geo";

/** Clipper precision in decimal places: millimetres. */
const PRECISION = 3;

export const toPaths = (polys: Polygon2[]): PathsD =>
  polys.flatMap((p) => [p.outer, ...p.holes]).map((r) => r.map(({ x, y }) => ({ x, y, z: 0 })));

export const fromPaths = (paths: PathsD): Polygon2[] =>
  groupPolygons(paths.map((p) => p.map(({ x, y }) => ({ x, y }))).filter((r) => area(r) > 1e-3));

export const totalArea = (polys: Polygon2[]) => polys.reduce((s, p) => s + polygonArea(p), 0);

/** Shrink polygons inward by `d` metres (mitred corners). Pieces may vanish or split. */
export function insetPolygons(polys: Polygon2[], d: number): Polygon2[] {
  if (d <= 0 || !polys.length) return polys;
  return fromPaths(inflatePathsD(toPaths(polys), -d, JoinType.Miter, EndType.Polygon, 2, PRECISION));
}

/**
 * Morphological opening: removes every part narrower than 2r (slivers,
 * thin necks) and keeps the rest. The result is clipped back to the input,
 * so it never grows beyond it.
 */
export function openPolygons(polys: Polygon2[], r: number): Polygon2[] {
  if (r <= 0 || !polys.length) return polys;
  const eroded = inflatePathsD(toPaths(polys), -r, JoinType.Miter, EndType.Polygon, 2, PRECISION);
  if (!eroded.length) return [];
  const dilated = inflatePathsD(eroded, r, JoinType.Round, EndType.Polygon, 2, PRECISION, 0.01);
  return fromPaths(intersectD(dilated, toPaths(polys), FillRule.NonZero, PRECISION));
}

export function unionPolygons(polys: Polygon2[]): Polygon2[] {
  if (polys.length <= 1) return polys;
  return fromPaths(unionD(toPaths(polys), FillRule.NonZero, PRECISION));
}

/** Area of `a` lying outside `b` (0 when a ⊆ b). */
/** The parts of `a` inside `b`. */
export function intersectPolygons(a: Polygon2[], b: Polygon2[]): Polygon2[] {
  if (!a.length || !b.length) return [];
  return fromPaths(intersectD(toPaths(a), toPaths(b), FillRule.NonZero, PRECISION));
}

/** The parts of `a` not covered by `b` (e.g. open ground = plot − building footprint). */
export function differencePolygons(a: Polygon2[], b: Polygon2[]): Polygon2[] {
  if (!a.length || !b.length) return a;
  return fromPaths(differenceD(toPaths(a), toPaths(b), FillRule.NonZero, PRECISION));
}

export function areaOutside(a: Polygon2[], b: Polygon2[]): number {
  if (!a.length) return 0;
  if (!b.length) return totalArea(a);
  return totalArea(fromPaths(differenceD(toPaths(a), toPaths(b), FillRule.NonZero, PRECISION)));
}

function pointSegmentDistance(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

const ringsOf = (polys: Polygon2[]): Ring2[] => polys.flatMap((p) => [p.outer, ...p.holes]);

/**
 * Exact minimum distance between polygons and a segment: the closest pair is
 * always a vertex of one against an edge of the other, unless they cross (0).
 */
export function distanceToSegment(polys: Polygon2[], a: Vec2, b: Vec2): number {
  let best = Infinity;
  for (const r of ringsOf(polys)) {
    for (let i = 0; i < r.length; i++) {
      const p = r[i];
      const q = r[(i + 1) % r.length];
      if (segmentsIntersect(p, q, a, b)) return 0;
      best = Math.min(best, pointSegmentDistance(p, a, b), pointSegmentDistance(a, p, q), pointSegmentDistance(b, p, q));
    }
  }
  return best;
}

export function perimeter(polys: Polygon2[]): number {
  let s = 0;
  for (const r of ringsOf(polys)) for (let i = 0; i < r.length; i++) s += Math.hypot(r[(i + 1) % r.length].x - r[i].x, r[(i + 1) % r.length].y - r[i].y);
  return s;
}
