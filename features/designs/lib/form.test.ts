import { describe, expect, it } from "vitest";
import { MassingModel } from "@/features/envelope/lib/massing";
import { areaOutside, totalArea } from "@/lib/geo/polygons";
import type { Polygon2 } from "@/types/geo";
import type { DesignFloor } from "../types";
import { rect, siteContext } from "./fixtures";
import { COURT_MAX_SHARE, COURT_MIN_PLATE_M2, WING_DEPTH_M, shapeLowRiseStack } from "./form";
import { MIN_PIECE_M2, MIN_PLATE_WIDTH_M, generateDesigns } from "./generate";

const plate = (w: number, h: number): Polygon2[] => [{ outer: rect(w, h), holes: [] }];
const stackOf = (p: Polygon2[], n: number, h = 3.2): DesignFloor[] =>
  Array.from({ length: n }, (_, i) => ({ index: i, fromM: i * h, toM: (i + 1) * h, footprints: p, areaM2: totalArea(p) }));
const frame = { a: { x: 0, y: 0 }, u: { x: 1, y: 0 }, n: { x: 0, y: 1 } }; // road along y = 0, plot to the north
const maxY = (ps: Polygon2[]) => Math.max(...ps.flatMap((p) => p.outer.map((v) => v.y)));

describe("low-rise form (concept B)", () => {
  it("only removes area: every shaped floor lies inside the plate it came from", () => {
    const src = stackOf(plate(70, 60), 5);
    const out = shapeLowRiseStack(src, frame, MIN_PLATE_WIDTH_M, MIN_PIECE_M2);
    expect(out).toHaveLength(5);
    out.forEach((f, i) => {
      expect(areaOutside(f.footprints, src[i].footprints)).toBeLessThan(0.01);
      expect(f.areaM2).toBeCloseTo(totalArea(f.footprints), 6);
      expect(f.areaM2).toBeLessThan(src[i].areaM2);
    });
  });

  it("rounds the corners: a rectangle becomes a curved outline", () => {
    const [ground] = shapeLowRiseStack(stackOf(plate(70, 60), 1), frame, MIN_PLATE_WIDTH_M, MIN_PIECE_M2);
    expect(ground.footprints[0].outer.length).toBeGreaterThan(20);
    // A corner arc of at least 4 m: nothing within 1 m of the sharp corner.
    expect(ground.footprints[0].outer.every((v) => Math.hypot(v.x, v.y) > 1)).toBe(true);
  });

  it("cuts one courtyard, stacked through every upper storey and open over a solid ground floor", () => {
    const out = shapeLowRiseStack(stackOf(plate(70, 60), 5), frame, MIN_PLATE_WIDTH_M, MIN_PIECE_M2);
    expect(out[0].footprints.every((p) => p.holes.length === 0)).toBe(true);
    const courts = out.slice(1).map((f) => f.footprints.flatMap((p) => p.holes));
    for (const c of courts) expect(c).toHaveLength(1);
    // Same courtyard on each upper storey (the top one is also cut at the rear, not in the court).
    const courtArea = (f: DesignFloor) => totalArea(f.footprints.map((p) => ({ outer: p.outer, holes: [] }))) - f.areaM2;
    for (const f of out.slice(2, 4)) expect(courtArea(f)).toBeCloseTo(courtArea(out[1]), 3);
    // Wings at least WING_DEPTH_M deep and the court within its share of the floor.
    expect(courtArea(out[1])).toBeLessThanOrEqual(COURT_MAX_SHARE * totalArea(plate(70, 60)) + 1);
    const hole = out[1].footprints[0].holes[0];
    expect(Math.min(...hole.map((v) => v.x))).toBeGreaterThanOrEqual(WING_DEPTH_M - 0.05);
  });

  it("sets the top storey back at the rear, leaving a roof terrace", () => {
    const out = shapeLowRiseStack(stackOf(plate(70, 60), 4), frame, MIN_PLATE_WIDTH_M, MIN_PIECE_M2);
    expect(maxY(out[3].footprints)).toBeLessThan(maxY(out[2].footprints) - 4);
    // The road side is untouched by the terrace.
    expect(Math.min(...out[3].footprints[0].outer.map((v) => v.y))).toBeCloseTo(Math.min(...out[2].footprints[0].outer.map((v) => v.y)), 3);
  });

  it(`keeps small plates whole: no courtyard below ${COURT_MIN_PLATE_M2} m²`, () => {
    const out = shapeLowRiseStack(stackOf(plate(40, 40), 4), frame, MIN_PLATE_WIDTH_M, MIN_PIECE_M2);
    expect(out.every((f) => f.footprints.every((p) => p.holes.length === 0))).toBe(true);
  });

  it("generated B on a large plot: courtyard form, inside the envelope, and passes every evaluated check", () => {
    const ctx = siteContext(rect(80, 70), { roadWidthM: 16 });
    const b = generateDesigns(ctx).designs[1];
    expect(b.feasible).toBe(true);
    expect(b.report!.checks.filter((c) => c.status === "fail")).toEqual([]);
    expect(b.geometry.floors.slice(1).some((f) => f.footprints.some((p) => p.holes.length > 0))).toBe(true);
    expect(b.notes.join(" ")).toMatch(/courtyard/);
    const model = new MassingModel(ctx.plot, ctx.evaluation.scenarios.find((s) => s.id === "low-rise")!);
    for (const f of b.geometry.floors) expect(areaOutside(f.footprints, model.footprintAt(f.toM).footprints)).toBeLessThan(0.05);
    expect(b.metrics!.gfaM2).toBeCloseTo(b.geometry.floors.reduce((s, f) => s + f.areaM2, 0), 6);
  });
});
