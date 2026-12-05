import { FillRule, intersectD, type PathsD } from "clipper2-ts";
import type { Scenario } from "@/features/regulations/engine/types";
import { area, signedArea } from "@/lib/geo/ring";
import type { Polygon2, Ring2, Vec2 } from "@/types/geo";
import { minus } from "./compute-envelope";
import { applyEdgeSetbacks, groupPolygons, polygonArea } from "./setbacks";

/**
 * The legally constrained 3D envelope, as a stack of prisms.
 *
 * Two kinds of rule change the footprint with height:
 * - Height bands (ordinance ข้อ 54: windows 2 m from the boundary up to 9 m,
 *   3 m above). These give exact steps at the band boundaries.
 * - The road sky plane (ordinance ข้อ 49): height at a point ≤ ratio × its
 *   horizontal distance to the far side of the road. This is a sloping plane.
 *   It is represented by steps of SKY_PLANE_STEP_M. Each step uses the plane's
 *   height at the TOP of the step, so the stepped solid always lies inside the
 *   legal one (it under-fills the slope by at most one step).
 *
 * FAR and open space are not spatial limits and are not applied here. The
 * envelope is the space a building may occupy, not the floor area it may have.
 */

/** What the massing model needs from a regime: setbacks by height, the sky plane and any height cap. */
export type MassingSpec = Pick<Scenario, "id" | "bands" | "heightPlane" | "maxHeightM" | "maxHeightExclusive">;

export const SKY_PLANE_STEP_M = 1;
/** Safety stop for regimes with no absolute height limit. Not a legal value. */
export const COMPUTE_HEIGHT_CAP_M = 400;
/** Floors smaller than this are treated as numerical slivers, not floors. */
export const MIN_FLOOR_AREA_M2 = 1;

const PRECISION = 3;
const AREA_EPS = 0.01;

export interface EnvelopeSection {
  fromM: number;
  toM: number;
  footprints: Polygon2[];
  areaM2: number;
  /** True where the road sky plane, not a setback band, sets this section's footprint. */
  skyPlaneBinding: boolean;
}

export type HeightLimitKind =
  | "regime" // the scenario's own cap, e.g. < 23 m
  | "sky-plane" // the footprint shrinks to nothing under the sky plane
  | "no-space" // setbacks leave no ground footprint at all
  | "compute-cap"; // computation stopped at COMPUTE_HEIGHT_CAP_M

export interface Envelope3D {
  scenarioId: Scenario["id"];
  sections: EnvelopeSection[];
  /** Top of the stepped envelope in metres (0 when empty). */
  topM: number;
  /** Whether topM itself is excluded (e.g. a building must be under 23 m). */
  topExclusive: boolean;
  limit: HeightLimitKind;
  /** The highest point the sloping sky plane allows anywhere on the plot (m). */
  skyPlanePeakM: number;
  empty: boolean;
}

export interface FloorSlice {
  index: number;
  fromM: number;
  toM: number;
  footprints: Polygon2[];
  areaM2: number;
}

export interface FloorStack {
  floorHeightM: number;
  floors: FloorSlice[];
  /** Sum of floor areas: what fits geometrically, not what is legally allowed. */
  theoreticalGfaM2: number;
}

/** Road-line frame: signed distance into the plot from the road edge's line. */
interface RoadFrame {
  a: Vec2;
  u: Vec2;
  n: Vec2;
  minD: number;
  maxD: number;
  minU: number;
  maxU: number;
}

function roadFrame(plot: Ring2, roadEdgeIndex: number): RoadFrame {
  const a = plot[roadEdgeIndex % plot.length];
  const b = plot[(roadEdgeIndex + 1) % plot.length];
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  // Interior lies to the left of travel on a counter-clockwise ring.
  const s = signedArea(plot) >= 0 ? 1 : -1;
  const n = { x: -u.y * s, y: u.x * s };
  let minD = Infinity;
  let maxD = -Infinity;
  let minU = Infinity;
  let maxU = -Infinity;
  for (const p of plot) {
    const d = (p.x - a.x) * n.x + (p.y - a.y) * n.y;
    const t = (p.x - a.x) * u.x + (p.y - a.y) * u.y;
    minD = Math.min(minD, d);
    maxD = Math.max(maxD, d);
    minU = Math.min(minU, t);
    maxU = Math.max(maxU, t);
  }
  return { a, u, n, minD, maxD, minU, maxU };
}

