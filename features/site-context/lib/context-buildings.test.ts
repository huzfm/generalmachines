import { describe, expect, it } from "vitest";
import { DEFAULT_HEIGHT_M, LEVEL_HEIGHT_M, parseBuildings } from "./context-buildings";

const way = (id: number, tags: Record<string, string>) => ({
  type: "way" as const,
  id,
  tags,
  geometry: [
    { lat: 13.78, lon: 100.54 },
    { lat: 13.78, lon: 100.5401 },
    { lat: 13.7801, lon: 100.5401 },
    { lat: 13.78, lon: 100.54 },
  ],
});

describe("OSM context buildings", () => {
  const fc = parseBuildings([
    way(1, { building: "yes", height: "42.5" }),
    way(2, { building: "yes", "building:levels": "8" }),
    way(3, { building: "yes" }),
    way(4, { building: "yes", height: "nonsense", "building:levels": "2" }),
  ]);
  const byId = Object.fromEntries(fc.features.map((f) => [f.properties.osmId, f.properties]));

  it("labels where each height comes from", () => {
    expect(byId["way/1"]).toMatchObject({ heightM: 42.5, heightSource: "recorded" });
    expect(byId["way/2"]).toMatchObject({ heightM: 8 * LEVEL_HEIGHT_M, heightSource: "levels" });
    expect(byId["way/3"]).toMatchObject({ heightM: DEFAULT_HEIGHT_M, heightSource: "default" });
    expect(byId["way/4"]).toMatchObject({ heightM: 2 * LEVEL_HEIGHT_M, heightSource: "levels" });
  });

  it("keeps the mapped footprint exactly, as [lng, lat]", () => {
    expect(fc.features[0].geometry.coordinates[0][1]).toEqual([100.5401, 13.78]);
  });

  it("skips elements without usable geometry", () => {
    expect(parseBuildings([{ type: "way", id: 9, tags: {}, geometry: [{ lat: 1, lon: 1 }] }]).features).toHaveLength(0);
  });
});
