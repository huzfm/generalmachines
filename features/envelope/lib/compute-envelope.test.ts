import { describe, expect, it } from "vitest";
import { evaluateSite } from "@/features/regulations/engine/evaluate-site";
import type { SiteInput } from "@/features/regulations/engine/types";
import { area } from "@/lib/geo/ring";
import type { Ring2 } from "@/types/geo";
import { computeEnvelope } from "./compute-envelope";
import { polygonArea } from "./setbacks";

const site = (plot: Ring2, over: Partial<SiteInput> = {}) => {
  const input: SiteInput = {
    plotAreaM2: area(plot),
    edgeCount: plot.length,
    roadEdgeIndex: 0,
    roadFrontageM: Math.hypot(plot[1].x - plot[0].x, plot[1].y - plot[0].y),
    roadWidthM: 12,
    buildingType: "condo",
    zoneMatch: { status: "inside", parts: [{ zone: "ย.9", areaM2: area(plot), share: 1 }], unmappedM2: 0 },
    nearestStationM: null,
    ...over,
  };
  return { input, ev: evaluateSite(input) };
};
const rect = (w: number, h: number): Ring2 => [
  { x: 0, y: 0 },
  { x: w, y: 0 },
  { x: w, y: h },
  { x: 0, y: h },
];

describe("envelope geometry", () => {
  it("rectangular plot: per-edge setbacks on the real outline", () => {
    const plot = rect(40, 50);
    const { ev } = site(plot);
    // low-rise at ground level, road 12 m: road edge max(1.2, 2) = 2; others 2 (windows ≤ 9 m)
    const low = computeEnvelope(plot, ev.scenarios[0]);
    expect(low.footprintAreaM2).toBeCloseTo((40 - 4) * (50 - 2 - 2), 1);
    // high-rise: 6 m everywhere
    const high = computeEnvelope(plot, ev.scenarios[1]);
    expect(high.footprintAreaM2).toBeCloseTo(28 * 38, 1);
    // exclusions add up: footprint + exclusion = plot
    const excl = high.exclusion.reduce((s, p) => s + polygonArea(p), 0);
    expect(high.footprintAreaM2 + excl).toBeCloseTo(2000, 1);
  });

  it("each rule's exclusion is reported separately", () => {
    const plot = rect(40, 50);
    const high = computeEnvelope(plot, site(plot).ev.scenarios[1]);
    const hr = high.byRule.find((r) => r.ruleId === "bc.highrise-setback")!;
    expect(hr.areaM2).toBeCloseTo(2000 - 28 * 38, 1);
    const road = high.byRule.find((r) => r.ruleId === "bc.road-setback")!;
    expect(road.areaM2).toBeCloseTo(40 * 1.2, 1);
  });

  it("irregular quadrilateral keeps area accounting exact", () => {
    const plot: Ring2 = [
      { x: 0, y: 0 },
      { x: 55, y: 5 },
      { x: 48, y: 47 },
      { x: -6, y: 38 },
    ];
    const env = computeEnvelope(plot, site(plot).ev.scenarios[0]);
    const excl = env.exclusion.reduce((s, p) => s + polygonArea(p), 0);
    expect(env.footprintAreaM2 + excl).toBeCloseTo(area(plot), 1);
    expect(env.footprints).toHaveLength(1);
  });

  it("concave plot can split into disconnected buildable regions", () => {
    // U-shape: two 20 m arms joined by a 7 m strip along the road edge.
    const U: Ring2 = [
      { x: 0, y: 0 },
      { x: 60, y: 0 },
      { x: 60, y: 40 },
      { x: 40, y: 40 },
      { x: 40, y: 7 },
      { x: 20, y: 7 },
      { x: 20, y: 40 },
      { x: 0, y: 40 },
    ];
    const env = computeEnvelope(U, site(U).ev.scenarios[1]);
    expect(env.footprints.length).toBe(2);
  });

  it("small plot: setbacks remove the whole buildable area", () => {
    const plot = rect(11, 11);
    const env = computeEnvelope(plot, site(plot).ev.scenarios[1]);
    expect(env.footprints).toEqual([]);
    expect(env.footprintAreaM2).toBe(0);
  });
});
