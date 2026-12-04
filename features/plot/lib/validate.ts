import { openRing } from "@/lib/geo/local-projection";
import { area } from "@/lib/geo/ring";
import type { LngLatRing, Ring2, Vec2 } from "@/types/geo";

/** Below this the polygon is treated as degenerate (a line or a point). */
export const MIN_VALID_AREA_M2 = 1;
/** Below this the plot is legal geometry but too small for a meaningful building. */
export const SMALL_PLOT_AREA_M2 = 100;
/** Above this (100 ha) the outline is not treated as a single building plot. */
export const MAX_PLOT_AREA_M2 = 1_000_000;

export type PlotIssueCode =
  | "too-few-vertices"
  | "not-closed"
  | "duplicate-vertices"
  | "self-intersecting"
  | "zero-area"
  | "invalid-coordinates"
  | "too-large"
  | "small-plot"
  | "short-edge";

export interface PlotIssue {
  code: PlotIssueCode;
  severity: "error" | "warning";
  message: string;
}

const cross = (o: Vec2, a: Vec2, b: Vec2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);

function onSegment(p: Vec2, q: Vec2, r: Vec2) {
  return Math.min(p.x, r.x) - 1e-9 <= q.x && q.x <= Math.max(p.x, r.x) + 1e-9 &&
    Math.min(p.y, r.y) - 1e-9 <= q.y && q.y <= Math.max(p.y, r.y) + 1e-9;
}

/** True if segments p1p2 and q1q2 intersect (including touching and collinear overlap). */
export function segmentsIntersect(p1: Vec2, p2: Vec2, q1: Vec2, q2: Vec2): boolean {
  const d1 = cross(q1, q2, p1);
  const d2 = cross(q1, q2, p2);
  const d3 = cross(p1, p2, q1);
  const d4 = cross(p1, p2, q2);
  const eps = 1e-9;
  if (((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) {
    return true;
  }
  return (
    (Math.abs(d1) <= eps && onSegment(q1, p1, q2)) ||
    (Math.abs(d2) <= eps && onSegment(q1, p2, q2)) ||
    (Math.abs(d3) <= eps && onSegment(p1, q1, p2)) ||
    (Math.abs(d4) <= eps && onSegment(p1, q2, p2))
  );
}

/** Any pair of non-adjacent edges that touch or cross. O(n²), fine for plots. */
export function isSelfIntersecting(ring: Ring2): boolean {
  const n = ring.length;
  for (let i = 0; i < n; i++) {
    const a1 = ring[i];
    const a2 = ring[(i + 1) % n];
    for (let j = i + 1; j < n; j++) {
      // Skip edges sharing a vertex.
      if (j === i + 1 || (i === 0 && j === n - 1)) continue;
      if (segmentsIntersect(a1, a2, ring[j], ring[(j + 1) % n])) return true;
    }
  }
  return false;
}

export interface PlotValidation {
  valid: boolean;
  issues: PlotIssue[];
}

/** Validate a drawn plot. `local` is the same ring in metres (no closing vertex). */
export function validatePlot(ring: LngLatRing, local: Ring2): PlotValidation {
  const issues: PlotIssue[] = [];
  if (!ring.every(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90)) {
    issues.push({ code: "invalid-coordinates", severity: "error", message: "The plot has invalid coordinates. Clear it and draw it again on the map." });
    return { valid: false, issues };
  }
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (!first || !last || first[0] !== last[0] || first[1] !== last[1]) {
    issues.push({ code: "not-closed", severity: "error", message: "The plot outline is not closed." });
  }
  const open = openRing(ring);
  if (open.length < 3) {
    issues.push({ code: "too-few-vertices", severity: "error", message: "A plot needs at least three corners." });
    return { valid: false, issues };
  }
  for (let i = 0; i < local.length; i++) {
    const a = local[i];
    const b = local[(i + 1) % local.length];
    if (Math.hypot(b.x - a.x, b.y - a.y) < 0.01) {
      issues.push({ code: "duplicate-vertices", severity: "error", message: `Corners ${i + 1} and ${((i + 1) % local.length) + 1} are on top of each other.` });
      break;
    }
  }
  // A duplicate corner makes adjacent edges overlap; report only the duplicate.
  if (!issues.length && isSelfIntersecting(local)) {
    issues.push({ code: "self-intersecting", severity: "error", message: "The plot outline crosses itself. Move the corners so the edges do not cross." });
  }
  const a = area(local);
  if (a < MIN_VALID_AREA_M2) {
    issues.push({ code: "zero-area", severity: "error", message: "The plot has no area. Draw at least three corners that are not in a line." });
  } else if (a > MAX_PLOT_AREA_M2) {
    issues.push({
      code: "too-large",
      severity: "error",
      message: `The outline covers ${(a / 10_000).toFixed(0)} ha, too large to be one building plot (limit 100 ha). Draw the plot itself.`,
    });
  } else if (a < SMALL_PLOT_AREA_M2) {
    issues.push({ code: "small-plot", severity: "warning", message: `The plot is only ${a.toFixed(1)} m². Setbacks will likely leave nothing to build on.` });
  }
  if (!issues.some((i) => i.severity === "error")) {
    const short = local.findIndex((p, i) => {
      const q = local[(i + 1) % local.length];
      return Math.hypot(q.x - p.x, q.y - p.y) < 1;
    });
    if (short >= 0) {
      issues.push({ code: "short-edge", severity: "warning", message: `Edge ${short + 1} is under 1 m long; check it is intended.` });
    }
  }
  return { valid: !issues.some((i) => i.severity === "error"), issues };
}
