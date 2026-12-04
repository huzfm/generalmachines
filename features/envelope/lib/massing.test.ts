import { describe, expect, it } from "vitest";
import { evaluateSite } from "@/features/regulations/engine/evaluate-site";
import type { Scenario, SiteInput } from "@/features/regulations/engine/types";
import { area } from "@/lib/geo/ring";
import type { Ring2, Vec2 } from "@/types/geo";
import { MassingModel, envelopeVolume, sliceFloors, type Envelope3D } from "./massing";
import { polygonArea } from "./setbacks";

const scenarios = (plot: Ring2, over: Partial<SiteInput> = {}) => {
  const ev = evaluateSite({
    plotAreaM2: area(plot),
    edgeCount: plot.length,
    roadEdgeIndex: 0,
    roadFrontageM: Math.hypot(plot[1].x - plot[0].x, plot[1].y - plot[0].y),
    roadWidthM: 12,
    buildingType: "condo",
    zoneMatch: { status: "inside", parts: [{ zone: "ย.9", areaM2: area(plot), share: 1 }], unmappedM2: 0 },
    nearestStationM: null,
    ...over,
  });
  return { low: ev.scenarios[0], high: ev.scenarios[1] };
};

const rect = (w: number, h: number): Ring2 => [
  { x: 0, y: 0 },
  { x: w, y: 0 },
  { x: w, y: h },
  { x: 0, y: h },
];

function distToSegment(p: Vec2, a: Vec2, b: Vec2) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/**
 * Containment: every vertex of every section respects, at the section's top,
 * each edge's setback for that height, and the road sky plane.
 */
function expectContained(plot: Ring2, scenario: Scenario, env: Envelope3D) {
  const model = new MassingModel(plot, scenario);
  const tol = 0.02; // Clipper arc tolerance (0.01 m) plus rounding
  for (const s of env.sections) {
    const band = scenario.bands[model.bandIndexAt(s.toM)];
    for (const poly of s.footprints) {
      for (const v of [poly.outer, ...poly.holes].flat()) {
        plot.forEach((a, i) => {
          const b = plot[(i + 1) % plot.length];
          expect(distToSegment(v, a, b)).toBeGreaterThanOrEqual(band.edgeSetbacks[i].metres - tol);
        });
        const n = model.frame.n;
        const d = (v.x - model.frame.a.x) * n.x + (v.y - model.frame.a.y) * n.y;
        expect(model.skyPlaneHeightAt(d)).toBeGreaterThanOrEqual(s.toM - tol);
      }
    }
  }
  // Footprints never grow with height.
  for (let i = 1; i < env.sections.length; i++) expect(env.sections[i].areaM2).toBeLessThanOrEqual(env.sections[i - 1].areaM2 + 1e-6);
}

