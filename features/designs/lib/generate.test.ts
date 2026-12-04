import { describe, expect, it } from "vitest";
import { MassingModel } from "@/features/envelope/lib/massing";
import { deriveDesigns, deriveSite } from "@/features/planner/derive";
import { SOI_ARI_SITE } from "@/features/plot/lib/example-site";
import type { ZoneMatch } from "@/features/regulations/engine/types";
import { areaOutside, totalArea, unionPolygons } from "@/lib/geo/polygons";
import { area } from "@/lib/geo/ring";
import type { Ring2 } from "@/types/geo";
import type { Design } from "../types";
import { rect, siteContext } from "./fixtures";
import { MAX_ADJUST_ITERATIONS, MIN_PIECE_M2, WIDE_FILL_BELOW_UTILISATION, generateDesigns, type DesignContext } from "./generate";

const zoneMatch: ZoneMatch = { status: "inside", parts: [{ zone: "ย.9", areaM2: 1, share: 1 }], unmappedM2: 0 };
const example = (roadWidthM: number, floorHeightM = 3.2) =>
  deriveDesigns(deriveSite({ plot: SOI_ARI_SITE.plot, roadEdgeIndex: 0, roadWidthM, buildingType: "condo" }, { zoneMatch, nearestStationM: 425 }), floorHeightM)!;

/** Invariants every generated design must satisfy, checked here without the compliance engine. */
function expectSound(d: Design, ctx: DesignContext) {
  const g = d.geometry;
  const sum = g.floors.reduce((s, f) => s + f.areaM2, 0);
  expect(d.metrics!.gfaM2).toBeCloseTo(sum, 6);
  for (const f of g.floors) {
    expect(f.areaM2).toBeCloseTo(totalArea(f.footprints), 6);
    expect(f.areaM2).toBeGreaterThanOrEqual(MIN_PIECE_M2);
    expect(f.toM - f.fromM).toBeCloseTo(ctx.floorHeightM, 9);
  }
  // Stacked floors, starting at the ground.
  g.floors.forEach((f, i) => expect(f.fromM).toBeCloseTo(i * ctx.floorHeightM, 9));
  // Inside the envelope of the regime it was generated in, floor by floor.
  const scenario = ctx.evaluation.scenarios.find((s) => s.id === d.params.regime)!;
  const model = new MassingModel(ctx.plot, scenario);
  for (const f of g.floors) expect(areaOutside(f.footprints, model.footprintAt(f.toM).footprints)).toBeLessThan(0.05);
  // Metrics derived from geometry.
  const fp = totalArea(unionPolygons(g.floors.flatMap((f) => f.footprints)));
  expect(d.metrics!.footprintM2).toBeCloseTo(fp, 6);
  expect(d.metrics!.openSpaceM2).toBeCloseTo(area(ctx.plot) - fp, 6);
  expect(d.metrics!.far).toBeCloseTo(sum / area(ctx.plot), 9);
  expect(d.metrics!.heightM).toBeCloseTo(g.floors.length * ctx.floorHeightM, 9);
  expect(d.adjustments.length).toBeLessThanOrEqual(MAX_ADJUST_ITERATIONS);
  // A feasible design must have no failing checks in the independent report.
  if (d.feasible) expect(d.report!.checks.filter((c) => c.status === "fail")).toEqual([]);
}

describe("generateDesigns on the example plot (Soi Ari 4)", () => {
  it("8 m road: high-rise is not allowed, both concepts stay under 23 m and 10,000 m²", () => {
    const set = example(8);
    const [a, b] = set.designs;
    expect(a.params.regime).toBe("low-rise");
    expect(a.notes.join(" ")).toMatch(/High-rise not permitted/);
    for (const d of [a, b]) {
      expect(d.feasible).toBe(true);
      expect(d.metrics!.heightM).toBeLessThan(23);
      expect(d.metrics!.gfaM2).toBeLessThan(10_000);
      expect(d.report!.status).toBe("cannot-confirm"); // never an unconditional pass
    }
    // The strategies differ as intended: A leaves more ground open, B has bigger plates.
    expect(a.metrics!.openSpaceM2).toBeGreaterThan(b.metrics!.openSpaceM2);
    expect(b.metrics!.typicalFloorM2).toBeGreaterThan(a.metrics!.typicalFloorM2);
  });

  it("12 m road: A becomes a high-rise tower under MR 33, B stays low-rise", () => {
    const [a, b] = example(12).designs;
    expect(a.params.regime).toBe("high-rise");
    expect(a.report!.measuredClass.highRise).toBe(true);
    expect(a.metrics!.heightM).toBeGreaterThan(b.metrics!.heightM * 2);
    expect(a.metrics!.footprintM2).toBeLessThan(b.metrics!.footprintM2);
    expect(a.metrics!.utilisationPercent).toBeGreaterThan(95);
    expect(a.metrics!.utilisationPercent).toBeLessThanOrEqual(100);
    expect(b.report!.measuredClass.highRise).toBe(false);
  });

  it("is deterministic", () => {
    expect(JSON.stringify(example(12))).toBe(JSON.stringify(example(12)));
  });

  it("regenerates when the floor height changes", () => {
    const tall = example(8, 4).designs[1];
    const base = example(8, 3.2).designs[1];
    expect(tall.metrics!.floorCount).toBeLessThan(base.metrics!.floorCount);
    expect(tall.metrics!.heightM).toBeLessThan(23);
  });
});

