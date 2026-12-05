import type { LngLat } from "@/types/geo";
import { ROAD_CLASS_WIDTH_M, type MappedRoad } from "./roads";

/** A line feature as MapLibre's `querySourceFeatures` returns it (GeoJSON, lng/lat). */
export interface TileLineFeature {
  properties: Record<string, unknown>;
  geometry: { type: string; coordinates: unknown };
}

const key = (p: LngLat) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;

function linesOf(f: TileLineFeature): LngLat[][] {
  if (f.geometry.type === "LineString") return [f.geometry.coordinates as LngLat[]];
  if (f.geometry.type === "MultiLineString") return f.geometry.coordinates as LngLat[][];
  return [];
}

/**
 * Road centrelines from vector-tile features. The same road arrives cut at tile edges and repeated in each tile's
 * buffer, so lines are broken into segments, duplicates (either direction) are dropped, and the rest are chained
 * back into polylines per road class and bridge/tunnel status. Only roads within `bbox` (lng/lat, already padded) are
 * kept. Names come from the `transportation_name` features: the nearest one of the same class within ~5 m.
 */
export function collectRoads(transport: TileLineFeature[], names: TileLineFeature[], bbox: [number, number, number, number]): MappedRoad[] {
  const [w, s, e, n] = bbox;
  const inBox = (p: LngLat) => p[0] >= w && p[0] <= e && p[1] >= s && p[1] <= n;
  const groups = new Map<string, { cls: string; brunnel: string | null; segs: Map<string, [LngLat, LngLat]> }>();
  for (const f of transport) {
    const cls = String(f.properties.class ?? "");
    if (ROAD_CLASS_WIDTH_M[cls] === undefined) continue;
    const brunnel = f.properties.brunnel ? String(f.properties.brunnel) : null;
    const g = groups.get(`${cls}|${brunnel}`) ?? { cls, brunnel, segs: new Map() };
    groups.set(`${cls}|${brunnel}`, g);
    for (const line of linesOf(f))
      for (let i = 1; i < line.length; i++) {
        const [a, b] = [line[i - 1], line[i]];
        if (!inBox(a) && !inBox(b)) continue;
        const [ka, kb] = [key(a), key(b)];
        if (ka === kb) continue;
        g.segs.set(ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`, [a, b]);
      }
  }

  const roads: MappedRoad[] = [];
  let id = 0;
  for (const g of groups.values()) {
    // Chain segments into polylines: walk from endpoints of degree ≠ 2 first, then close loops.
    const adj = new Map<string, { to: string; p: LngLat; seg: string }[]>();
    const pt = new Map<string, LngLat>();
    for (const [sk, [a, b]] of g.segs) {
      const [ka, kb] = [key(a), key(b)];
      pt.set(ka, a);
      pt.set(kb, b);
      (adj.get(ka) ?? adj.set(ka, []).get(ka)!).push({ to: kb, p: b, seg: sk });
      (adj.get(kb) ?? adj.set(kb, []).get(kb)!).push({ to: ka, p: a, seg: sk });
    }
    const used = new Set<string>();
    const walk = (start: string) => {
      const line: LngLat[] = [pt.get(start)!];
      let cur = start;
      for (;;) {
        const next = adj.get(cur)!.find((x) => !used.has(x.seg));
        if (!next) break;
        used.add(next.seg);
        line.push(next.p);
        cur = next.to;
        if ((adj.get(cur)?.length ?? 0) !== 2) break; // stop at junctions and ends
      }
      return line;
    };
    const starts = [...adj.keys()].filter((k) => adj.get(k)!.length !== 2);
    for (const k of [...starts, ...adj.keys()])
      while (adj.get(k)!.some((x) => !used.has(x.seg))) {
        const line = walk(k);
        if (line.length >= 2) roads.push({ id: `road-${id++}`, cls: g.cls, name: null, line, brunnel: g.brunnel });
      }
  }

  // Names: nearest named line of the same class to each road's middle point.
  const named = names.flatMap((f) => (f.properties.name ? linesOf(f).map((l) => ({ cls: String(f.properties.class ?? ""), name: String(f.properties["name:en"] ?? f.properties.name), l })) : []));
  const mPerDeg = 111_320;
  const d2 = (p: LngLat, a: LngLat, b: LngLat) => {
    const k = Math.cos((p[1] * Math.PI) / 180);
    const [px, py, ax, ay, bx, by] = [p[0] * k, p[1], a[0] * k, a[1], b[0] * k, b[1]];
    const dx = bx - ax;
    const dy = by - ay;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(px - ax - t * dx, py - ay - t * dy) * mPerDeg;
  };
  for (const r of roads) {
    const mid = r.line[Math.floor(r.line.length / 2)];
    let best: { name: string; d: number } | null = null;
    for (const c of named) {
      if (c.cls !== r.cls) continue;
      for (let i = 1; i < c.l.length; i++) {
        const d = d2(mid, c.l[i - 1], c.l[i]);
        if (d < 5 && (!best || d < best.d)) best = { name: c.name, d };
      }
    }
    r.name = best?.name ?? null;
  }
  return roads;
}

/** A stable signature, so the pipeline re-runs only when the road set really changed. */
export const roadsSignature = (roads: MappedRoad[]) =>
  roads.map((r) => `${r.cls}:${r.brunnel}:${r.name}:${r.line.map(key).join(";")}`).sort().join("|");
