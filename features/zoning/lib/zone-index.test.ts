import { describe, expect, it } from "vitest";
import { measurePlot } from "@/features/plot/lib/measure";
import type { LngLatRing } from "@/types/geo";
import { buildZoneIndex, matchPlotToZones, type ZoneCollection } from "./zone-index";

// Mock fixture: two adjacent square zones with a hole in the first. Isolated test data only.
const sq = (x0: number, y0: number, s: number): [number, number][] => [
  [x0, y0],
  [x0 + s, y0],
  [x0 + s, y0 + s],
  [x0, y0 + s],
  [x0, y0],
];
const fc: ZoneCollection = {
  type: "FeatureCollection",
  features: [
    { type: "Feature", properties: { zone: "ย.9" }, geometry: { type: "Polygon", coordinates: [sq(100.5, 13.7, 0.01), sq(100.502, 13.702, 0.001)] } },
    { type: "Feature", properties: { zone: "ย.10" }, geometry: { type: "MultiPolygon", coordinates: [[sq(100.51, 13.7, 0.01)]] } },
  ],
};
const index = buildZoneIndex(fc);
const match = (ring: [number, number][]) => {
  const closed = [...ring, ring[0]] as LngLatRing;
  const m = measurePlot(closed);
  return matchPlotToZones(index, m.vertices, m.local, m.projection);
};
const plot = (x: number, y: number, s = 0.0003): [number, number][] => sq(x, y, s).slice(0, 4);

describe("matchPlotToZones", () => {
  it("inside one zone", () => {
    const r = match(plot(100.505, 13.705));
    expect(r.status).toBe("inside");
    expect(r.parts[0].zone).toBe("ย.9");
    expect(r.parts[0].share).toBeCloseTo(1, 3);
  });

  it("straddling two zones is mixed, with shares", () => {
    const r = match(plot(100.5098, 13.705, 0.0004)); // half each side of x = 100.51
    expect(r.status).toBe("mixed");
    expect(r.parts.map((p) => p.zone).sort()).toEqual(["ย.10", "ย.9"]);
    expect(r.parts[0].share).toBeCloseTo(0.5, 1);
  });

  it("inside a hole (unmapped land) is reported as unmapped", () => {
    const r = match(plot(100.5023, 13.7023, 0.0003));
    expect(r.status).toBe("unmapped");
  });

  it("partly in a hole is mixed with unmapped area", () => {
    const r = match(plot(100.5018, 13.7023, 0.0004));
    expect(r.status).toBe("mixed");
    expect(r.unmappedM2).toBeGreaterThan(0);
  });

  it("far away is outside", () => {
    expect(match(plot(100.7, 13.9)).status).toBe("outside");
  });
});
