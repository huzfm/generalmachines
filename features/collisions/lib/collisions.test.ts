import { describe, expect, it } from "vitest";
import { checkDesign } from "@/features/compliance/check-design";
import { generateDesigns } from "@/features/designs/lib/generate";
import { rect, siteContext, stack } from "@/features/designs/lib/fixtures";
import { deriveSite } from "@/features/planner/derive";
import { createLocalProjection } from "@/lib/geo/local-projection";
import { areaOutside, totalArea } from "@/lib/geo/polygons";
import type { LngLat, LngLatRing, Ring2, Vec2 } from "@/types/geo";
import { collectTileRestrictions } from "./collect";
import {
  analyseCollisions,
  COLLISION_RULE_ID,
  lineRestriction,
  polygonRestriction,
  type MappedRestriction,
  type RestrictionSources,
} from "./collisions";
import { collisionKeepOut, restrictionContext } from "./keep-out";

// A 60 × 50 m plot in local metres, its lng/lat ring, and helpers to place mapped features around it.
const proj = createLocalProjection([100.5876, 13.7354]);
const plotLocal = rect(60, 50);
const toLL = (r: Ring2): LngLat[] => [...r, r[0]].map((p) => proj.toLngLat(p));
const plotLL = toLL(plotLocal) as LngLatRing;
const building = (id: string, r: Ring2, extra: Partial<MappedRestriction> = {}) => polygonRestriction(id, "building", `Building ${id}`, [toLL(r)], extra)!;
const sources = (buildings: MappedRestriction[], tiles: MappedRestriction[] = []): RestrictionSources => ({
  buildings: { status: "ready", items: buildings, origin: "test" },
  tiles: { status: "ready", items: tiles },
});
const line = (pts: Vec2[]) => pts.map((p) => proj.toLngLat(p));

describe("collision analysis (Turf, lng/lat)", () => {
  it("finds an existing building on the plot and keeps it clear, with a geodesic area close to the local one", () => {
    const a = analyseCollisions(plotLL, sources([building("1", rect(10, 8, 20, 20))]));
    expect(a.items).toHaveLength(1);
    expect(a.items[0]).toMatchObject({ kind: "building", treatment: "keep-out" });
    expect(a.items[0].areaM2).toBeGreaterThan(80 * 0.99);
    expect(a.items[0].areaM2).toBeLessThan(80 * 1.01);
    expect(a.zones.map((z) => z.kind)).toEqual(["building"]);
  });

  it("ignores buildings off the plot (bounding-box prefilter, then the exact test)", () => {
    const a = analyseCollisions(plotLL, sources([building("far", rect(10, 10, 200, 200)), building("near", rect(10, 10, 61, 10))]));
    expect(a.items).toEqual([]);
  });

  it("allows an existing building only when it is explicitly marked for demolition / redevelopment", () => {
    const b = [building("1", rect(10, 8, 20, 20)), building("2", rect(10, 8, 40, 5))];
    const one = analyseCollisions(plotLL, sources(b), { all: false, ids: ["1"] });
    expect(one.items.find((i) => i.id === "1")!.treatment).toBe("demolish");
    expect(one.items.find((i) => i.id === "2")!.treatment).toBe("keep-out");
    expect(one.zones[0].areaM2).toBeCloseTo(80, -1);
    const all = analyseCollisions(plotLL, sources(b), { all: true, ids: [] });
    expect(all.items.every((i) => i.treatment === "demolish")).toBe(true);
    expect(all.zones).toEqual([]);
  });

  it("reports a sliver along the boundary as advisory, not as a keep-out", () => {
    // A neighbour's building whose mapped outline crosses the boundary by 0.3 m.
    const a = analyseCollisions(plotLL, sources([building("n", rect(10, 10, 20, 49.7))]));
    expect(a.items[0].treatment).toBe("advisory");
    expect(a.zones).toEqual([]);
  });

  it("merges a building part into its building outline", () => {
    const a = analyseCollisions(plotLL, sources([building("o", rect(20, 20, 10, 10)), building("p", rect(5, 5, 15, 15), { part: true })]));
    expect(a.items.map((i) => i.id)).toEqual(["o"]);
  });

  it("finds a canal through the plot (centreline buffered by its assumed width)", () => {
    const canal = lineRestriction("w", "water", "Canal", line([{ x: 30, y: -20 }, { x: 30, y: 80 }]), 12)!;
    const a = analyseCollisions(plotLL, sources([], [canal]));
    expect(a.zones[0].kind).toBe("water");
    expect(a.zones[0].areaM2).toBeCloseTo(12 * 50, -1);
  });

  it("treats a pond as advisory and reports sources that are still loading", () => {
    const pond = polygonRestriction("p", "water", "Pond", [toLL(rect(5, 5, 5, 5))], { advisory: true })!;
    const a = analyseCollisions(plotLL, { buildings: { status: "loading", items: [], origin: "" }, tiles: { status: "ready", items: [pond] } });
    expect(a.items[0].treatment).toBe("advisory");
    expect(a.status.buildings).toBe("loading");
  });
});

