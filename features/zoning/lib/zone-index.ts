import { FillRule, intersectD, type PathsD } from "clipper2-ts";
import type { ZoneMatch } from "@/features/regulations/engine/types";
import type { LocalProjection } from "@/lib/geo/local-projection";
import { area, ensureCCW } from "@/lib/geo/ring";
import type { LngLat, Ring2, Vec2 } from "@/types/geo";

type Position = [number, number];
interface ZoneFeature {
  type: "Feature";
  properties: { zone: string };
  geometry: { type: "Polygon"; coordinates: Position[][] } | { type: "MultiPolygon"; coordinates: Position[][][] };
}
export interface ZoneCollection {
  type: "FeatureCollection";
  metadata?: Record<string, unknown>;
  features: ZoneFeature[];
}

interface IndexedZone {
  zone: string;
  /** All rings of the feature; combined with the even-odd rule, which handles holes and parts alike. */
  rings: Position[][];
  bbox: [number, number, number, number];
}

export interface ZoneIndex {
  zones: IndexedZone[];
  metadata: Record<string, unknown>;
}

export function buildZoneIndex(fc: ZoneCollection): ZoneIndex {
  const zones = fc.features.map((f) => {
    const rings = f.geometry.type === "Polygon" ? f.geometry.coordinates : f.geometry.coordinates.flat();
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const r of rings) {
      for (const [x, y] of r) {
        if (x < minX) minX = x;
        if (y < minY) minY = y;
        if (x > maxX) maxX = x;
        if (y > maxY) maxY = y;
      }
    }
    return { zone: f.properties.zone, rings, bbox: [minX, minY, maxX, maxY] as [number, number, number, number] };
  });
  return { zones, metadata: fc.metadata ?? {} };
}

/** Net area of clipper output: outers are positive, holes negative. */
const pathsArea = (paths: PathsD) => paths.reduce((s, p) => s + signed(p) / 2, 0);
function signed(r: readonly Vec2[]) {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i];
    const b = r[(i + 1) % r.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s;
}

/** Tolerance for floating-point slivers along shared zone boundaries. */
const SLIVER_M2 = 0.5;
const SLIVER_SHARE = 0.001;

/**
 * Which zones cover the plot, and how much of it. Intersections are computed
 * in local metres, so shares are true areas.
 */
export function matchPlotToZones(index: ZoneIndex, plotLngLat: LngLat[], plotLocal: Ring2, proj: LocalProjection): ZoneMatch {
  const plotArea = area(plotLocal);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const [x, y] of plotLngLat) {
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x);
    maxY = Math.max(maxY, y);
  }
  const subject: PathsD = [ensureCCW(plotLocal).map(({ x, y }) => ({ x, y, z: 0 }))];
  const byZone = new Map<string, number>();
  let nearAnyZone = false;
  for (const z of index.zones) {
    const [zx0, zy0, zx1, zy1] = z.bbox;
    if (zx1 < minX || zx0 > maxX || zy1 < minY || zy0 > maxY) continue;
    nearAnyZone = true;
    const clip: PathsD = z.rings.map((r) => r.map((p) => ({ ...proj.toLocal(p), z: 0 })));
    const hit = intersectD(subject, clip, FillRule.EvenOdd, 3);
    const a = Math.abs(pathsArea(hit));
    if (a > 0) byZone.set(z.zone, (byZone.get(z.zone) ?? 0) + a);
  }
  const parts = [...byZone.entries()]
    .map(([zone, areaM2]) => ({ zone, areaM2, share: plotArea ? areaM2 / plotArea : 0 }))
    .filter((p) => p.areaM2 > SLIVER_M2 && p.share > SLIVER_SHARE)
    .sort((a, b) => b.areaM2 - a.areaM2);
  const covered = parts.reduce((s, p) => s + p.areaM2, 0);
  const unmappedM2 = Math.max(0, plotArea - covered);
  const unmappedSignificant = unmappedM2 > SLIVER_M2 && unmappedM2 / plotArea > SLIVER_SHARE;

  let status: ZoneMatch["status"];
  // No zone at all: inside the plan's extent (a gap such as military land) or beyond it.
  if (parts.length === 0) status = nearAnyZone ? "unmapped" : "outside";
  else if (parts.length === 1 && !unmappedSignificant) status = "inside";
  else status = "mixed";
  return { status, parts, unmappedM2: unmappedSignificant ? unmappedM2 : 0 };
}
