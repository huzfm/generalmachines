import { describe, expect, it } from "vitest";
import { checkDesign } from "@/features/compliance/check-design";
import { computeEnvelope } from "@/features/envelope/lib/compute-envelope";
import { MassingModel } from "@/features/envelope/lib/massing";
import { generateDesigns } from "@/features/designs/lib/generate";
import { rect, siteContext, stack } from "@/features/designs/lib/fixtures";
import { createLocalProjection } from "@/lib/geo/local-projection";
import { areaOutside, totalArea } from "@/lib/geo/polygons";
import type { Vec2 } from "@/types/geo";
import { collectRoads } from "./collect";
import { ROAD_SURFACE_RULE_ID, ROAD_SURFACE_SETBACK_RULE_ID, mappedRoadKeepOut } from "./keep-out";
import { ROAD_CLASS_WIDTH_M, analyseRoads, corridor, type MappedRoad } from "./roads";

// A 60 × 50 m plot; edge 0 (y = 0) faces the road, the plot lies to the north.
const plot = rect(60, 50);
const proj = createLocalProjection([100.5876, 13.7354]);
const road = (cls: string, pts: Vec2[], extra: Partial<MappedRoad> = {}): MappedRoad => ({
  id: `r-${cls}-${pts[0].x}-${pts[0].y}`,
  cls,
  name: null,
  brunnel: null,
  line: pts.map((p) => proj.toLngLat(p)),
  ...extra,
});

describe("road corridors", () => {
  it("are the centreline ± half the width, with flat ends", () => {
    const c = corridor([{ x: 0, y: 0 }, { x: 100, y: 0 }], 4);
    expect(totalArea(c)).toBeCloseTo(800, 0);
  });
});

describe("road-overlap analysis", () => {
  it("finds nothing when the plot's road edge is the road boundary", () => {
    // Centreline 10 m south of the edge, 20 m right-of-way entered: the boundary is exactly the edge.
    const a = analyseRoads(plot, proj, [road("secondary", [{ x: -100, y: -10 }, { x: 160, y: -10 }])], 0, 20);
    expect(a.overlaps).toEqual([]);
    expect(a.verified).toEqual([]);
    expect(a.roads[0]).toMatchObject({ facing: true, road: { widthM: 20, widthSource: "entered" } });
  });

  it("warns, without removing anything, when the entered right-of-way reaches into the plot (edge drawn inside the road)", () => {
    // Centreline only 4 m outside the edge: a 20 m road's boundary is 6 m inside the plot.
    const a = analyseRoads(plot, proj, [road("secondary", [{ x: -100, y: -4 }, { x: 160, y: -4 }])], 0, 20);
    expect(a.overlaps).toHaveLength(1);
    expect(a.overlaps[0]).toMatchObject({ kind: "estimated", facing: true });
    expect(a.overlaps[0].depthM).toBeCloseTo(6, 1);
    expect(a.overlaps[0].areaM2).toBeCloseTo(60 * 6, -1);
    expect(a.verified).toEqual([]);
  });

  it("verifies a mapped road that runs through the plot, at its class width when it is not the road faced", () => {
    const a = analyseRoads(plot, proj, [road("minor", [{ x: 30, y: -30 }, { x: 30, y: 90 }])], 0, 20);
    expect(a.verified).toHaveLength(1);
    expect(a.overlaps[0]).toMatchObject({ kind: "verified", facing: false, road: { widthM: ROAD_CLASS_WIDTH_M.minor, widthSource: "estimated" } });
    expect(a.overlaps[0].areaM2).toBeCloseTo(ROAD_CLASS_WIDTH_M.minor * 50, -1);
  });

  it("ignores service roads, paths and tunnels", () => {
    const through = [{ x: 30, y: -30 }, { x: 30, y: 90 }];
    const a = analyseRoads(plot, proj, [road("service", through), road("path", through), road("primary", through, { brunnel: "tunnel" })], 0, 20);
    expect(a.roads).toEqual([]);
  });
});

