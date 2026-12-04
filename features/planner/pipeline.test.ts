import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { computeEnvelope } from "@/features/envelope/lib/compute-envelope";
import { deriveDesigns, deriveSite } from "@/features/planner/derive";
import { EXAMPLE_SITE, SOI_ARI_SITE } from "@/features/plot/lib/example-site";
import { measurePlot } from "@/features/plot/lib/measure";
import { validatePlot } from "@/features/plot/lib/validate";
import { evaluateSite } from "@/features/regulations/engine/evaluate-site";
import { nearestStation } from "@/features/site-context/lib/stations";
import { buildZoneIndex, matchPlotToZones, type ZoneCollection } from "@/features/zoning/lib/zone-index";

// End-to-end on the shipped datasets (not mocks): the example site must resolve to ย.9.
const read = (f: string) => JSON.parse(readFileSync(join(process.cwd(), "public/data", f), "utf8"));

describe("example site pipeline", () => {
  const zones = read("bkk-zoning-2556.geojson") as ZoneCollection;
  const stationsFc = read("bkk-rail-stations.geojson") as {
    features: { properties: { name: string | null; network: string | null }; geometry: { coordinates: [number, number] } }[];
  };
  const stations = stationsFc.features.map((f) => ({ name: f.properties.name, network: f.properties.network, position: f.geometry.coordinates }));
  const m = measurePlot(SOI_ARI_SITE.plot);

  it("is a valid plot wholly inside ย.9 near a station", () => {
    expect(validatePlot(SOI_ARI_SITE.plot, m.local).valid).toBe(true);
    const match = matchPlotToZones(buildZoneIndex(zones), m.vertices, m.local, m.projection);
    expect(match.status).toBe("inside");
    expect(match.parts[0].zone).toBe("ย.9");
    const near = nearestStation(stations, m.local, m.projection);
    expect(near).not.toBeNull();
    expect(near!.distanceM).toBeLessThan(1500);
  });

  it("produces rules and a non-empty envelope", () => {
    const zoneMatch = matchPlotToZones(buildZoneIndex(zones), m.vertices, m.local, m.projection);
    const ev = evaluateSite({
      plotAreaM2: m.areaM2,
      edgeCount: m.edges.length,
      roadEdgeIndex: SOI_ARI_SITE.roadEdgeIndex,
      roadFrontageM: m.edges[SOI_ARI_SITE.roadEdgeIndex].lengthM,
      roadWidthM: SOI_ARI_SITE.roadWidthM,
      buildingType: "condo",
      zoneMatch,
      nearestStationM: 600,
    });
    expect(ev.blocking).toEqual([]);
    expect(ev.intensity!.maxGfaM2).toBeCloseTo(m.areaM2 * 7, 0);
    const low = ev.scenarios.find((s) => s.id === "low-rise")!;
    expect(low.available).toBe(true);
    const env = computeEnvelope(m.local, low);
    expect(env.footprintAreaM2).toBeGreaterThan(0);
    expect(env.footprintAreaM2).toBeLessThan(m.areaM2);
    // 8 m soi is below the 10 m access road high-rises need.
    expect(ev.scenarios.find((s) => s.id === "high-rise")!.available).toBe(false);
  });
});

describe("the example site (Ekkamai): a large plot on a main road", () => {
  const zones = read("bkk-zoning-2556.geojson") as ZoneCollection;
  const m = measurePlot(EXAMPLE_SITE.plot);
  const zoneMatch = matchPlotToZones(buildZoneIndex(zones), m.vertices, m.local, m.projection);

  it("is a valid plot of over 4,000 m² wholly inside ย.9", () => {
    expect(validatePlot(EXAMPLE_SITE.plot, m.local).valid).toBe(true);
    expect(m.areaM2).toBeGreaterThan(4000);
    expect(zoneMatch.status).toBe("inside");
    expect(zoneMatch.parts[0].zone).toBe("ย.9");
  });

  it("allows a high-rise, and the compact concept becomes one; the wide concept stays low", () => {
    const site = deriveSite(
      { plot: EXAMPLE_SITE.plot, roadEdgeIndex: EXAMPLE_SITE.roadEdgeIndex, roadWidthM: EXAMPLE_SITE.roadWidthM, buildingType: "condo" },
      { zoneMatch, nearestStationM: null },
    );
    expect(site.evaluation!.scenarios.find((s) => s.id === "high-rise")!.available).toBe(true);
    const [a, b] = deriveDesigns(site, 3.2)!.designs;
    expect(a.metrics!.heightM).toBeGreaterThan(80);
    expect(a.report!.checks.filter((c) => c.status === "fail")).toEqual([]);
    expect(b.metrics!.heightM).toBeLessThan(23);
    expect(b.report!.checks.filter((c) => c.status === "fail")).toEqual([]);
  });
});