describe("stepped 3D envelope", () => {
  it("low-rise steps in at 9 m (windows 2 m → 3 m) and stops under 23 m", () => {
    const plot = rect(40, 50);
    const { low } = scenarios(plot);
    const env = new MassingModel(plot, low).envelope();
    expect(env.sections.map((s) => [s.fromM, s.toM])).toEqual([
      [0, 9],
      [9, 23],
    ]);
    expect(env.sections[0].areaM2).toBeCloseTo(36 * 46, 1); // 2 m all round
    expect(env.sections[1].areaM2).toBeCloseTo(34 * 45, 1); // 3 m neighbours, 2 m road
    expect(env.topM).toBe(23);
    expect(env.topExclusive).toBe(true);
    expect(env.limit).toBe("regime");
    expect(envelopeVolume(env)).toBeCloseTo(1656 * 9 + 1530 * 14, 0);
    expectContained(plot, low, env);
  });

  it("high-rise is cut by the 2 : 1 sky plane and ends where the footprint vanishes", () => {
    const plot = rect(40, 50);
    const { high } = scenarios(plot);
    const env = new MassingModel(plot, high).envelope();
    // 6 m on every edge until the plane passes the 6 m road setback at 2 × (12 + 6) = 36 m.
    expect(env.sections[0]).toMatchObject({ fromM: 0, toM: 36 });
    expect(env.sections[0].areaM2).toBeCloseTo(28 * 38, 1);
    expect(env.sections.slice(1).every((s) => s.skyPlaneBinding)).toBe(true);
    // Depth left at z: 44 − (z/2 − 12); last full metre with area is z = 111.
    expect(env.topM).toBe(111);
    expect(env.limit).toBe("sky-plane");
    expect(env.skyPlanePeakM).toBeCloseTo(2 * (12 + 50));
    expectContained(plot, high, env);
  });

  it("a narrower road lowers the sky plane: steps appear under 23 m", () => {
    const plot = rect(40, 50);
    const wide = new MassingModel(plot, scenarios(plot, { roadWidthM: 12 }).low).envelope();
    const narrowScenario = scenarios(plot, { roadWidthM: 4 }).low;
    const narrow = new MassingModel(plot, narrowScenario).envelope();
    expect(wide.sections.some((s) => s.skyPlaneBinding)).toBe(false);
    expect(narrow.sections.some((s) => s.skyPlaneBinding)).toBe(true);
    expect(envelopeVolume(narrow)).toBeLessThan(envelopeVolume(wide));
    expectContained(plot, narrowScenario, narrow);
  });

  it("concave L-shaped plot keeps its shape (no bounding box)", () => {
    const plot: Ring2 = [
      { x: 0, y: 0 },
      { x: 60, y: 0 },
      { x: 60, y: 25 },
      { x: 25, y: 25 },
      { x: 25, y: 60 },
      { x: 0, y: 60 },
    ];
    const { high } = scenarios(plot);
    const env = new MassingModel(plot, high).envelope();
    const base = env.sections[0];
    expect(base.footprints).toHaveLength(1);
    expect(base.footprints[0].outer.length).toBeGreaterThanOrEqual(6); // still L-shaped
    const xs = base.footprints[0].outer.map((p) => p.x);
    const ys = base.footprints[0].outer.map((p) => p.y);
    const bbox = (Math.max(...xs) - Math.min(...xs)) * (Math.max(...ys) - Math.min(...ys));
    expect(base.areaM2).toBeLessThan(bbox - 100);
    expectContained(plot, high, env);
  });

  it("triangular plot", () => {
    const plot: Ring2 = [
      { x: 0, y: 0 },
      { x: 60, y: 0 },
      { x: 20, y: 50 },
    ];
    const { low } = scenarios(plot);
    const env = new MassingModel(plot, low).envelope();
    expect(env.empty).toBe(false);
    expectContained(plot, low, env);
  });

  it("U-shaped plot splits into disconnected buildable regions", () => {
    const plot: Ring2 = [
      { x: 0, y: 0 },
      { x: 60, y: 0 },
      { x: 60, y: 40 },
      { x: 40, y: 40 },
      { x: 40, y: 10 },
      { x: 20, y: 10 },
      { x: 20, y: 40 },
      { x: 0, y: 40 },
    ];
    const { high } = scenarios(plot);
    const env = new MassingModel(plot, high).envelope();
    expect(env.sections[0].footprints).toHaveLength(2);
    // Each leg is at least the 8 × 28 m rectangle; distance-from-edge setbacks also
    // allow a sliver that curves round the inner corners.
    expect(env.sections[0].areaM2).toBeGreaterThan(2 * 8 * 28);
    expect(env.sections[0].areaM2).toBeLessThan(2 * 8 * 28 + 10);
    expectContained(plot, high, env);
  });

  it("narrow plot loses the high-rise envelope entirely", () => {
    const plot = rect(40, 11); // 6 m + 6 m setbacks exceed 11 m depth
    const { high } = scenarios(plot);
    const env = new MassingModel(plot, high).envelope();
    expect(env.empty).toBe(true);
    expect(env.limit).toBe("no-space");
    expect(sliceFloors(env, 3.2).floors).toEqual([]);
  });

  it("very small plot: no envelope, no geometry", () => {
    const plot = rect(4, 4); // 2 m all round leaves nothing
    const { low } = scenarios(plot);
    const env = new MassingModel(plot, low).envelope();
    expect(env.empty).toBe(true);
    expect(env.sections).toEqual([]);
  });
});

describe("floor slicing", () => {
  it("floors take the footprint at their top and stay under an exclusive cap", () => {
    const plot = rect(40, 50);
    const env = new MassingModel(plot, scenarios(plot).low).envelope();
    const stack = sliceFloors(env, 3.2);
    // Tops 3.2 … 22.4 (7 floors; 25.6 would break 23 m). Floors topping out above 9 m step in.
    expect(stack.floors).toHaveLength(7);
    expect(stack.floors.map((f) => Math.round(f.areaM2))).toEqual([1656, 1656, 1530, 1530, 1530, 1530, 1530]);
    expect(stack.theoreticalGfaM2).toBeCloseTo(2 * 1656 + 5 * 1530, 1);
    expect(stack.floors[6].toM).toBeCloseTo(22.4);
  });

  it("floor height changes the floor count", () => {
    const plot = rect(40, 50);
    const env = new MassingModel(plot, scenarios(plot).low).envelope();
    expect(sliceFloors(env, 3.0).floors).toHaveLength(7); // top 21 m; 24 m would break 23 m
    expect(sliceFloors(env, 2.8).floors).toHaveLength(8); // top 22.4 m
    expect(sliceFloors(env, 0).floors).toHaveLength(0);
  });

  it("areas come from the polygon, not its bounding box", () => {
    const plot: Ring2 = [
      { x: 0, y: 0 },
      { x: 60, y: 0 },
      { x: 60, y: 25 },
      { x: 25, y: 25 },
      { x: 25, y: 60 },
      { x: 0, y: 60 },
    ];
    const env = new MassingModel(plot, scenarios(plot).low).envelope();
    const f = sliceFloors(env, 3.2).floors[0];
    expect(f.areaM2).toBeCloseTo(f.footprints.reduce((s, p) => s + polygonArea(p), 0), 6);
    expect(f.areaM2).toBeLessThan(56 * 56);
  });

  it("every floor lies inside the envelope section that contains it", () => {
    const plot = rect(40, 50);
    const env = new MassingModel(plot, scenarios(plot).high).envelope();
    for (const f of sliceFloors(env, 3.2).floors) {
      const covering = env.sections.filter((s) => s.toM > f.fromM && s.fromM < f.toM);
      for (const s of covering) expect(f.areaM2).toBeLessThanOrEqual(s.areaM2 + 1e-6);
    }
  });
});
