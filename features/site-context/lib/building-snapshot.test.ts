import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeTile,
  loadContextBuildings,
  resetSnapshotCache,
  tilesForCircle,
  withinRadius,
  type SnapshotIndex,
  type SnapshotTile,
} from "./building-snapshot";
import { parseBuildings, resetEndpointOrder } from "./context-buildings";

const Q = 1e-6;
/** Encode a ring the way scripts/data/fetch-context-buildings.mjs does. */
const encode = (ring: [number, number][], [x0, y0]: [number, number]) => {
  const out: number[] = [];
  let px = 0;
  let py = 0;
  for (const [lng, lat] of ring) {
    const x = Math.round((lng - x0) / Q);
    const y = Math.round((lat - y0) / Q);
    out.push(x - px, y - py);
    px = x;
    py = y;
  }
  return out;
};
const square = (lng: number, lat: number, d = 0.0002): [number, number][] => [
  [lng, lat],
  [lng + d, lat],
  [lng + d, lat + d],
  [lng, lat + d],
  [lng, lat],
];

const ORIGIN: [number, number] = [100.58, 13.73];
const tile: SnapshotTile = {
  v: 1,
  origin: ORIGIN,
  osmBase: "2026-07-28T00:00:00Z",
  b: [
    [11, "120", null, null, "Tower", encode(square(100.5876, 13.7354), ORIGIN)],
    [12, null, "8", "3", null, encode(square(100.5880, 13.7356), ORIGIN)],
    [13, null, null, null, null, encode(square(100.5899, 13.7399), ORIGIN)], // ~550 m away
  ],
};

describe("OSM building snapshot", () => {
  it("decodes footprints to within 1e-6° and keeps the OSM height tags", () => {
    const ways = decodeTile(tile, Q);
    expect(ways[0].geometry![2]).toEqual({ lon: 100.5878, lat: 13.7356 });
    const byId = Object.fromEntries(parseBuildings(ways).features.map((f) => [f.properties.osmId, f.properties]));
    expect(byId["way/11"]).toMatchObject({ heightM: 120, heightSource: "recorded", name: "Tower" });
    expect(byId["way/12"]).toMatchObject({ heightM: 24, heightSource: "levels", minHeightM: 3 });
    expect(byId["way/13"]).toMatchObject({ heightSource: "default" });
  });

  it("finds the tiles a circle touches, across tile edges", () => {
    expect(tilesForCircle([100.585, 13.735], 350, 0.01)).toEqual(["10058_1373"]);
    expect(tilesForCircle([100.5899, 13.7399], 350, 0.01).sort()).toEqual(["10058_1373", "10058_1374", "10059_1373", "10059_1374"]);
  });

  it("keeps only buildings within the radius", () => {
    const fc = withinRadius(parseBuildings(decodeTile(tile, Q)), [100.585, 13.735], 350);
    expect(fc.features.map((f) => f.properties.osmId)).toEqual(["way/11", "way/12"]);
  });
});

describe("loadContextBuildings: snapshot first, Overpass only outside it", () => {
  const index: SnapshotIndex = {
    v: 1,
    licence: "ODbL",
    tileDeg: 0.01,
    coordQuantumDeg: Q,
    osmBase: "2026-07-28T00:00:00Z",
    retrievedAt: "",
    buildings: 3,
    tiles: ["10058_1373"],
  };
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
  afterEach(() => {
    vi.unstubAllGlobals();
    resetSnapshotCache();
    resetEndpointOrder();
  });

  it("serves a covered site from the snapshot without calling Overpass", async () => {
    const fetch = vi.fn((url: string) => Promise.resolve(url.endsWith("index.json") ? json(index) : url.endsWith("10058_1373.json") ? json(tile) : new Response("", { status: 404 })));
    vi.stubGlobal("fetch", fetch);
    const { fc, source } = await loadContextBuildings([100.585, 13.735], 350, new AbortController().signal);
    expect(source).toEqual({ kind: "snapshot", osmBase: "2026-07-28T00:00:00Z" });
    expect(fc.features).toHaveLength(2);
    expect(fetch.mock.calls.some(([u]) => /overpass/.test(u))).toBe(false);
  });

  it("asks Overpass live where the snapshot does not reach", async () => {
    const live = { type: "way", id: 99, tags: { height: "9" }, geometry: square(100.4, 13.9).map(([lon, lat]) => ({ lon, lat })) };
    const fetch = vi.fn((url: string) => Promise.resolve(url.endsWith("index.json") ? json(index) : /overpass/.test(url) ? json({ elements: [live] }) : new Response("", { status: 404 })));
    vi.stubGlobal("fetch", fetch);
    const { fc, source } = await loadContextBuildings([100.4, 13.9], 350, new AbortController().signal);
    expect(source.kind).toBe("live");
    expect(fc.features[0].properties.osmId).toBe("way/99");
  });

  it("falls back to Overpass if a snapshot tile cannot be read", async () => {
    const live = { type: "way", id: 7, tags: {}, geometry: square(100.5876, 13.7354).map(([lon, lat]) => ({ lon, lat })) };
    vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve(url.endsWith("index.json") ? json(index) : /overpass/.test(url) ? json({ elements: [live] }) : new Response("", { status: 500 }))));
    const { source } = await loadContextBuildings([100.585, 13.735], 350, new AbortController().signal);
    expect(source.kind).toBe("live");
  });
});