describe("a verified road through the plot is removed from the buildable space", () => {
  const ctx = siteContext(plot, { roadWidthM: 20 });
  const a = analyseRoads(plot, proj, [road("minor", [{ x: 30, y: -30 }, { x: 30, y: 90 }])], 0, 20);

  it("as the road itself plus its ข้อ 50 setback (8 m road < 10 m: 6 m from the centreline)", () => {
    const keep = mappedRoadKeepOut(plot, a.verified, ctx.evaluation, true);
    expect(keep.map((k) => k.ruleId)).toEqual([ROAD_SURFACE_RULE_ID, ROAD_SURFACE_SETBACK_RULE_ID]);
    // 6 m each side of the centreline across the 50 m depth: 12 × 50 m.
    expect(totalArea(keep.flatMap((k) => k.polygons))).toBeCloseTo(12 * 50, -1);
    const scenario = ctx.evaluation.scenarios.find((s) => s.id === "low-rise")!;
    const plain = computeEnvelope(plot, scenario);
    const cut = computeEnvelope(plot, scenario, keep);
    expect(plain.footprintAreaM2 - cut.footprintAreaM2).toBeGreaterThan(400);
    expect(cut.footprints.length).toBe(2); // the road splits the plot
    expect(cut.byRule.map((r) => r.ruleId)).toContain(ROAD_SURFACE_RULE_ID);
  });

  it("generated designs keep off it and pass the independent road check", () => {
    const set = generateDesigns({ ...ctx, roads: a.verified });
    const keep = mappedRoadKeepOut(plot, a.verified, ctx.evaluation, true).flatMap((k) => k.polygons);
    for (const d of set.designs.filter((x) => x.feasible)) {
      for (const f of d.geometry.floors) expect(totalArea(f.footprints) - areaOutside(f.footprints, keep)).toBeLessThan(0.05);
      expect(d.report!.checks.find((c) => c.id === "road-clear")!.status).toBe("pass");
    }
  });

  it("the checker fails a building placed on the road", () => {
    const onRoad = stack(rect(30, 20, 15, 15), 3);
    const report = checkDesign({ ...ctx, roads: a.verified }, onRoad);
    const c = report.checks.find((x) => x.id === "road-clear")!;
    expect(c.status).toBe("fail");
    expect(c.floors).toEqual([0, 1, 2]);
    // Without a mapped road through the plot, the check does not apply.
    expect(checkDesign(ctx, onRoad).checks.find((x) => x.id === "road-clear")!.status).toBe("not-applicable");
  });

  it("the massing model applies it at every height", () => {
    const scenario = ctx.evaluation.scenarios.find((s) => s.id === "low-rise")!;
    const keep = mappedRoadKeepOut(plot, a.verified, ctx.evaluation, true).flatMap((k) => k.polygons);
    const m = new MassingModel(plot, scenario, keep);
    for (const s of m.envelope().sections) expect(totalArea(s.footprints) - areaOutside(s.footprints, keep)).toBeLessThan(0.05);
  });
});

describe("collecting roads from vector tiles", () => {
  it("merges the same road repeated in neighbouring tiles, and names it", () => {
    const seg = (a: [number, number], b: [number, number]) => [a, b] as [number, number][];
    const line = (coords: [number, number][], props: Record<string, unknown>) => ({ properties: props, geometry: { type: "LineString", coordinates: coords } });
    const A: [number, number] = [100.5870, 13.7350];
    const B: [number, number] = [100.5875, 13.7350];
    const C: [number, number] = [100.5880, 13.7350];
    const transport = [
      line([A, B, C], { class: "secondary" }),
      line(seg(C, B), { class: "secondary" }), // the same stretch again, from the next tile, reversed
      line(seg([100.5875, 13.734], [100.5875, 13.736]), { class: "service" }), // not a public road
    ];
    const names = [line([A, C], { class: "secondary", name: "ถนนเอกมัย", "name:en": "Ekkamai Road" })];
    const roads = collectRoads(transport, names, [100.586, 13.733, 100.589, 13.737]);
    expect(roads).toHaveLength(1);
    expect(roads[0]).toMatchObject({ cls: "secondary", name: "Ekkamai Road" });
    expect(roads[0].line).toHaveLength(3);
  });
});
