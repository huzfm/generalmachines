import { EndType, FillRule, JoinType, differenceD, inflatePathsD, type PathD, type PathsD } from "clipper2-ts";
import { area, edges, ensureCCW, signedArea } from "@/lib/geo/ring";
import type { Polygon2, Ring2, Vec2 } from "@/types/geo";

export type EdgeRole = "front" | "side" | "rear";

/** Clipper precision in decimal places: millimetres. */
const PRECISION = 3;

/**
 * Classify each plot edge relative to the road edge.
 * Front = faces the road. Rear = faces roughly away (outward normal within ~60° of
 * the opposite direction). Everything else is a side. Handles any polygon shape.
 */
export function classifyEdges(ring: Ring2, roadEdgeIndex: number): EdgeRole[] {
  // Outward normal of (dx, dy) is (dy, -dx) for CCW rings and the opposite for CW.
  const sign = signedArea(ring) >= 0 ? 1 : -1;
  const normals = edges(ring).map(([a, b]): Vec2 => {
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy) || 1;
    return { x: (sign * dy) / len, y: (-sign * dx) / len };
  });
  const roadN = normals[roadEdgeIndex];
  return normals.map((nn, i): EdgeRole => {
    if (i === roadEdgeIndex) return "front";
    return nn.x * roadN.x + nn.y * roadN.y < -0.5 ? "rear" : "side";
  });
}

const toPath = (r: Ring2): PathD => r.map(({ x, y }) => ({ x, y, z: 0 }));
const fromPath = (p: PathD): Ring2 => p.map(({ x, y }) => ({ x, y }));

/**
 * Buildable footprint: every point of the plot whose distance to edge i is at
 * least `distances[i]`. Implemented as plot minus the union of round-capped
 * buffers of each edge, which is exact for that definition on any simple
 * polygon, convex or not. Returns zero or more polygons (a narrow plot can
 * split into pieces or vanish entirely).
 */
export function applyEdgeSetbacks(ring: Ring2, distances: number[]): Polygon2[] {
  if (ring.length < 3) return [];
  const subject: PathsD = [toPath(ensureCCW(ring))];
  const cutters: PathsD = [];
  edges(ring).forEach(([a, b], i) => {
    const d = distances[i] ?? 0;
    if (d <= 0) return;
    cutters.push(
      ...inflatePathsD([toPath([a, b])], d, JoinType.Round, EndType.Round, 2, PRECISION, 0.01),
    );
  });
  const result = cutters.length
    ? differenceD(subject, cutters, FillRule.NonZero, PRECISION)
    : subject;
  return groupPolygons(result.map(fromPath).filter((r) => area(r) > 1e-3));
}

/** Clipper returns flat paths: outers are CCW, holes are CW. Attach holes to their outer. */
export function groupPolygons(rings: Ring2[]): Polygon2[] {
  const outers = rings.filter((r) => signedArea(r) > 0).map((outer) => ({ outer, holes: [] as Ring2[] }));
  for (const hole of rings.filter((r) => signedArea(r) < 0)) {
    const host = outers.find((o) => pointInRing(hole[0], o.outer));
    host?.holes.push(hole);
  }
  return outers;
}

function pointInRing(p: Vec2, ring: Ring2): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}

export function polygonArea(p: Polygon2): number {
  return area(p.outer) - p.holes.reduce((s, h) => s + area(h), 0);
}
