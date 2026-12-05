import type { LngLat } from "@/types/geo";

/**
 * Surrounding buildings from OpenStreetMap via Overpass, with an honest label
 * for where each height came from:
 * - recorded:  an OSM `height` tag
 * - levels:    estimated from `building:levels` × 3 m
 * - default:   no data; drawn at a nominal 6 m so the footprint is visible
 */
export type HeightSource = "recorded" | "levels" | "default";

export const LEVEL_HEIGHT_M = 3;
export const DEFAULT_HEIGHT_M = 6;

export interface ContextBuildingProps {
  osmId: string;
  heightM: number;
  minHeightM: number;
  heightSource: HeightSource;
  name: string | null;
  /** Floor count recorded in OSM (`building:levels`), or null. */
  levels: number | null;
  /** A `building:part` (a volume of a larger building), not a whole building outline. */
  part: boolean;
  /** Facade colour recorded in OSM (`building:colour`), as a CSS colour, or null. */
  colour: string | null;
  /** Facade material recorded in OSM (`building:material`), or null. */
  material: string | null;
}

export interface ContextBuildings {
  type: "FeatureCollection";
  features: {
    type: "Feature";
    properties: ContextBuildingProps;
    /** Outer ring first, then holes (courtyards of multipolygon buildings). */
    geometry: { type: "Polygon"; coordinates: LngLat[][] };
  }[];
}

/** A mapped tree (`natural=tree`). Position is OSM data; the crown size is recorded or assumed. */
export interface ContextTreeProps {
  osmId: string;
  crownM: number;
  crownSource: "recorded" | "assumed";
}
export interface ContextTrees {
  type: "FeatureCollection";
  features: { type: "Feature"; properties: ContextTreeProps; geometry: { type: "Point"; coordinates: LngLat } }[];
}
/** Crown diameter drawn for a mapped tree with no `diameter_crown` tag. */
export const ASSUMED_CROWN_M = 6;

const parseMetres = (v: string | undefined): number | null => {
  if (!v) return null;
  const n = Number.parseFloat(v.replace(",", "."));
  return Number.isFinite(n) && n > 0 && n < 1000 ? n : null;
};

