import type { Ring2, Vec2 } from "@/types/geo";

/** Signed shoelace area in m². Positive when counter-clockwise. */
export function signedArea(ring: Ring2): number {
  let s = 0;
  for (let i = 0, n = ring.length; i < n; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
}

export function area(ring: Ring2): number {
  return Math.abs(signedArea(ring));
}

export function ensureCCW(ring: Ring2): Ring2 {
  return signedArea(ring) < 0 ? [...ring].reverse() : ring;
}

export function edgeLength(a: Vec2, b: Vec2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Edges as [start, end] pairs; edge i runs from vertex i to vertex i+1. */
export function edges(ring: Ring2): [Vec2, Vec2][] {
  return ring.map((p, i) => [p, ring[(i + 1) % ring.length]]);
}