describe("generateDesigns on edge-case plots", () => {
  const shapes: Record<string, Ring2> = {
    rectangle: rect(40, 50),
    triangle: [
      { x: 0, y: 0 },
      { x: 70, y: 0 },
      { x: 20, y: 60 },
    ],
    "L-shape": [
      { x: 0, y: 0 },
      { x: 60, y: 0 },
      { x: 60, y: 20 },
      { x: 20, y: 20 },
      { x: 20, y: 60 },
      { x: 0, y: 60 },
    ],
    narrow: rect(14, 80),
    large: rect(120, 90),
    concave: [
      { x: 0, y: 0 },
      { x: 50, y: 0 },
      { x: 50, y: 50 },
      { x: 25, y: 20 },
      { x: 0, y: 50 },
    ],
  };
  for (const [name, plot] of Object.entries(shapes)) {
    it(`${name}: every design is sound or reported infeasible with reasons`, () => {
      for (const w of [6, 12, 20]) {
        const ctx = siteContext(plot, { roadWidthM: w });
        const set = generateDesigns(ctx);
        expect(set.designs).toHaveLength(2);
        for (const d of set.designs) {
          if (d.metrics) expectSound(d, ctx);
          else expect(d.infeasibleReasons.length).toBeGreaterThan(0);
        }
      }
    });
  }

  it("open space limits the wide design on the example plot, and the adjuster logs each step", () => {
    const b = example(8).designs[1];
    expect(b.adjustments.length).toBeGreaterThan(0);
    expect(b.adjustments.every((x) => /Open space/.test(x.trigger))).toBe(true);
    expect(b.params.insetM).toBeGreaterThan(0);
    const bc = b.report!.checks.find((c) => c.id === "open-space-bc")!;
    expect(bc.status).toBe("pass");
  });

  it("large plot: full-width plates would waste the allowance, so B shrinks them to add a floor", () => {
    const ctx = siteContext(rect(120, 90), { roadWidthM: 20 });
    const b = generateDesigns(ctx).designs[1];
    expectSound(b, ctx);
    expect(b.metrics!.floorCount).toBeGreaterThanOrEqual(2);
    expect(b.metrics!.gfaM2).toBeLessThan(10_000);
    // The courtyard costs some floor area; the fill step still keeps B above its threshold.
    expect(b.metrics!.utilisationPercent).toBeGreaterThan(WIDE_FILL_BELOW_UTILISATION * 100);
    expect(b.notes.join(" ")).toMatch(/Plates shrunk/);
    expect(b.metrics!.openSpaceM2).toBeGreaterThanOrEqual(0.3 * area(ctx.plot) - 0.05);
  });

  it("small plot: FAR, not open space, limits the tower", () => {
    const ctx = siteContext(rect(30, 30), { roadWidthM: 12 });
    const a = generateDesigns(ctx).designs[0];
    expect(a.feasible).toBe(true);
    expect(a.metrics!.far).toBeLessThanOrEqual(7);
  });

  it("disconnected envelope: builds one mass on the largest part", () => {
    // Two lobes joined by a 3 m neck: setbacks cut the neck.
    const plot: Ring2 = [
      { x: 0, y: 0 },
      { x: 30, y: 0 },
      { x: 30, y: 30 },
      { x: 18, y: 30 },
      { x: 18, y: 33 },
      { x: 40, y: 33 },
      { x: 40, y: 70 },
      { x: 0, y: 70 },
      { x: 0, y: 33 },
      { x: 15, y: 33 },
      { x: 15, y: 30 },
      { x: 0, y: 30 },
    ];
    const ctx = siteContext(plot, { roadWidthM: 12 });
    for (const d of generateDesigns(ctx).designs) {
      if (!d.metrics) continue;
      expectSound(d, ctx);
      expect(d.geometry.floors[0].footprints).toHaveLength(1);
    }
  });

  it("tiny plot: nothing fits, and the reason names the restriction", () => {
    const set = generateDesigns(siteContext(rect(6, 6)));
    for (const d of set.designs) {
      expect(d.feasible).toBe(false);
      expect(d.metrics).toBeNull();
      expect(d.infeasibleReasons.join(" ")).toMatch(/[Ss]etback|No floor/);
    }
  });

  it("insufficient road width: A falls back to low-rise and says why", () => {
    const a = generateDesigns(siteContext(rect(40, 50), { roadWidthM: 6 })).designs[0];
    expect(a.params.regime).toBe("low-rise");
    expect(a.notes.join(" ")).toMatch(/10 m required/);
  });

  it("unsupported type or plot outside the zone: no designs, with the reason", () => {
    const outside = generateDesigns(siteContext(rect(40, 50), { zoneMatch: { status: "outside", parts: [], unmappedM2: 0 } }));
    expect(outside.designs).toEqual([]);
    expect(outside.blocked.length).toBeGreaterThan(0);
  });

  it("partially supported type: a hotel can never be confirmed outright", () => {
    const set = generateDesigns(siteContext(rect(40, 50), { buildingType: "hotel", roadWidthM: 12 }));
    for (const d of set.designs) if (d.report) expect(d.report.status).not.toBe("passes-evaluated");
  });
});