describe("collisions in the pipeline, the generator and the checker", () => {
  const onPlot = building("1", rect(20, 20, 20, 15)); // a 20 × 20 m building in the middle of the plot
  const ctxBase = siteContext(plotLocal, { roadWidthM: 20 });
  const analysis = analyseCollisions(plotLL, sources([onPlot]));
  const restrictions = restrictionContext(analysis, proj)!;
  const keep = restrictions.zones.flatMap((z) => z.polygons);

  it("converts the keep-out to local metres under its own rule id", () => {
    expect(collisionKeepOut(restrictions).map((k) => k.ruleId)).toEqual([COLLISION_RULE_ID.building]);
    expect(totalArea(keep)).toBeCloseTo(400, -1);
  });

  it("removes the building from the site envelope (deriveSite), and restores it when marked for demolition", () => {
    const inputs = { plot: plotLL, roadEdgeIndex: 0, roadWidthM: 20, buildingType: "condo" as const };
    const context = { zoneMatch: ctxBase.site.zoneMatch, nearestStationM: null, restrictions: sources([onPlot]) };
    const kept = deriveSite(inputs, context);
    const gone = deriveSite({ ...inputs, demolition: { all: false, ids: ["1"] } }, context);
    expect(kept.keepOut.map((k) => k.ruleId)).toContain(COLLISION_RULE_ID.building);
    expect(gone.keepOut.map((k) => k.ruleId)).not.toContain(COLLISION_RULE_ID.building);
    const a = kept.envelopes["low-rise"]!.footprintAreaM2;
    const b = gone.envelopes["low-rise"]!.footprintAreaM2;
    expect(b - a).toBeGreaterThan(300);
  });

  it("generates designs that keep off it and pass the independent collision check", () => {
    const set = generateDesigns({ ...ctxBase, restrictions });
    expect(set.designs.some((d) => d.feasible)).toBe(true);
    for (const d of set.designs.filter((x) => x.feasible)) {
      for (const f of d.geometry.floors) expect(totalArea(f.footprints) - areaOutside(f.footprints, keep)).toBeLessThan(0.05);
      expect(d.report!.checks.find((c) => c.id === "collision-clear")!.status).toBe("pass");
    }
  });

  it("fails a building placed on it, naming the floors", () => {
    const report = checkDesign({ ...ctxBase, restrictions }, stack(rect(20, 20, 25, 20), 2));
    const c = report.checks.find((x) => x.id === "collision-clear")!;
    expect(c.status).toBe("fail");
    expect(c.floors).toEqual([0, 1]);
    expect(report.status).toBe("fails");
  });

  it("cannot confirm the check while a map source is missing", () => {
    const partial = restrictionContext(analyseCollisions(plotLL, { ...sources([]), tiles: { status: "loading", items: [] } }), proj)!;
    const c = checkDesign({ ...ctxBase, restrictions: partial }, stack(rect(10, 10, 25, 20), 2)).checks.find((x) => x.id === "collision-clear")!;
    expect(c.status).toBe("unknown");
  });

  it("blocks design generation on a plot covered by mapped water", () => {
    const lake = polygonRestriction("l", "water", "Lake", [toLL(rect(100, 100, -20, -20))])!;
    const covered = restrictionContext(analyseCollisions(plotLL, sources([], [lake])), proj)!;
    const set = generateDesigns({ ...ctxBase, restrictions: covered });
    expect(set.designs).toEqual([]);
    expect(set.blocked[0]).toMatch(/covered by mapped restrictions/);
  });
});

describe("collecting restrictions from vector tiles", () => {
  const sq = (x: number, y: number, s: number) => [toLL(rect(s, s, x, y))];
  const f = (type: string, coordinates: unknown, props: Record<string, unknown>) => ({ properties: props, geometry: { type, coordinates } });
  const bbox: [number, number, number, number] = [100.585, 13.734, 100.59, 13.737];

  it("merges a water body repeated in neighbouring tiles, ignores pools, rail tunnels and other land use", () => {
    const layers: Record<string, ReturnType<typeof f>[]> = {
      water: [f("Polygon", sq(0, 0, 20), { class: "river" }), f("Polygon", sq(10, 0, 20), { class: "river" }), f("Polygon", sq(5, 5, 3), { class: "swimming_pool" })],
      waterway: [],
      transportation: [f("LineString", line([{ x: 0, y: 0 }, { x: 50, y: 0 }]), { class: "transit", brunnel: "tunnel" })],
      landuse: [f("Polygon", sq(0, 0, 10), { class: "residential" }), f("Polygon", sq(0, 0, 10), { class: "military" })],
    };
    const rs = collectTileRestrictions((l) => layers[l] ?? [], bbox);
    expect(rs.map((r) => r.kind).sort()).toEqual(["restricted", "water"]);
    const water = rs.find((r) => r.kind === "water")!;
    const a = analyseCollisions(plotLL, sources([], [water]));
    expect(a.zones[0].areaM2).toBeCloseTo(30 * 20, -1);
  });
});
