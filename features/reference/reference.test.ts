import * as turf from "@turf/turf";
import { describe, expect, it } from "vitest";
import { checkDesign } from "@/features/compliance/check-design";
import { rect, siteContext, stack } from "@/features/designs/lib/fixtures";
import { generateDesigns } from "@/features/designs/lib/generate";
import { computeEnvelope } from "@/features/envelope/lib/compute-envelope";
import { deriveDesigns, deriveSite, measureAndValidate } from "@/features/planner/derive";
import { EXAMPLE_SITE } from "@/features/plot/lib/example-site";
import { measurePlot } from "@/features/plot/lib/measure";
import type { ZoneMatch } from "@/features/regulations/engine/types";
import type { LngLatRing, Ring2 } from "@/types/geo";

/**
 * Reference cases whose expected values are worked out by hand from the legal
 * text, or computed by an independent library (Turf's geodesic area), rather
 * than read back from this project's own engine.
 */

const inY9 = (areaM2 = 1): ZoneMatch => ({ status: "inside", parts: [{ zone: "ย.9", areaM2, share: 1 }], unmappedM2: 0 });
const status = (r: ReturnType<typeof checkDesign>, id: string) => r.checks.find((c) => c.id === id)?.status;

describe("coordinates and measurement vs an independent geodesic reference (Turf)", () => {
  const cases: [string, LngLatRing][] = [
    ["example plot (Soi Ari 4)", EXAMPLE_SITE.plot],
    [
      "large 600 m × 400 m block in Bangkok",
      [
        [100.53, 13.75],
        [100.5355, 13.75],
        [100.5355, 13.7536],
        [100.53, 13.7536],
        [100.53, 13.75],
      ],
    ],
  ];
  for (const [name, ring] of cases) {
    // Turf measures on a sphere (area: R = 6,378,137 m; length: R = 6,371,008.8 m), not the WGS84
    // ellipsoid, which at 13.8° N overstates area by about 0.37 %. So Turf is a coarse cross-check
    // (0.5 %); the exact check is the WGS84 series test below.
    it(`${name}: area and perimeter within 0.5 % of Turf's spherical model`, () => {
      const m = measurePlot(ring);
      const poly = turf.polygon([ring]);
      const refArea = turf.area(poly);
      const refPerimeter = turf.length(turf.polygonToLine(poly) as GeoJSON.Feature<GeoJSON.LineString>, { units: "kilometers" }) * 1000;
      expect(Math.abs(m.areaM2 - refArea) / refArea).toBeLessThan(5e-3);
      expect(Math.abs(m.perimeterM - refPerimeter) / refPerimeter).toBeLessThan(5e-3);
    });
  }

  it("a 0.001° square at 13.78° N has the size given by the WGS84 metres-per-degree series", () => {
    const lat = 13.78;
    const r = (lat * Math.PI) / 180;
    // Standard series for the WGS84 ellipsoid (independent of lib/geo).
    const mLat = 111132.954 - 559.822 * Math.cos(2 * r) + 1.175 * Math.cos(4 * r);
    const mLng = 111412.84 * Math.cos(r) - 93.5 * Math.cos(3 * r) + 0.118 * Math.cos(5 * r);
    const d = 0.001;
    const m = measurePlot([
      [100.5, lat - d / 2],
      [100.5 + d, lat - d / 2],
      [100.5 + d, lat + d / 2],
      [100.5, lat + d / 2],
      [100.5, lat - d / 2],
    ]);
    expect(m.edges[0].lengthM).toBeCloseTo(mLng * d, 1);
    expect(m.edges[1].lengthM).toBeCloseTo(mLat * d, 1);
    expect(m.areaM2 / (mLng * d * mLat * d)).toBeCloseTo(1, 4);
  });
});

