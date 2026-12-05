import type { LngLat } from "@/types/geo";
import { fetchContextBuildings, lastOverpassHost, parseBuildings, type ContextBuildings, type OverpassWay } from "./context-buildings";

/**
 * A snapshot of the real OpenStreetMap buildings in and around ย.9, stored with the app
 * (`public/data/osm-buildings/`, built by `scripts/data/fetch-context-buildings.mjs`).
 *
 * The public Overpass servers are often overloaded or down, so the surroundings of any plot
 * in the supported zone come from this snapshot: same footprints (vertices to 1e-6°, about
 * 0.1 m), same OSM tags, parsed by the same code as a live answer. Outside the snapshot the
 * app asks Overpass live.
 */

export const SNAPSHOT_BASE = "/data/osm-buildings";

export interface SnapshotIndex {
  v: 1;
  licence: string;
  tileDeg: number;
  coordQuantumDeg: number;
  /** OSM database time of the data (Overpass `timestamp_osm_base`). */
  osmBase: string | null;
  retrievedAt: string;
  buildings: number;
  tiles: string[];
}

/** One stored tile: [osm way id, height, building:levels, min_height, name, delta-encoded ring]. */
export interface SnapshotTile {
  v: 1;
  origin: [number, number];
  osmBase: string | null;
  b: [number, string | null, string | null, string | null, string | null, number[]][];
}

export const tileKey = (tx: number, ty: number) => `${tx}_${ty}`;

const M_PER_DEG_LAT = 110_574;
const mPerDegLng = (lat: number) => 111_320 * Math.cos((lat * Math.PI) / 180);

/** Keys of the tiles a circle touches. */
export function tilesForCircle(center: LngLat, radiusM: number, tileDeg: number): string[] {
  const dLng = radiusM / mPerDegLng(center[1]);
  const dLat = radiusM / M_PER_DEG_LAT;
  const keys: string[] = [];
  for (let tx = Math.floor((center[0] - dLng) / tileDeg); tx <= Math.floor((center[0] + dLng) / tileDeg); tx++)
    for (let ty = Math.floor((center[1] - dLat) / tileDeg); ty <= Math.floor((center[1] + dLat) / tileDeg); ty++) keys.push(tileKey(tx, ty));
  return keys;
}

/** Decode a tile into Overpass-shaped ways (so live and stored data share one parser). */
export function decodeTile(tile: SnapshotTile, quantumDeg: number): OverpassWay[] {
  const [x0, y0] = tile.origin;
  return tile.b.map(([id, height, levels, minHeight, name, d]) => {
    const tags: Record<string, string> = { building: "yes" };
    if (height !== null) tags.height = height;
    if (levels !== null) tags["building:levels"] = levels;
    if (minHeight !== null) tags.min_height = minHeight;
    if (name !== null) tags.name = name;
    const geometry: { lat: number; lon: number }[] = [];
    let x = 0;
    let y = 0;
    for (let i = 0; i < d.length; i += 2) {
      x += d[i];
      y += d[i + 1];
      geometry.push({ lon: +(x0 + x * quantumDeg).toFixed(7), lat: +(y0 + y * quantumDeg).toFixed(7) });
    }
    return { type: "way", id, tags, geometry };
  });
}

/** Buildings whose footprint comes within `radiusM` of `center` (bounding-box test, like Overpass `around`). */
export function withinRadius(fc: ContextBuildings, center: LngLat, radiusM: number): ContextBuildings {
  const kx = mPerDegLng(center[1]);
  const features = fc.features.filter((f) => {
    let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity];
    for (const [x, y] of f.geometry.coordinates[0]) [w, s, e, n] = [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)];
    const dx = Math.max(w - center[0], 0, center[0] - e) * kx;
    const dy = Math.max(s - center[1], 0, center[1] - n) * M_PER_DEG_LAT;
    return Math.hypot(dx, dy) <= radiusM;
  });
  return { type: "FeatureCollection", features };
}

let indexPromise: Promise<SnapshotIndex | null> | null = null;
const tileCache = new Map<string, Promise<OverpassWay[]>>();
/** For tests: forget the loaded index and tiles. */
export function resetSnapshotCache() {
  indexPromise = null;
  tileCache.clear();
}

function loadIndex(): Promise<SnapshotIndex | null> {
  indexPromise ??= fetch(`${SNAPSHOT_BASE}/index.json`)
    .then((r) => (r.ok ? (r.json() as Promise<SnapshotIndex>) : null))
    .catch(() => {
      indexPromise = null; // try again next time
      return null;
    });
  return indexPromise;
}

function loadTile(key: string, quantumDeg: number, signal: AbortSignal): Promise<OverpassWay[]> {
  let p = tileCache.get(key);
  if (!p) {
    p = fetch(`${SNAPSHOT_BASE}/${key}.json`, { signal })
      .then((r) => {
        if (!r.ok) throw new Error(`snapshot tile ${key}: ${r.status}`);
        return r.json() as Promise<SnapshotTile>;
      })
      .then((t) => decodeTile(t, quantumDeg));
    p.catch(() => tileCache.delete(key));
    tileCache.set(key, p);
  }
  return p;
}

export interface SnapshotResult {
  fc: ContextBuildings;
  osmBase: string | null;
}

/**
 * Buildings around `center` from the stored snapshot, or null if the snapshot does not cover the whole
 * circle (then the caller asks Overpass live).
 */
export async function snapshotBuildings(center: LngLat, radiusM: number, signal: AbortSignal): Promise<SnapshotResult | null> {
  const index = await loadIndex();
  if (!index) return null;
  const have = new Set(index.tiles);
  const keys = tilesForCircle(center, radiusM, index.tileDeg);
  if (!keys.every((k) => have.has(k))) return null;
  const tiles = await Promise.all(keys.map((k) => loadTile(k, index.coordQuantumDeg, signal)));
  // A building crossing a tile edge is stored in every tile it touches: keep it once.
  const seen = new Set<number>();
  const ways = tiles.flat().filter((w) => (seen.has(w.id) ? false : (seen.add(w.id), true)));
  return { fc: withinRadius(parseBuildings(ways), center, radiusM), osmBase: index.osmBase };
}

/** Where the surrounding buildings shown came from. */
export type ContextSource = { kind: "snapshot"; osmBase: string | null } | { kind: "live"; host: string };

/**
 * Surrounding buildings for the map: the stored snapshot where it covers the circle (no network
 * dependency on Overpass), otherwise live Overpass with its fallbacks and time limits.
 */
export async function loadContextBuildings(
  center: LngLat,
  radiusM: number,
  signal: AbortSignal,
): Promise<{ fc: ContextBuildings; source: ContextSource }> {
  try {
    const snap = await snapshotBuildings(center, radiusM, signal);
    if (snap) return { fc: snap.fc, source: { kind: "snapshot", osmBase: snap.osmBase } };
  } catch (err) {
    if (signal.aborted) throw err;
    // A missing or damaged tile: fall through to live data.
  }
  const fc = await fetchContextBuildings(center, radiusM, signal);
  return { fc, source: { kind: "live", host: lastOverpassHost() } };
}