/** Signed distance of a point from the road edge's line, positive into the plot. */
export function distanceIntoPlot(plot: Ring2, roadEdgeIndex: number, p: Vec2): number {
  const f = roadFrame(plot, roadEdgeIndex);
  return (p.x - f.a.x) * f.n.x + (p.y - f.a.y) * f.n.y;
}

const toPaths = (polys: Polygon2[]): PathsD =>
  polys.flatMap((p) => [p.outer, ...p.holes]).map((r) => r.map(({ x, y }) => ({ x, y, z: 0 })));

const sumArea = (polys: Polygon2[]) => polys.reduce((s, p) => s + polygonArea(p), 0);

/**
 * Reusable evaluator for one plot and one regime. Band footprints are cached,
 * so sampling many heights costs one half-plane clip per height.
 */
export class MassingModel {
  readonly frame: RoadFrame;
  private bandCache = new Map<number, Polygon2[]>();

  /**
   * @param keepOut areas no floor may occupy at any height, beyond the edge setbacks (e.g. a mapped road through the
   *   plot and its setback zone).
   */
  constructor(
    readonly plot: Ring2,
    readonly scenario: MassingSpec,
    readonly keepOut: Polygon2[] = [],
  ) {
    this.frame = roadFrame(plot, scenario.heightPlane.roadEdgeIndex);
  }

  /** Index of the band governing height z (bands are (fromM, toM]; ground counts as the first). */
  bandIndexAt(z: number): number {
    const { bands } = this.scenario;
    for (let i = 0; i < bands.length; i++) {
      const to = bands[i].toM;
      if (to === null || z <= to + 1e-9) return i;
    }
    return bands.length - 1;
  }

  /** Minimum distance into the plot that the sky plane demands at height z. */
  skyPlaneMinDistance(z: number): number {
    const { ratio, roadWidthM } = this.scenario.heightPlane;
    return z / ratio - roadWidthM;
  }

  /** Height the sky plane allows at distance d from the road edge. */
  skyPlaneHeightAt(d: number): number {
    const { ratio, roadWidthM } = this.scenario.heightPlane;
    return ratio * (roadWidthM + d);
  }

  private bandFootprint(i: number): Polygon2[] {
    let fp = this.bandCache.get(i);
    if (!fp) {
      fp = minus(
        applyEdgeSetbacks(
          this.plot,
          this.scenario.bands[i].edgeSetbacks.map((e) => e.metres),
        ),
        this.keepOut,
      );
      this.bandCache.set(i, fp);
    }
    return fp;
  }

  /** Every point of the plot that may be built at height z (exact, not stepped). */
  footprintAt(z: number): { footprints: Polygon2[]; skyPlaneBinding: boolean } {
    const base = this.bandFootprint(this.bandIndexAt(z));
    const t = this.skyPlaneMinDistance(z);
    if (t <= this.frame.minD || base.length === 0) return { footprints: base, skyPlaneBinding: false };
    const { a, u, n, minU, maxU, maxD } = this.frame;
    const pad = 10 + (maxU - minU) + Math.abs(maxD);
    const far = Math.max(t, maxD) + pad;
    const at = (s: number, d: number) => ({ x: a.x + u.x * s + n.x * d, y: a.y + u.y * s + n.y * d, z: 0 });
    const half: PathsD = [[at(minU - pad, t), at(maxU + pad, t), at(maxU + pad, far), at(minU - pad, far)]];
    const res = intersectD(toPaths(base), half, FillRule.NonZero, PRECISION);
    const footprints = groupPolygons(res.map((p) => p.map(({ x, y }) => ({ x, y }))).filter((r) => area(r) > 1e-3));
    return { footprints, skyPlaneBinding: sumArea(footprints) < sumArea(base) - AREA_EPS };
  }

