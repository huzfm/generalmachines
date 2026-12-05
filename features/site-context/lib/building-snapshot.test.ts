import { afterEach, describe, expect, it, vi } from "vitest";
import {
  decodeTile,
  loadContextBuildings,
  resetSnapshotCache,
  tilesForCircle,
  treesWithinRadius,
  withinRadius,
  type SnapshotIndex,
  type SnapshotTile,
} from "./building-snapshot";
import { parseBuildings, parseColour, parseTrees, resetEndpointOrder } from "./context-buildings";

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
  v: 2,
  origin: ORIGIN,
  osmBase: "2026-07-28T00:00:00Z",
  w: [
    [11, { building: "apartments", height: "120", name: "Tower", "building:colour": "#B0C4DE" }, encode(square(100.5876, 13.7354), ORIGIN)],
    [12, { building: "yes", "building:levels": "8", min_height: "3" }, encode(square(100.588, 13.7356), ORIGIN)],
    [13, { building: "yes" }, encode(square(100.5899, 13.7399), ORIGIN)], // ~550 m away
  ],
  r: [],
  n: [
    [21, { natural: "tree", diameter_crown: "9" }, 5100, 5400],
    [22, { natural: "tree" }, 9900, 9900], // ~550 m away
  ],
};

describe("OSM building snapshot", () => {
  it("decodes footprints to within 1e-6° and keeps the OSM height tags", () => {
    const ways = decodeTile(tile, Q);
    expect(ways[0].type === "way" && ways[0].geometry![2]).toEqual({ lon: 100.5878, lat: 13.7356 });
    const byId = Object.fromEntries(parseBuildings(ways).features.map((f) => [f.properties.osmId, f.properties]));
    expect(byId["way/11"]).toMatchObject({ heightM: 120, heightSource: "recorded", name: "Tower", colour: "#b0c4de", part: false });
    expect(byId["way/12"]).toMatchObject({ heightM: 24, heightSource: "levels", minHeightM: 3, levels: 8, colour: null });
    expect(byId["way/13"]).toMatchObject({ heightSource: "default" });
  });

  it("finds the tiles a circle touches, across tile edges", () => {
    expect(tilesForCircle([100.585, 13.735], 350, 0.01)).toEqual(["10058_1373"]);
    expect(tilesForCircle([100.5899, 13.7399], 350, 0.01).sort()).toEqual(["10058_1373", "10058_1374", "10059_1373", "10059_1374"]);
  });

  it("keeps only buildings within the radius", () => {
    const fc = withinRadius(parseBuildings(decodeTile(tile, Q)), [100.585, 13.735], 350);
    expect(fc.features.map((f) => f.properties.osmId)).toEqual(["way/11", "way/12"]);
    expect(treesWithinRadius(parseTrees(decodeTile(tile, Q)), [100.585, 13.735], 350).features.map((f) => f.properties)).toEqual([
      { osmId: "node/21", crownM: 9, crownSource: "recorded" },
    ]);
  });

  it("assembles multipolygon buildings from their member lines, with courtyards as holes", () => {
    const o = square(100.5850, 13.7350, 0.001);
    const i = square(100.5853, 13.7353, 0.0004);
    const rel: SnapshotTile = {
      ...tile,
      w: [],
      n: [],
      // The outer ring is split into two member ways, one stored backwards.
      r: [[31, { building: "retail", height: "20" }, [["o", encode(o.slice(0, 3), ORIGIN)], ["o", encode(o.slice(2).reverse(), ORIGIN)], ["i", encode(i, ORIGIN)]]]],
    };
    const [f] = parseBuildings(decodeTile(rel, Q)).features;
    expect(f.properties).toMatchObject({ osmId: "relation/31", heightM: 20 });
    expect(f.geometry.coordinates).toHaveLength(2);
    expect(f.geometry.coordinates[0]).toHaveLength(5);
  });

  it("draws building parts instead of the outline that contains them", () => {
    const outline = square(100.5850, 13.7350, 0.001);
    const podium = square(100.5850, 13.7350, 0.001);
    const tower = square(100.5853, 13.7353, 0.0004);
    const t: SnapshotTile = {
      ...tile,
      n: [],
      w: [
        [41, { building: "yes", height: "90" }, encode(outline, ORIGIN)],
        [42, { "building:part": "yes", height: "12" }, encode(podium, ORIGIN)],
        [43, { "building:part": "yes", height: "90", min_height: "12" }, encode(tower, ORIGIN)],
      ],
    };
    const ids = parseBuildings(decodeTile(t, Q)).features.map((f) => [f.properties.osmId, f.properties.part, f.properties.minHeightM]);
    expect(ids).toEqual([["way/42", true, 0], ["way/43", true, 12]]);
  });

  it("accepts only colours the map can draw", () => {
    expect(parseColour("#ABC")).toBe("#abc");
    expect(parseColour("white")).toBe("white");
    expect(parseColour("light brownish")).toBeNull();
    expect(parseColour(undefined)).toBeNull();
  });
});

describe("loadContextBuildings: snapshot first, Overpass only outside it", () => {
  const index: SnapshotIndex = {
    v: 2,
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
    const { buildings, trees, source } = await loadContextBuildings([100.585, 13.735], 350, new AbortController().signal);
    expect(source).toEqual({ kind: "snapshot", osmBase: "2026-07-28T00:00:00Z" });
    expect(buildings.features).toHaveLength(2);
    expect(trees.features).toHaveLength(1);
    expect(fetch.mock.calls.some(([u]) => /overpass/.test(u))).toBe(false);
  });

  it("asks Overpass live where the snapshot does not reach", async () => {
    const live = { type: "way", id: 99, tags: { height: "9" }, geometry: square(100.4, 13.9).map(([lon, lat]) => ({ lon, lat })) };
    const fetch = vi.fn((url: string) => Promise.resolve(url.endsWith("index.json") ? json(index) : /overpass/.test(url) ? json({ elements: [live] }) : new Response("", { status: 404 })));
    vi.stubGlobal("fetch", fetch);
    const { buildings, source } = await loadContextBuildings([100.4, 13.9], 350, new AbortController().signal);
    expect(source.kind).toBe("live");
    expect(buildings.features[0].properties.osmId).toBe("way/99");
  });

  it("falls back to Overpass if a snapshot tile cannot be read", async () => {
    const live = { type: "way", id: 7, tags: {}, geometry: square(100.5876, 13.7354).map(([lon, lat]) => ({ lon, lat })) };
    vi.stubGlobal("fetch", vi.fn((url: string) => Promise.resolve(url.endsWith("index.json") ? json(index) : /overpass/.test(url) ? json({ elements: [live] }) : new Response("", { status: 500 }))));
    const { source } = await loadContextBuildings([100.585, 13.735], 350, new AbortController().signal);
    expect(source.kind).toBe("live");
  });
});
