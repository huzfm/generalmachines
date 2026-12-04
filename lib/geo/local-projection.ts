import type { LngLat, LngLatRing, Ring2, Vec2 } from "@/types/geo";

const WGS84_A = 6_378_137;
const WGS84_E2 = 0.006_694_379_990_14;
const DEG = Math.PI / 180;

/**
 * Metres per degree of longitude and latitude at a latitude, on the WGS84
 * ellipsoid (radii of curvature in the prime vertical and the meridian). A
 * sphere would be ~0.6% off north–south at Bangkok's latitude.
 */
export function metresPerDegree(latDeg: number): { kx: number; ky: number } {
  const sin = Math.sin(latDeg * DEG);
  const w = 1 - WGS84_E2 * sin * sin;
  const n = WGS84_A / Math.sqrt(w);
  const m = (WGS84_A * (1 - WGS84_E2)) / (w * Math.sqrt(w));
  return { kx: n * Math.cos(latDeg * DEG) * DEG, ky: m * DEG };
}

/**
 * Local tangent-plane projection around an origin, in true ground metres.
 *
 * Linear in degrees with WGS84 scale factors at the origin. Plots are at most a
 * few hundred metres across, where the error is under 0.01%. All rule
 * geometry (setbacks, areas, offsets) is computed in these metres, never in
 * degrees.
 */
export interface LocalProjection {
  origin: LngLat;
  /** Metres per degree of longitude / latitude at the origin. */
  kx: number;
  ky: number;
  toLocal(p: LngLat): Vec2;
  toLngLat(v: Vec2): LngLat;
}

export function createLocalProjection(origin: LngLat): LocalProjection {
  const [lng0, lat0] = origin;
  const { kx, ky } = metresPerDegree(lat0);
  return {
    origin,
    kx,
    ky,
    toLocal: ([lng, lat]) => ({ x: (lng - lng0) * kx, y: (lat - lat0) * ky }),
    toLngLat: ({ x, y }) => [lng0 + x / kx, lat0 + y / ky],
  };
}

/** Mean of a ring's distinct vertices; a stable origin for the local frame. */
export function ringOrigin(ring: LngLatRing): LngLat {
  const pts = openRing(ring);
  const sum = pts.reduce<[number, number]>((a, p) => [a[0] + p[0], a[1] + p[1]], [0, 0]);
  return [sum[0] / pts.length, sum[1] / pts.length];
}

/** Drop the closing vertex of a GeoJSON ring if present. */
export function openRing<T extends LngLat | Vec2>(ring: T[]): T[] {
  if (ring.length < 2) return ring;
  const a = ring[0];
  const b = ring[ring.length - 1];
  const same = Array.isArray(a)
    ? a[0] === (b as LngLat)[0] && a[1] === (b as LngLat)[1]
    : (a as Vec2).x === (b as Vec2).x && (a as Vec2).y === (b as Vec2).y;
  return same ? ring.slice(0, -1) : ring;
}

export function ringToLocal(ring: LngLatRing, proj: LocalProjection): Ring2 {
  return openRing(ring).map(proj.toLocal);
}

export function ringToLngLat(ring: Ring2, proj: LocalProjection): LngLatRing {
  const out = ring.map(proj.toLngLat);
  if (out.length) out.push(out[0]);
  return out;
}