  /** Stack of prisms making up the envelope. Consecutive identical slices are merged. */
  envelope(): Envelope3D {
    const { scenario, frame } = this;
    const regimeTop = scenario.maxHeightM;
    const skyPlanePeakM = this.skyPlaneHeightAt(frame.maxD);
    const ceiling = Math.min(regimeTop ?? Infinity, skyPlanePeakM, COMPUTE_HEIGHT_CAP_M);

    const breaks = new Set<number>([ceiling]);
    for (const b of scenario.bands) if (b.toM !== null && b.toM > 0 && b.toM < ceiling) breaks.add(b.toM);
    const planeStart = Math.max(0, this.skyPlaneHeightAt(frame.minD));
    for (let z = Math.ceil(planeStart / SKY_PLANE_STEP_M) * SKY_PLANE_STEP_M; z < ceiling; z += SKY_PLANE_STEP_M) {
      if (z > 0) breaks.add(z);
    }
    const levels = [...breaks].sort((x, y) => x - y);

    const sections: EnvelopeSection[] = [];
    let z0 = 0;
    let stoppedEmpty = false;
    for (const z1 of levels) {
      if (z1 <= z0 + 1e-9) continue;
      const { footprints, skyPlaneBinding } = this.footprintAt(z1);
      const areaM2 = sumArea(footprints);
      if (areaM2 < MIN_FLOOR_AREA_M2) {
        stoppedEmpty = true;
        break;
      }
      const prev = sections[sections.length - 1];
      if (prev && Math.abs(prev.areaM2 - areaM2) < AREA_EPS) prev.toM = z1;
      else sections.push({ fromM: z0, toM: z1, footprints, areaM2, skyPlaneBinding });
      z0 = z1;
    }

    const topM = sections.length ? sections[sections.length - 1].toM : 0;
    let limit: HeightLimitKind;
    if (!sections.length) limit = "no-space";
    else if (regimeTop !== null && topM >= regimeTop - 1e-9) limit = "regime";
    else if (stoppedEmpty || topM >= skyPlanePeakM - 1e-9) limit = "sky-plane";
    else limit = "compute-cap";

    return {
      scenarioId: scenario.id,
      sections,
      topM,
      topExclusive: limit === "regime" && scenario.maxHeightExclusive,
      limit,
      skyPlanePeakM,
      empty: sections.length === 0,
    };
  }
}

/**
 * Slice an envelope into floors of equal floor-to-floor height. Each floor
 * takes the footprint of the envelope section containing its top, the
 * smallest over its height because footprints nest. So no floor leaves the
 * envelope. A floor whose top would reach an exclusive cap (e.g. 23 m) is left out.
 */
export function sliceFloors(env: Envelope3D, floorHeightM: number): FloorStack {
  const floors: FloorSlice[] = [];
  if (!(floorHeightM > 0) || env.empty) return { floorHeightM, floors, theoreticalGfaM2: 0 };
  for (let i = 0; ; i++) {
    const fromM = i * floorHeightM;
    const toM = (i + 1) * floorHeightM;
    if (env.topExclusive ? toM >= env.topM - 1e-9 : toM > env.topM + 1e-9) break;
    const section = env.sections.find((s) => toM > s.fromM + 1e-9 && toM <= s.toM + 1e-9);
    if (!section || section.areaM2 < MIN_FLOOR_AREA_M2) break;
    floors.push({ index: i, fromM, toM, footprints: section.footprints, areaM2: section.areaM2 });
  }
  return { floorHeightM, floors, theoreticalGfaM2: floors.reduce((s, f) => s + f.areaM2, 0) };
}

/** Envelope volume in m³ (for checks and display). */
export function envelopeVolume(env: Envelope3D): number {
  return env.sections.reduce((s, x) => s + x.areaM2 * (x.toM - x.fromM), 0);
}
