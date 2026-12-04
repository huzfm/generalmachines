import { createLocalProjection, openRing, ringOrigin, ringToLocal, type LocalProjection } from "@/lib/geo/local-projection";
import { area, edgeLength, edges, signedArea } from "@/lib/geo/ring";
import type { LngLat, LngLatRing, Ring2 } from "@/types/geo";

export interface PlotEdge {
  index: number;
  lengthM: number;
  /** Compass bearing of the edge direction, degrees clockwise from north. */
  bearingDeg: number;
  /** Compass direction the edge faces outward from the plot. */
  facingDeg: number;
  midpoint: LngLat;
}

export interface PlotMeasurements {
  projection: LocalProjection;
  local: Ring2;
  vertices: LngLat[];
  areaM2: number;
  perimeterM: number;
  centroid: LngLat;
  edges: PlotEdge[];
}

/** Area-weighted centroid of a simple polygon in local metres. */
function polygonCentroid(r: Ring2) {
  let a = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < r.length; i++) {
    const p = r[i];
    const q = r[(i + 1) % r.length];
    const f = p.x * q.y - q.x * p.y;
    a += f;
    cx += (p.x + q.x) * f;
    cy += (p.y + q.y) * f;
  }
  if (Math.abs(a) < 1e-9) return r[0];
  return { x: cx / (3 * a), y: cy / (3 * a) };
}

export function measurePlot(ring: LngLatRing): PlotMeasurements {
  const projection = createLocalProjection(ringOrigin(ring));
  const local = ringToLocal(ring, projection);
  // Outward normal is to the right of travel on a counter-clockwise ring, to the left on a clockwise one.
  const turn = signedArea(local) >= 0 ? 90 : 270;
  const es = edges(local).map(([a, b], index): PlotEdge => {
    const bearing = (Math.atan2(b.x - a.x, b.y - a.y) * 180) / Math.PI;
    return {
      index,
      lengthM: edgeLength(a, b),
      bearingDeg: (bearing + 360) % 360,
      facingDeg: (bearing + turn + 360) % 360,
      midpoint: projection.toLngLat({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }),
    };
  });
  return {
    projection,
    local,
    vertices: openRing(ring),
    areaM2: area(local),
    perimeterM: es.reduce((s, e) => s + e.lengthM, 0),
    centroid: projection.toLngLat(polygonCentroid(local)),
    edges: es,
  };
}

/** Width along the road edge and depth perpendicular to it (oriented bounding box). */
export function orientedDimensions(local: Ring2, roadEdgeIndex: number) {
  const n = local.length;
  const a = local[roadEdgeIndex % n];
  const b = local[(roadEdgeIndex + 1) % n];
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  const u = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const p of local) {
    const du = (p.x - a.x) * u.x + (p.y - a.y) * u.y;
    const dv = -(p.x - a.x) * u.y + (p.y - a.y) * u.x;
    minU = Math.min(minU, du);
    maxU = Math.max(maxU, du);
    minV = Math.min(minV, dv);
    maxV = Math.max(maxV, dv);
  }
  return { widthAlongRoadM: maxU - minU, depthM: maxV - minV };
}
