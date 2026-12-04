import { differencePolygons, insetPolygons, intersectPolygons, openPolygons, totalArea } from "@/lib/geo/polygons";
import type { Polygon2, Vec2 } from "@/types/geo";
import type { DesignFloor } from "../types";

/**
 * Architectural form for the low-rise concept (B): a modern courtyard block
 * rather than a stack of identical boxes.
 *
 * Every operation only REMOVES floor area from the legal plate of that storey
 * (rounding, a courtyard, a set-back top storey), so each shaped floor stays
 * inside its envelope section: setbacks, the sky plane and the openings
 * distances can only grow. Floor areas are recomputed from the shaped
 * polygons, and the independent checker measures them again.
 *
 * All dimensions below are design choices (D-05 in docs/designs.md), not rules.
 */

/** Corner radii tried, largest first. A radius is used only if it costs little floor area. */
export const CORNER_RADII_M = [8, 6, 4] as const;
/** Largest share of a plate that rounding its corners may remove. */
export const CORNER_MAX_LOSS = 0.06;
/** Minimum depth of the wings around a courtyard: a corridor plus one row of units. */
export const WING_DEPTH_M = 12;
/** Courtyards are cut only into floors at least this large: smaller plates keep their area. */
export const COURT_MIN_PLATE_M2 = 1800;
/** A courtyard narrower than this is a light well, not a garden: it is not cut. */
export const COURT_MIN_WIDTH_M = 10;
export const COURT_MIN_M2 = 150;
/** The courtyard takes at most this share of an upper floor (the wings deepen to keep it there): B is the big-floor concept. */
export const COURT_MAX_SHARE = 0.2;
/** The top storey (from the 3rd) steps back this far at the rear, leaving a roof terrace. */
export const TOP_TERRACE_M = 6;
/** …but never more than this share of the plate's depth. */
export const TOP_TERRACE_MAX_DEPTH_SHARE = 0.25;

/** The road frame: `a` on the road edge, `u` along it, `n` the unit normal into the plot. */
export interface FormFrame {
  a: Vec2;
  u: Vec2;
  n: Vec2;
}

function roundCorners(plate: Polygon2[], minWidthM: number): Polygon2[] {
  const before = totalArea(plate);
  for (const r of CORNER_RADII_M) {
    if (r <= minWidthM / 2) break; // plates are already rounded at this radius
    const rounded = openPolygons(plate, r);
    // An opening also deletes parts narrower than 2r: accept it only if almost nothing goes.
    if (rounded.length === plate.length && totalArea(rounded) >= before * (1 - CORNER_MAX_LOSS)) return rounded;
  }
  return plate;
}

/** Keep only the part of the plate within `maxD` of the road line. */
function cutRear(plate: Polygon2[], f: FormFrame, maxD: number): Polygon2[] {
  const far = 1e5;
  const p = (t: number, d: number): Vec2 => ({ x: f.a.x + f.u.x * t + f.n.x * d, y: f.a.y + f.u.y * t + f.n.y * d });
  return intersectPolygons(plate, [{ outer: [p(-far, -far), p(far, -far), p(far, maxD), p(-far, maxD)], holes: [] }]);
}

function depthRange(plate: Polygon2[], f: FormFrame) {
  let lo = Infinity;
  let hi = -Infinity;
  for (const poly of plate)
    for (const v of poly.outer) {
      const d = (v.x - f.a.x) * f.n.x + (v.y - f.a.y) * f.n.y;
      lo = Math.min(lo, d);
      hi = Math.max(hi, d);
    }
  return { lo, hi };
}

/** The courtyard all upper storeys share, or none if it would be too small or cost too much floor. */
function sharedCourtyard(upper: Polygon2[][]): Polygon2[] {
  if (!upper.length) return [];
  const smallest = Math.min(...upper.map((p) => totalArea(p)));
  if (smallest < COURT_MIN_PLATE_M2) return [];
  const common = upper.slice(1).reduce((acc, p) => intersectPolygons(acc, p), upper[0]);
  const courtAt = (wing: number) =>
    openPolygons(insetPolygons(common, wing), COURT_MIN_WIDTH_M / 2).filter((p) => totalArea([p]) >= COURT_MIN_M2);
  const fits = (c: Polygon2[]) => c.length > 0 && totalArea(c) <= COURT_MAX_SHARE * smallest;
  let court = courtAt(WING_DEPTH_M);
  if (!court.length) return [];
  if (fits(court)) return court;
  // Too big: deepen the wings (bisection; the court shrinks as they deepen) until it is within the share.
  let lo = WING_DEPTH_M;
  let hi = WING_DEPTH_M + Math.sqrt(smallest) / 2;
  for (let i = 0; i < 14; i++) {
    const mid = (lo + hi) / 2;
    const c = courtAt(mid);
    if (c.length === 0 || fits(c)) hi = mid;
    else lo = mid;
  }
  court = courtAt(Math.ceil(hi * 100) / 100);
  return fits(court) ? court : [];
}

/**
 * Shape a whole low-rise stack (ground floor first):
 * - every storey: corners rounded;
 * - storeys above the ground floor: one courtyard, open to the sky over the ground-floor podium, the same on
 *   every upper storey, if the plates are deep enough for wings of WING_DEPTH_M around it;
 * - from three storeys: the top storey steps back at the rear, leaving a roof terrace.
 * Parts narrower than `minWidthM` and pieces under `minPieceM2` are dropped like on any plate. The stack is cut
 * at the first storey that has nothing left, so it never floats.
 */
export function shapeLowRiseStack(floors: DesignFloor[], frame: FormFrame, minWidthM: number, minPieceM2: number): DesignFloor[] {
  if (!floors.length) return floors;
  const plates = floors.map((f) => roundCorners(f.footprints, minWidthM));
  const court = sharedCourtyard(plates.slice(1));
  const n = plates.length;
  const out: DesignFloor[] = [];
  for (let i = 0; i < n; i++) {
    let p = plates[i];
    if (i >= 1 && court.length) p = differencePolygons(p, court);
    if (i === n - 1 && n >= 3) {
      const { lo, hi } = depthRange(p, frame);
      const back = Math.min(TOP_TERRACE_M, (hi - lo) * TOP_TERRACE_MAX_DEPTH_SHARE);
      const cut = cutRear(p, frame, hi - back);
      if (cut.length) p = cut;
    }
    p = openPolygons(p, minWidthM / 2).filter((x) => totalArea([x]) >= minPieceM2);
    const areaM2 = totalArea(p);
    if (areaM2 < minPieceM2) break;
    out.push({ ...floors[i], footprints: p, areaM2 });
  }
  return out;
}