describe("hand-computed rules on a 40 m × 50 m plot, condo, 8 m road on the 40 m edge", () => {
  // Plot 2,000 m². Road < 10 m → ข้อ 50 (1): 6 m from the centreline = 6 − 8/2 = 2 m from the plot edge.
  // Neighbours: ข้อ 54 openings 2 m up to 9 m / storey 2, 3 m above; ข้อ 55 1 m (≤ 15 m) or 2 m.
  const ctx = siteContext(rect(40, 50), { roadWidthM: 8 });
  const low = ctx.evaluation.scenarios.find((s) => s.id === "low-rise")!;

  it("FAR 7 : 1 gives 14,000 m²; the low-rise regime caps floor area strictly under 10,000 m²", () => {
    expect(ctx.evaluation.intensity!.maxGfaM2).toBe(14_000);
    expect(low.maxGfaM2).toBe(10_000);
    expect(low.maxGfaExclusive).toBe(true);
  });

  it("ground footprint = (40 − 2 − 2) × (50 − 2 − 2) = 1,656 m²", () => {
    expect(computeEnvelope(ctx.plot, low).footprintAreaM2).toBeCloseTo(1656, 1);
  });

  it("sky plane at the front building line = 2 × (8 + 2) = 20 m (ข้อ 49)", () => {
    expect(low.heightAtFrontLineM).toBeCloseTo(20, 6);
  });

  it("open space at 14,000 m² = max(4.5 % × 14,000, 30 % × 2,000) = 630 m²; planted ≥ 50 % of it", () => {
    expect(ctx.evaluation.openSpace!.requiredAtMaxGfaM2).toBeCloseTo(630, 6);
    expect(ctx.evaluation.openSpace!.permeableMinAtMaxGfaM2).toBeCloseTo(315, 6);
  });

  it("high-rise is unavailable: 8 m < the 10 m right-of-way MR 33 ข้อ 2 requires", () => {
    expect(ctx.evaluation.scenarios.find((s) => s.id === "high-rise")!.available).toBe(false);
  });
});

describe("intentionally invalid buildings: each violation is caught on its own", () => {
  // 40 × 50 plot, 8 m road on edge 0 (y = 0). A 4-storey, 12.8 m building with a 30 × 34 m plate
  // at x 5–35, y 8–42 is compliant: every setback ≥ 5 m, GFA 4,080 m², open space 980 m² ≥ 600 m².
  const plot = rect(40, 50);
  const ctx = siteContext(plot, { roadWidthM: 8 });
  const plate = (x0: number, y0: number, x1: number, y1: number): Ring2 => [
    { x: x0, y: y0 },
    { x: x1, y: y0 },
    { x: x1, y: y1 },
    { x: x0, y: y1 },
  ];

  it("reference building has no failing check", () => {
    const r = checkDesign(ctx, stack(plate(5, 8, 35, 42), 4));
    expect(r.checks.filter((c) => c.status === "fail")).toEqual([]);
  });

  it("road setback: plate 1.5 m from the road edge (2 m required) fails only the road-side checks", () => {
    const r = checkDesign(ctx, stack(plate(5, 1.5, 35, 42), 4));
    expect(status(r, "setback:bc.road-setback")).toBe("fail");
    expect(status(r, "setback:bc.openings")).toBe("pass");
  });

  it("boundary setback: 2.5 m from a side boundary fails the 3 m window rule from the 3rd storey", () => {
    const r = checkDesign(ctx, stack(plate(2.5, 8, 35, 42), 4));
    expect(status(r, "setback:bc.openings")).toBe("fail");
    expect(r.checks.find((c) => c.id === "setback:bc.openings")!.floors).toEqual([2, 3]);
    expect(status(r, "setback:bc.road-setback")).toBe("pass");
  });

  it("ข้อ 54 by storey: with 2.6 m floors the 3rd storey (top 7.8 m) still needs 3 m", () => {
    const r = checkDesign(ctx, stack(plate(2.5, 8, 35, 42), 3, 2.6));
    const c = r.checks.find((x) => x.id === "setback:bc.openings")!;
    expect(c.status).toBe("fail");
    expect(c.floors).toEqual([2]);
  });

  it("tolerance: exactly at the limit passes, 3 cm inside it fails", () => {
    expect(status(checkDesign(ctx, stack(plate(3, 8, 35, 42), 4)), "setback:bc.openings")).toBe("pass");
    expect(status(checkDesign(ctx, stack(plate(2.97, 8, 35, 42), 4)), "setback:bc.openings")).toBe("fail");
  });

  it("insufficient open space: a 36 × 46 m plate leaves 344 m² < the 600 m² required", () => {
    const r = checkDesign(ctx, stack(plate(2, 2, 38, 48), 2));
    expect(r.checks.filter((c) => c.category === "open-space" && c.status === "fail").length).toBeGreaterThan(0);
  });

  it("height: 7 storeys at 3.2 m reach 22.4 m, above the 20 m sky plane at the front line", () => {
    const r = checkDesign(ctx, stack(plate(5, 2, 35, 20), 7));
    expect(status(r, "sky-plane")).toBe("fail");
  });

  it("FAR: 7 × 30 × 34 m plates = 7,140 m² is fine, 15 storeys (15,300 m²) exceed 14,000 m²", () => {
    const r = checkDesign(ctx, stack(plate(5, 8, 35, 42), 15));
    expect(status(r, "far")).toBe("fail");
  });

  it("outside the envelope: a plate on the plot edge is outside the plot's legal space", () => {
    const r = checkDesign(ctx, stack(plate(0, 0, 40, 10), 1));
    expect(status(r, "contain-envelope")).toBe("fail");
  });
});

