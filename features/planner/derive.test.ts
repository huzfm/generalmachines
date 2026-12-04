import { beforeEach, describe, expect, it } from "vitest";
import { EXAMPLE_SITE } from "@/features/plot/lib/example-site";
import { usePlannerStore } from "@/store/planner-store";
import type { LngLatRing } from "@/types/geo";
import { deriveMassing, deriveSite, type SiteContext } from "./derive";

// Reactive recalculation: the derivation is a pure function of the store's
// inputs, so changing any input in the store changes every derived output.
const context: SiteContext = {
  zoneMatch: { status: "inside", parts: [{ zone: "ย.9", areaM2: 1, share: 1 }], unmappedM2: 0 },
  nearestStationM: 600,
};

function recompute() {
  const s = usePlannerStore.getState();
  const site = deriveSite({ plot: s.plot, roadEdgeIndex: s.roadEdgeIndex, roadWidthM: s.roadWidthM, buildingType: s.buildingType }, context);
  return { site, massing: deriveMassing(site, s.scenarioId, s.floorHeightM) };
}

describe("reactive recalculation", () => {
  beforeEach(() => {
    const s = usePlannerStore.getState();
    s.setPlot(EXAMPLE_SITE.plot);
    s.setRoadEdgeIndex(0);
    s.setRoadWidthM(12);
    s.setBuildingType("condo");
    s.setScenarioId("high-rise");
    s.setFloorHeightM(3.2);
  });

  it("produces measurements, rules, envelope and floors for the example site", () => {
    const { site, massing } = recompute();
    expect(site.measurements!.areaM2).toBeGreaterThan(2000);
    expect(site.evaluation!.cards.length).toBeGreaterThan(5);
    expect(massing!.envelope.empty).toBe(false);
    expect(massing!.floors.floors.length).toBeGreaterThan(0);
  });

  it("road width changes the sky plane and the envelope", () => {
    const before = recompute().massing!;
    usePlannerStore.getState().setRoadWidthM(20);
    const after = recompute().massing!;
    expect(after.envelope.topM).toBeGreaterThan(before.envelope.topM);
  });

  it("road edge changes setbacks, the footprint and the sky plane", () => {
    // On a 4 m road the road edge needs 4 m (6 m from the centreline) vs 2 m elsewhere.
    usePlannerStore.getState().setScenarioId("low-rise");
    usePlannerStore.getState().setRoadWidthM(4);
    const before = recompute();
    usePlannerStore.getState().setRoadEdgeIndex(2);
    const after = recompute();
    const road = (r: typeof before) => r.site.evaluation!.scenarios[0].edgeSetbacks.find((e) => e.role === "road")!;
    expect(road(before).edgeIndex).toBe(0);
    expect(road(after).edgeIndex).toBe(2);
    expect(after.site.envelopes["low-rise"]!.footprintAreaM2).not.toBeCloseTo(before.site.envelopes["low-rise"]!.footprintAreaM2, 1);
    expect(after.massing!.envelope.sections).not.toEqual(before.massing!.envelope.sections);
  });

  it("moving a vertex updates area and massing", () => {
    const before = recompute();
    const moved: LngLatRing = EXAMPLE_SITE.plot.map((p) => [...p] as [number, number]);
    moved[2] = [moved[2][0] + 0.0001, moved[2][1] + 0.0001];
    usePlannerStore.getState().setPlot(moved);
    const after = recompute();
    expect(after.site.measurements!.areaM2).toBeGreaterThan(before.site.measurements!.areaM2);
    expect(after.massing!.floors.theoreticalGfaM2).not.toBeCloseTo(before.massing!.floors.theoreticalGfaM2, 0);
  });

  it("floor height re-slices floors without changing the envelope", () => {
    const before = recompute().massing!;
    usePlannerStore.getState().setFloorHeightM(4);
    const after = recompute().massing!;
    expect(after.envelope.topM).toBe(before.envelope.topM);
    expect(after.floors.floors.length).toBeLessThan(before.floors.floors.length);
  });

  it("an unavailable regime or unsupported type yields no massing", () => {
    usePlannerStore.getState().setRoadWidthM(6); // high-rise needs a 10 m road
    expect(recompute().massing).toBeNull();
    usePlannerStore.getState().setRoadWidthM(12);
    usePlannerStore.getState().setBuildingType("townhouse");
    expect(recompute().massing).toBeNull();
  });

  it("clearing the plot clears everything", () => {
    usePlannerStore.getState().setPlot(null);
    const { site, massing } = recompute();
    expect(site.measurements).toBeNull();
    expect(massing).toBeNull();
  });
});
