import type { KeepOut } from "@/features/envelope/lib/compute-envelope";
import type { LocalProjection } from "@/lib/geo/local-projection";
import type { LngLat, Polygon2, Ring2 } from "@/types/geo";
import { COLLISION_RULE_ID, RESTRICTION_LABEL, type CollisionAnalysis, type RestrictionKind, type SourceStatus } from "./collisions";

/** What the design generator and the compliance checker are told about mapped restrictions (local metres). */
export interface RestrictionContext {
  zones: { kind: RestrictionKind; ruleId: string; polygons: Polygon2[]; labels: string[] }[];
  status: { buildings: SourceStatus; tiles: SourceStatus };
  /** Existing buildings on the plot marked for demolition / redevelopment (allowed to be built over). */
  demolished: string[];
}

const openRing = (r: LngLat[], proj: LocalProjection): Ring2 => {
  const pts = r.map((p) => proj.toLocal(p));
  const [a, b] = [pts[0], pts[pts.length - 1]];
  return pts.length > 1 && Math.abs(a.x - b.x) < 1e-9 && Math.abs(a.y - b.y) < 1e-9 ? pts.slice(0, -1) : pts;
};

export function toLocalPolygons(polys: LngLat[][][], proj: LocalProjection): Polygon2[] {
  return polys.map(([outer, ...holes]) => ({ outer: openRing(outer, proj), holes: holes.map((h) => openRing(h, proj)) })).filter((p) => p.outer.length >= 3);
}

export function restrictionContext(a: CollisionAnalysis | null, proj: LocalProjection | null): RestrictionContext | undefined {
  if (!a || !proj) return undefined;
  return {
    zones: a.zones.map((z) => ({
      kind: z.kind,
      ruleId: COLLISION_RULE_ID[z.kind],
      polygons: toLocalPolygons(z.polygons, proj),
      labels: [...new Set(a.items.filter((i) => i.kind === z.kind && i.treatment === "keep-out").map((i) => i.label))],
    })),
    status: a.status,
    demolished: a.items.filter((i) => i.treatment === "demolish").map((i) => i.label),
  };
}

/** Keep-out areas, under their own rule ids, for the envelope and the massing. */
export const collisionKeepOut = (r: RestrictionContext | undefined): KeepOut[] =>
  (r?.zones ?? []).filter((z) => z.polygons.length).map((z) => ({ ruleId: z.ruleId, polygons: z.polygons }));

export const kindLabel = (k: RestrictionKind) => RESTRICTION_LABEL[k];
