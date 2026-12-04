import type { SourceRef } from "@/data/regulations/schema";
import type { ScenarioId } from "@/features/regulations/engine/types";
import type { Polygon2 } from "@/types/geo";

/** One storey of a generated building, in the plot's local metres. */
export interface DesignFloor {
  index: number;
  fromM: number;
  toM: number;
  footprints: Polygon2[];
  areaM2: number;
}

/** Built form only. Everything a checker needs is measurable from this. */
export interface DesignGeometry {
  floors: DesignFloor[];
  floorHeightM: number;
}

export type DesignId = "compact" | "wide";

export interface DesignParams {
  /** Which set of height-dependent limits the generator builds within. */
  regime: ScenarioId;
  /** Extra uniform inset of every floor plate inside the envelope (m). */
  insetM: number;
  /** Upper bound on floors (null = as many as the envelope and floor-area cap allow). */
  maxFloors: number | null;
}

export interface DesignMetrics {
  floorCount: number;
  heightM: number;
  gfaM2: number;
  /** Ground coverage: plan area of the building (union of all floors). */
  footprintM2: number;
  typicalFloorM2: number;
  far: number;
  openSpaceM2: number;
  /** Zoning OSR: open space ÷ total floor area (%), the plan's definition (clause 4). */
  osrPercent: number;
  coverageRatio: number;
  maxGfaM2: number;
  maxGfaExclusive: boolean;
  remainingGfaM2: number;
  utilisationPercent: number;
}

export type CheckStatus = "pass" | "fail" | "unknown" | "not-applicable";

export interface ComplianceCheck {
  id: string;
  /** Regulation id in /data/regulations (for sources and map highlighting). */
  ruleId: string | null;
  name: string;
  required: string;
  actual: string;
  unit: string;
  status: CheckStatus;
  explanation: string;
  method: string;
  conditions: string;
  sources: SourceRef[];
  /** Floors involved in a failure, for highlighting in 3D. */
  floors?: number[];
  /** The floor nearest to this limit (shown in 3D when the check passes). */
  closestFloor?: number;
  /** Numeric shortfall, used by the adjuster (positive = how much is missing). */
  deficit?: number;
  category:
    | "zoning"
    | "use"
    | "intensity"
    | "open-space"
    | "setback"
    | "height"
    | "access"
    | "classification"
    | "geometry"
    | "unmodelled";
}

export type OverallStatus = "passes-evaluated" | "fails" | "cannot-confirm";

export interface ComplianceReport {
  checks: ComplianceCheck[];
  status: OverallStatus;
  counts: Record<CheckStatus, number>;
  /** Building class the checker derived from the design's own measurements. */
  measuredClass: { highRise: boolean; extraLarge: boolean; large: boolean };
}

export interface Adjustment {
  iteration: number;
  trigger: string;
  action: string;
}

export interface Design {
  id: DesignId;
  name: string;
  description: string;
  /** Why the strategy ended up as it did on this plot (e.g. high-rise not allowed). */
  notes: string[];
  params: DesignParams;
  geometry: DesignGeometry;
  metrics: DesignMetrics | null;
  report: ComplianceReport | null;
  adjustments: Adjustment[];
  feasible: boolean;
  /** When infeasible: the restrictions that prevent development. */
  infeasibleReasons: string[];
}
