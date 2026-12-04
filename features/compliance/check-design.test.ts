import { describe, expect, it } from "vitest";
import { rect, siteContext, stack } from "@/features/designs/lib/fixtures";
import type { ComplianceReport } from "@/features/designs/types";
import { checkDesign } from "./check-design";

/**
 * Hand-built buildings, valid and intentionally invalid, checked without the
 * generator. A 40 × 50 m ย.9 plot, road on the south edge (y = 0).
 */
const plot = rect(40, 50);
const core = rect(28, 38, 6, 6); // 6 m from every edge, 1,064 m²
const status = (r: ComplianceReport, id: string) => r.checks.find((c) => c.id === id)?.status;
const failing = (r: ComplianceReport) => r.checks.filter((c) => c.status === "fail").map((c) => c.id);

describe("checkDesign", () => {
  it("passes a sound low-rise building, but only 'cannot confirm' because some rules are unknown", () => {
    const r = checkDesign(siteContext(plot), stack(core, 6));
    expect(failing(r)).toEqual([]);
    expect(r.status).toBe("cannot-confirm");
    expect(status(r, "permeable")).toBe("unknown");
    expect(status(r, "unmodelled")).toBe("unknown");
    expect(status(r, "access")).toBe("not-applicable"); // 19.2 m, 6,384 m²: not high-rise
    expect(status(r, "contain-envelope")).toBe("pass");
    const far = r.checks.find((c) => c.id === "far")!;
    expect(far.actual).toBe(`${((6 * 28 * 38) / 2000).toFixed(2)} : 1`);
  });

  it("fails a building that covers the whole plot: setbacks, open space and envelope", () => {
    const r = checkDesign(siteContext(plot), stack(plot, 3));
    const f = failing(r);
    expect(f).toEqual(expect.arrayContaining(["open-space-bc", "contain-envelope", "setback:bc.road-setback", "setback:bc.openings"]));
    expect(r.status).toBe("fails");
    expect(r.checks.find((c) => c.id === "contain-envelope")!.floors).toEqual([0, 1, 2]);
  });

  it("fails FAR, and re-classifies a tall building as high-rise from its own height", () => {
    const r = checkDesign(siteContext(plot), stack(core, 14)); // 14,896 m² on 2,000 m² (FAR 7.45), 44.8 m
    expect(status(r, "far")).toBe("fail");
    expect(status(r, "gfa")).toBe("fail");
    expect(r.measuredClass.highRise).toBe(true);
    expect(status(r, "access")).toBe("pass"); // 40 m frontage on a 12 m road
    expect(status(r, "fire-road")).toBe("unknown");
    expect(status(r, "hr-far")).toBe("pass");
  });

  it("fails the sky plane on a narrow road and names the floor", () => {
    // 4 m road, 6 m in: plane allows 2 × (4 + 6) = 20 m. 7 floors reach 22.4 m.
    const r = checkDesign(siteContext(plot, { roadWidthM: 4 }), stack(core, 7));
    const sky = r.checks.find((c) => c.id === "sky-plane")!;
    expect(sky.status).toBe("fail");
    expect(sky.floors).toEqual([6]);
    expect(checkDesign(siteContext(plot, { roadWidthM: 4 }), stack(core, 6)).checks.find((c) => c.id === "sky-plane")!.status).toBe("pass");
  });

  it("applies high-rise access rules once the design reaches 23 m (8 m road fails)", () => {
    const r = checkDesign(siteContext(plot, { roadWidthM: 8 }), stack(core, 8)); // 25.6 m
    expect(r.measuredClass.highRise).toBe(true);
    expect(status(r, "access")).toBe("fail");
  });

  it("catches a floor area that does not match its polygon", () => {
    const g = stack(core, 3);
    g.floors[1] = { ...g.floors[1], areaM2: 10 };
    const r = checkDesign(siteContext(plot), g);
    expect(status(r, "geometry")).toBe("fail");
  });

  it("catches self-intersecting floor plates", () => {
    const bowtie = [
      { x: 10, y: 10 },
      { x: 30, y: 40 },
      { x: 30, y: 10 },
      { x: 10, y: 40 },
    ];
    expect(status(checkDesign(siteContext(plot), stack(bowtie, 2)), "geometry")).toBe("fail");
  });

  it("catches a building outside the plot", () => {
    const r = checkDesign(siteContext(plot), stack(rect(20, 20, 30, 20), 2));
    expect(status(r, "contain-plot")).toBe("fail");
  });

  it("uses the 1 m / 2 m around-building rule by the design's own height", () => {
    const tight = rect(38, 40, 1, 5); // 1 m from the side edges
    const low = checkDesign(siteContext(plot), stack(tight, 4)); // 12.8 m ≤ 15 m → 1 m suffices for bc.around
    expect(status(low, "setback:bc.around")).toBe("pass");
    const tall = checkDesign(siteContext(plot), stack(tight, 5)); // 16 m > 15 m → 2 m
    expect(status(tall, "setback:bc.around")).toBe("fail");
  });

  it("fails everything at the zoning step when the plot is outside ย.9", () => {
    const r = checkDesign(siteContext(plot, { zoneMatch: { status: "outside", parts: [], unmappedM2: 0 } }), stack(core, 2));
    expect(r.status).toBe("fails");
    expect(r.checks.map((c) => c.id)).toEqual(["zoning"]);
  });
});
