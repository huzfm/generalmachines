import { FillRule, differenceD, type PathsD } from "clipper2-ts";
import type { EdgeSetback, Scenario } from "@/features/regulations/engine/types";
import { area, ensureCCW } from "@/lib/geo/ring";
import type { Polygon2, Ring2, Vec2 } from "@/types/geo";
import { applyEdgeSetbacks, groupPolygons, polygonArea } from "./setbacks";

export interface RuleExclusion {
  ruleId: string;
  /** Plot area this rule alone keeps free of building. */
  polygons: Polygon2[];
  areaM2: number;
}

export interface Envelope {
  scenarioId: Scenario["id"];
  plotAreaM2: number;
  /** Buildable footprint: every point that satisfies all edge setbacks. May be empty or several pieces. */
  footprints: Polygon2[];
  footprintAreaM2: number;
  /** All setbacks combined: plot minus footprint. */
  exclusion: Polygon2[];
  /** One entry per rule, so each rule's effect can be shown on its own. */
  byRule: RuleExclusion[];
}

const toPaths = (polys: Polygon2[]): PathsD =>
  polys.flatMap((p) => [p.outer, ...p.holes]).map((r) => r.map(({ x, y }) => ({ x, y, z: 0 })));

function subtract(plot: Ring2, keep: Polygon2[]): Polygon2[] {
  // Clipper treats positive-area paths as outers; force the plot counter-clockwise.
  const subject: PathsD = [ensureCCW(plot).map(({ x, y }) => ({ x, y, z: 0 }))];
  const res = keep.length ? differenceD(subject, toPaths(keep), FillRule.NonZero, 3) : subject;
  return groupPolygons(res.map((p) => p.map(({ x, y }) => ({ x, y }))).filter((r) => area(r) > 1e-3));
}

/** `polys` minus `holes` (both may be several pieces). */
export function minus(polys: Polygon2[], holes: Polygon2[]): Polygon2[] {
  if (!polys.length || !holes.length) return polys;
  const res = differenceD(toPaths(polys), toPaths(holes), FillRule.NonZero, 3);
  return groupPolygons(res.map((p) => p.map(({ x, y }) => ({ x, y }))).filter((r) => area(r) > 1e-3));
}

/** Distances per edge for a single rule (0 where that rule does not reach). */
function distancesFor(edges: EdgeSetback[], ruleId: string): number[] {
  return edges.map((e) => e.components.find((c) => c.ruleId === ruleId)?.metres ?? 0);
}

/**
 * The allowed footprint for one height regime, computed on the plot's real
 * outline in local metres. FAR and open space are not geometric setbacks and
 * are deliberately not applied here.
 */
/**
 * Areas removed from the buildable space on top of the edge setbacks, each under its own rule id (e.g. a mapped
 * road running through the plot, and the road setback from it).
 */
export interface KeepOut {
  ruleId: string;
  polygons: Polygon2[];
}

export function computeEnvelope(plot: Ring2, scenario: Scenario, keepOut: KeepOut[] = []): Envelope {
  const plotAreaM2 = area(plot);
  const blocked = keepOut.flatMap((k) => k.polygons);
  const footprints = minus(
    applyEdgeSetbacks(
      plot,
      scenario.edgeSetbacks.map((e) => e.metres),
    ),
    blocked,
  );
  const ruleIds = [...new Set(scenario.edgeSetbacks.flatMap((e) => e.components.map((c) => c.ruleId)))];
  const byRule = ruleIds.map((ruleId) => {
    const kept = applyEdgeSetbacks(plot, distancesFor(scenario.edgeSetbacks, ruleId));
    const polygons = subtract(plot, kept);
    return { ruleId, polygons, areaM2: plotAreaM2 - kept.reduce((s, p) => s + polygonArea(p), 0) };
  });
  for (const k of keepOut) if (k.polygons.length) byRule.push({ ruleId: k.ruleId, polygons: k.polygons, areaM2: k.polygons.reduce((s, p) => s + polygonArea(p), 0) });
  return {
    scenarioId: scenario.id,
    plotAreaM2,
    footprints,
    footprintAreaM2: footprints.reduce((s, p) => s + polygonArea(p), 0),
    exclusion: subtract(plot, footprints),
    byRule,
  };
}

/** Perpendicular distance from a point to the infinite line through a plot edge. */
export function distanceToEdgeLine(p: Vec2, a: Vec2, b: Vec2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  return Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / len;
}
