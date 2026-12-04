import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_HEIGHT_M, ENDPOINT_TIMEOUT_MS, LEVEL_HEIGHT_M, fetchContextBuildings, parseBuildings } from "./context-buildings";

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

describe("fetchContextBuildings: unreliable Overpass servers", () => {
  const way = { type: "way", id: 1, tags: { height: "30" }, geometry: [0, 1, 2, 0].map((i) => ({ lat: 13.7 + (i === 2 ? 0.0001 : 0), lon: 100.5 + (i === 1 || i === 2 ? 0.0001 : 0) })) };
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  afterEach(() => vi.unstubAllGlobals());

  it("treats an empty result (an overloaded server's remark) as a failure and tries the next server", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(json({ elements: [], remark: "runtime error: timeout" })).mockResolvedValueOnce(json({ elements: [way] }));
    vi.stubGlobal("fetch", fetch);
    const fc = await fetchContextBuildings([100.5, 13.7], 300, new AbortController().signal);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fc.features).toHaveLength(1);
  });

  it("reports the reason when every server comes back empty", async () => {
    vi.stubGlobal("fetch", vi.fn(() => Promise.resolve(json({ elements: [] }))));
    await expect(fetchContextBuildings([100.5, 13.7], 300, new AbortController().signal)).rejects.toThrow(/returned no buildings/);
  });

  it("gives each server a time limit, so a request that never answers does not hang", async () => {
    vi.useFakeTimers();
    const hang = vi.fn((_: string, init: RequestInit) => new Promise((_res, rej) => init.signal!.addEventListener("abort", () => rej(init.signal!.reason))));
    vi.stubGlobal("fetch", hang);
    const p = fetchContextBuildings([100.5, 13.7], 300, new AbortController().signal);
    const caught = expect(p).rejects.toThrow(/did not answer/);
    await vi.advanceTimersByTimeAsync(ENDPOINT_TIMEOUT_MS * 2 + 10);
    await caught;
    expect(hang).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});
