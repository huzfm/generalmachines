import { describe, expect, it } from "vitest";
import { measurePlot, orientedDimensions } from "./measure";
import { validatePlot } from "./validate";
import type { LngLatRing } from "@/types/geo";

const close = (r: [number, number][]): LngLatRing => [...r, r[0]];
const d = 0.0003; // ~32 m

describe("validatePlot", () => {
  const check = (ring: LngLatRing) => validatePlot(ring, measurePlot(ring).local);

  it("accepts a simple plot", () => {
    expect(check(close([[100.54, 13.78], [100.54 + d, 13.78], [100.54 + d, 13.78 + d], [100.54, 13.78 + d]])).valid).toBe(true);
  });

  it("accepts a concave plot", () => {
    const L = close([
      [100.54, 13.78],
      [100.54 + d, 13.78],
      [100.54 + d, 13.78 + d / 2],
      [100.54 + d / 2, 13.78 + d / 2],
      [100.54 + d / 2, 13.78 + d],
      [100.54, 13.78 + d],
    ]);
    expect(check(L).valid).toBe(true);
  });

  it("rejects a self-intersecting (bow-tie) plot", () => {
    const bow = close([[100.54, 13.78], [100.54 + d, 13.78 + d], [100.54 + d, 13.78], [100.54, 13.78 + d]]);
    const v = check(bow);
    expect(v.valid).toBe(false);
    expect(v.issues.map((i) => i.code)).toContain("self-intersecting");
  });

  it("rejects a zero-area plot", () => {
    const line = close([[100.54, 13.78], [100.54 + d, 13.78], [100.54 + 2 * d, 13.78]]);
    expect(check(line).issues.map((i) => i.code)).toContain("zero-area");
  });

  it("warns about very small plots", () => {
    const tiny = 0.00005; // ~5 m
    const v = check(close([[100.54, 13.78], [100.54 + tiny, 13.78], [100.54 + tiny, 13.78 + tiny], [100.54, 13.78 + tiny]]));
    expect(v.valid).toBe(true);
    expect(v.issues.map((i) => i.code)).toContain("small-plot");
  });

  it("rejects too few corners", () => {
    expect(check(close([[100.54, 13.78], [100.54 + d, 13.78]])).valid).toBe(false);
  });
});

describe("measurePlot", () => {
  it("measures area, perimeter and edges in metres", () => {
    const m = measurePlot(close([[100.54, 13.78], [100.54 + d, 13.78], [100.54 + d, 13.78 + d], [100.54, 13.78 + d]]));
    const w = d * 111319.49 * Math.cos((13.78015 * Math.PI) / 180);
    const h = d * 110574; // spherical approximation used by the projection: 111319.49
    expect(m.edges[0].lengthM).toBeCloseTo(w, 0);
    expect(m.edges[0].bearingDeg).toBeCloseTo(90, 3);
    expect(m.areaM2).toBeGreaterThan(w * h * 0.99);
    expect(m.perimeterM).toBeCloseTo(m.edges.reduce((s, e) => s + e.lengthM, 0));
    const dims = orientedDimensions(m.local, 0);
    expect(dims.widthAlongRoadM).toBeCloseTo(w, 0);
  });
});