const NAMED_COLOURS = new Set([
  "white", "black", "grey", "gray", "silver", "red", "maroon", "orange", "yellow", "beige", "brown", "tan", "green", "olive",
  "blue", "navy", "teal", "pink", "purple", "ivory", "khaki", "gold", "lightgrey", "lightgray", "darkgrey", "darkgray",
]);
/** A tagged colour MapLibre can draw (#rgb, #rrggbb or a plain colour name), else null. */
export function parseColour(v: string | undefined): string | null {
  if (!v) return null;
  const c = v.trim().toLowerCase();
  if (/^#([0-9a-f]{3}|[0-9a-f]{6})$/.test(c)) return c;
  return NAMED_COLOURS.has(c) ? c : null;
}

type LatLon = { lat: number; lon: number };
export interface OverpassWay {
  type: "way";
  id: number;
  tags?: Record<string, string>;
  geometry?: LatLon[];
}
export interface OverpassRelation {
  type: "relation";
  id: number;
  tags?: Record<string, string>;
  members?: { type: string; role: string; geometry?: LatLon[] }[];
}
export interface OverpassNode {
  type: "node";
  id: number;
  lat: number;
  lon: number;
  tags?: Record<string, string>;
}
export type OverpassElement = OverpassWay | OverpassRelation | OverpassNode;

const same = (a: LatLon, b: LatLon) => Math.abs(a.lat - b.lat) < 1e-9 && Math.abs(a.lon - b.lon) < 1e-9;

/** Join a multipolygon's member lines end to end into closed rings; open leftovers are dropped. */
export function stitchRings(lines: LatLon[][]): LatLon[][] {
  const pool = lines.filter((l) => l.length >= 2).map((l) => [...l]);
  const rings: LatLon[][] = [];
  while (pool.length) {
    let ring = pool.shift()!;
    let grew = true;
    while (!same(ring[0], ring[ring.length - 1]) && grew) {
      grew = false;
      const end = ring[ring.length - 1];
      for (let i = 0; i < pool.length; i++) {
        const l = pool[i];
        if (same(l[0], end)) ring = ring.concat(l.slice(1));
        else if (same(l[l.length - 1], end)) ring = ring.concat([...l].reverse().slice(1));
        else continue;
        pool.splice(i, 1);
        grew = true;
        break;
      }
    }
    if (ring.length >= 4 && same(ring[0], ring[ring.length - 1])) rings.push(ring);
  }
  return rings;
}

const toLngLat = (r: LatLon[]) => r.map((g) => [g.lon, g.lat] as LngLat);

function inRing(p: LngLat, ring: LngLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
const centroidOf = (ring: LngLat[]): LngLat => {
  let x = 0;
  let y = 0;
  const n = ring.length - 1 || 1;
  for (let i = 0; i < n; i++) [x, y] = [x + ring[i][0], y + ring[i][1]];
  return [x / n, y / n];
};

/**
 * OSM buildings as extrudable polygons, following the Simple 3D Buildings scheme:
 * - closed ways and multipolygon relations (outer rings, with inner rings as courtyards);
 * - `building:part` volumes with their own heights; a building outline that has parts inside it is not drawn
 *   (its parts are), so towers on podiums keep their real shape;
 * - heights: recorded `height` (and `min_height`), else `building:levels` × 3 m (and `building:min_level`),
 *   else a nominal 6 m, each labelled by source.
 */
export function parseBuildings(elements: OverpassElement[]): ContextBuildings {
  type Item = { id: string; tags: Record<string, string>; rings: LngLat[][] };
  const items: Item[] = [];
  for (const el of elements) {
    const tags = el.tags ?? {};
    // Every way and relation comes from a building or building:part query; only explicit "no" values are dropped.
    const isBuilding = tags.building !== "no" && tags["building:part"] !== "no";
    if (el.type === "way") {
      if (!el.geometry || el.geometry.length < 4 || !isBuilding) continue;
      items.push({ id: `way/${el.id}`, tags, rings: [toLngLat(el.geometry)] });
    } else if (el.type === "relation") {
      if (!isBuilding) continue;
      const lines = (role: (r: string) => boolean) => (el.members ?? []).filter((m) => m.type === "way" && m.geometry && role(m.role)).map((m) => m.geometry!);
      const outers = stitchRings(lines((r) => r !== "inner")).map(toLngLat);
      const inners = stitchRings(lines((r) => r === "inner")).map(toLngLat);
      // Each outer ring becomes one polygon, with the inner rings that lie inside it.
      outers.forEach((outer, k) =>
        items.push({ id: `relation/${el.id}${outers.length > 1 ? `#${k}` : ""}`, tags, rings: [outer, ...inners.filter((h) => inRing(h[0], outer))] }),
      );
    }
  }

  // Outlines that contain a part are replaced by their parts.
  const parts = items.filter((i) => i.tags["building:part"] && i.tags["building:part"] !== "no");
  const partCentres = parts.map((p) => centroidOf(p.rings[0]));
  const hasParts = (i: Item) => {
    if (i.tags["building:part"]) return false;
    const outer = i.rings[0];
    let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of outer) [w, s, e, n] = [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)];
    return partCentres.some((c) => c[0] >= w && c[0] <= e && c[1] >= s && c[1] <= n && inRing(c, outer));
  };

  const features: ContextBuildings["features"] = [];
  for (const i of items) {
    if (parts.length && hasParts(i)) continue;
    const t = i.tags;
    const recorded = parseMetres(t.height);
    const levels = parseMetres(t["building:levels"]);
    const minLevel = parseMetres(t["building:min_level"]);
    const heightSource: HeightSource = recorded ? "recorded" : levels ? "levels" : "default";
    const heightM = recorded ?? (levels ? levels * LEVEL_HEIGHT_M : DEFAULT_HEIGHT_M);
    const minM = parseMetres(t.min_height) ?? (minLevel ? minLevel * LEVEL_HEIGHT_M : 0);
    features.push({
      type: "Feature",
      properties: {
        osmId: i.id,
        heightM,
        minHeightM: Math.min(minM, heightM),
        heightSource,
        name: t.name ?? null,
        levels: levels ? Math.round(levels) : null,
        part: !!t["building:part"] && t["building:part"] !== "no",
        colour: parseColour(t["building:colour"]),
        material: t["building:material"] ?? null,
      },
      geometry: { type: "Polygon", coordinates: i.rings },
    });
  }
  return { type: "FeatureCollection", features };
}

/** Mapped trees (`natural=tree` nodes). */
export function parseTrees(elements: OverpassElement[]): ContextTrees {
  const features: ContextTrees["features"] = [];
  for (const el of elements) {
    if (el.type !== "node" || el.tags?.natural !== "tree") continue;
    const crown = parseMetres(el.tags.diameter_crown);
    features.push({
      type: "Feature",
      properties: { osmId: `node/${el.id}`, crownM: crown && crown < 40 ? crown : ASSUMED_CROWN_M, crownSource: crown && crown < 40 ? "recorded" : "assumed" },
      geometry: { type: "Point", coordinates: [el.lon, el.lat] },
    });
  }
  return { type: "FeatureCollection", features };
}

/**
 * Public Overpass instances, tried in turn. overpass.kumi.systems and overpass.private.coffee share one
 * pool of workers (some have been seen answering 200 with an HTML "no such file" database error), and
 * overpass-api.de often answers 502/406 when overloaded. The order adapts: the last instance that worked
 * goes first, one that failed goes last.
 */
export const OVERPASS_ENDPOINTS = [
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
] as const;
let endpointOrder: string[] = [...OVERPASS_ENDPOINTS];
const promote = (url: string) => (endpointOrder = [url, ...endpointOrder.filter((u) => u !== url)]);
const demote = (url: string) => (endpointOrder = [...endpointOrder.filter((u) => u !== url), url]);
/** For tests: restore the default order. */
export const resetEndpointOrder = () => (endpointOrder = [...OVERPASS_ENDPOINTS]);

/** Give up on one Overpass instance after this long and try the next (it can accept a request and never answer). */
export const ENDPOINT_TIMEOUT_MS = 12_000;

let lastHost = "";
/** Host of the Overpass instance that answered the last successful live request. */
export const lastOverpassHost = () => lastHost;

/**
 * Fetch buildings within `radiusM` of `center`. Tries the next Overpass instance when the first is busy,
 * slow, or answers with no buildings (an overloaded server can return an empty result with only a remark).
 */
/** Buildings and mapped trees around a point. */
export interface ContextData {
  buildings: ContextBuildings;
  trees: ContextTrees;
}

/** The same OSM objects the stored snapshot keeps: buildings, building parts, building multipolygons and trees. */
export const contextQuery = (center: LngLat, radiusM: number) => {
  const a = `around:${Math.round(radiusM)},${center[1].toFixed(6)},${center[0].toFixed(6)}`;
  return `[out:json][timeout:25];(way["building"](${a});way["building:part"](${a});relation["type"="multipolygon"]["building"](${a});relation["type"="multipolygon"]["building:part"](${a});node["natural"="tree"](${a}););out tags geom;`;
};

export async function fetchContextBuildings(center: LngLat, radiusM: number, signal: AbortSignal): Promise<ContextData> {
  const q = contextQuery(center, radiusM);
  let lastError: unknown = null;
  for (const url of [...endpointOrder]) {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(new DOMException("timeout", "TimeoutError")), ENDPOINT_TIMEOUT_MS);
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ data: q }),
        signal: AbortSignal.any([signal, timeout.signal]),
      });
      if (!res.ok || !res.headers.get("content-type")?.includes("json")) {
        lastError = new Error(
          res.ok ? `${new URL(url).host} answered with an error page instead of data` : `${new URL(url).host} responded ${res.status}`,
        );
        demote(url);
        continue;
      }
      const json = (await res.json()) as { elements?: OverpassElement[]; remark?: string };
      const fc = parseBuildings(json.elements ?? []);
      if (!fc.features.length) {
        lastError = new Error(json.remark ? `${new URL(url).host}: ${json.remark.slice(0, 80)}` : `${new URL(url).host} returned no buildings`);
        demote(url);
        continue;
      }
      promote(url);
      lastHost = new URL(url).host;
      return { buildings: fc, trees: parseTrees(json.elements ?? []) };
    } catch (err) {
      if (signal.aborted) throw err;
      demote(url);
      lastError = timeout.signal.aborted ? new Error(`${new URL(url).host} did not answer in ${ENDPOINT_TIMEOUT_MS / 1000} s`) : err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Overpass unavailable");
}