describe("generated designs on the reference plot respect the storey rule", () => {
  it("with 2.6 m floors no storey from the 3rd up is within 3 m of a side boundary", () => {
    const set = generateDesigns(siteContext(rect(40, 50), { roadWidthM: 8 }, 2.6));
    for (const d of set.designs) {
      if (!d.report) continue;
      expect(d.report.checks.find((c) => c.id === "setback:bc.openings")?.status).not.toBe("fail");
    }
  });
});

describe("input validation in the pipeline", () => {
  const plot = EXAMPLE_SITE.plot;
  const site = (roadWidthM: number) => deriveSite({ plot, roadEdgeIndex: 0, roadWidthM, buildingType: "condo" }, { zoneMatch: inY9(), nearestStationM: null });

  for (const w of [0, -5, Number.NaN, 500]) {
    it(`road width ${w}: rules are blocked and no design or envelope is produced`, () => {
      const s = site(w);
      expect(s.evaluation!.blocking.length).toBe(1);
      expect(s.envelopes).toEqual({});
      expect(deriveDesigns(s, 3.2)!.designs).toEqual([]);
    });
  }

  it("floor height outside 2.6–6 m blocks the designs with a reason", () => {
    const r = deriveDesigns(site(8), 1000)!;
    expect(r.designs).toEqual([]);
    expect(r.blocked[0]).toMatch(/between 2.6 and 6/);
  });

  it("invalid coordinates are rejected without measurements", () => {
    const r = measureAndValidate([
      [Number.NaN, 13.78],
      [100.54, 13.78],
      [100.54, 13.781],
      [Number.NaN, 13.78],
    ]);
    expect(r.measurements).toBeNull();
    expect(r.validation!.issues[0].code).toBe("invalid-coordinates");
  });

  it("an outline over 100 ha is rejected as too large", () => {
    const r = measureAndValidate([
      [100.5, 13.7],
      [100.52, 13.7],
      [100.52, 13.72],
      [100.5, 13.72],
      [100.5, 13.7],
    ]);
    expect(r.validation!.valid).toBe(false);
    expect(r.validation!.issues.map((i) => i.code)).toContain("too-large");
  });

  it("duplicate vertices are reported once, not also as self-intersection", () => {
    const r = measureAndValidate([
      [100.54, 13.78],
      [100.54, 13.78],
      [100.5402, 13.78],
      [100.5402, 13.7802],
      [100.54, 13.78],
    ]);
    expect(r.validation!.issues.map((i) => i.code)).toEqual(["duplicate-vertices"]);
  });
});
