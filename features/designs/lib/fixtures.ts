import { evaluateSite } from "@/features/regulations/engine/evaluate-site";
import type { SiteInput } from "@/features/regulations/engine/types";
import { area } from "@/lib/geo/ring";
import type { Polygon2, Ring2 } from "@/types/geo";
import type { DesignContext } from "./generate";
import type { DesignFloor, DesignGeometry } from "../types";
import { totalArea } from "@/lib/geo/polygons";

/** Test helpers: a ย.9 site context for a local-metre plot (road on edge 0 unless overridden). */
export function siteContext(plot: Ring2, over: Partial<SiteInput> = {}, floorHeightM = 3.2): DesignContext {
  const site: SiteInput = {
    plotAreaM2: area(plot),
    edgeCount: plot.length,
    roadEdgeIndex: 0,
    roadFrontageM: Math.hypot(plot[1].x - plot[0].x, plot[1].y - plot[0].y),
    roadWidthM: 12,
    buildingType: "condo",
    zoneMatch: { status: "inside", parts: [{ zone: "ย.9", areaM2: area(plot), share: 1 }], unmappedM2: 0 },
    nearestStationM: null,
    ...over,
  };
  if (over.roadEdgeIndex !== undefined && over.roadFrontageM === undefined) {
    const a = plot[over.roadEdgeIndex];
    const b = plot[(over.roadEdgeIndex + 1) % plot.length];
    site.roadFrontageM = Math.hypot(b.x - a.x, b.y - a.y);
  }
  return { plot, site, evaluation: evaluateSite(site), floorHeightM };
}

export const rect = (w: number, h: number, x0 = 0, y0 = 0): Ring2 => [
  { x: x0, y: y0 },
  { x: x0 + w, y: y0 },
  { x: x0 + w, y: y0 + h },
  { x: x0, y: y0 + h },
];

/** A hand-built building: the same plate stacked `floors` times. */
export function stack(plate: Ring2, floors: number, h = 3.2): DesignGeometry {
  const fp: Polygon2[] = [{ outer: plate, holes: [] }];
  const list: DesignFloor[] = Array.from({ length: floors }, (_, i) => ({ index: i, fromM: i * h, toM: (i + 1) * h, footprints: fp, areaM2: totalArea(fp) }));
  return { floors: list, floorHeightM: h };
}
