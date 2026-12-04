import type { BuildingType, Rule, SourceRef, VerificationStatus, Zone } from "@/data/regulations/schema";

/** How the plot sits relative to the zoning map. */
export interface ZoneMatch {
  status: "inside" | "mixed" | "outside" | "unmapped" | "pending";
  /** Zone codes covering the plot, largest share first. */
  parts: { zone: string; areaM2: number; share: number }[];
  /** Plot area not covered by any published zone (e.g. military land, data gaps). */
  unmappedM2: number;
}

export interface SiteInput {
  plotAreaM2: number;
  edgeCount: number;
  roadEdgeIndex: number;
  roadFrontageM: number;
  roadWidthM: number;
  buildingType: BuildingType;
  zoneMatch: ZoneMatch;
  /** Distance from the plot to the nearest mass-transit station, or null if unknown. */
  nearestStationM: number | null;
}

export type Outcome = "pass" | "fail" | "conditional" | "info" | "not-applicable" | "unknown";

/** One row in the regulation sidebar. */
export interface RuleCard {
  ruleId: string;
  name: string;
  layer: Rule["layer"];
  category: Rule["category"];
  status: VerificationStatus;
  /** The legal value, e.g. "≤ 7 : 1". */
  value: string;
  /** What it means for this plot, e.g. "≤ 16,408 m² gross floor area". */
  result: string;
  outcome: Outcome;
  explanation: string;
  sources: SourceRef[];
}

/** Setback demanded on one plot edge, and which rules make it up. */
export interface EdgeSetback {
  edgeIndex: number;
  role: "road" | "neighbour";
  metres: number;
  governingRuleId: string | null;
  components: { ruleId: string; metres: number }[];
}

export type ScenarioId = "low-rise" | "high-rise";

/**
 * Setbacks that hold over one height range. Rules such as ordinance ข้อ 54
 * (2 m up to 9 m, 3 m above) step the building in as it rises; setbacks never
 * shrink with height, so footprints of higher bands nest inside lower ones.
 */
export interface HeightBand {
  /** Exclusive lower bound (0 = ground). */
  fromM: number;
  /** Inclusive upper bound; null = no upper limit from this rule. */
  toM: number | null;
  edgeSetbacks: EdgeSetback[];
}

/**
 * Height-dependent regimes. Crossing 23 m or 10,000 m² changes which rules
 * apply, so the allowed space is worked out once for each regime.
 */
export interface Scenario {
  id: ScenarioId;
  label: string;
  description: string;
  /** Height range this regime covers (max is exclusive for low-rise). */
  heightRangeM: { min: number; max: number | null; maxExclusive: boolean };
  /** Max gross floor area in this regime (FAR, use limits, and the 10,000 m² class boundary for low-rise). */
  maxGfaM2: number;
  maxGfaExclusive: boolean;
  /** Ground-level setbacks (the 2D buildable footprint). Equal to bands[0]. */
  edgeSetbacks: EdgeSetback[];
  /** Setbacks by height, ascending and contiguous from 0. */
  bands: HeightBand[];
  /** Absolute height limit of the regime; null when only the sky plane limits height. */
  maxHeightM: number | null;
  maxHeightExclusive: boolean;
  /** Height ≤ ratio × (roadWidth + distance from road edge). */
  heightPlane: { ratio: number; roadWidthM: number; roadEdgeIndex: number };
  /** Height cap at the front building line from the sky plane alone. */
  heightAtFrontLineM: number;
  access: { outcome: Outcome; detail: string };
  /** False when the regime is ruled out on this plot (e.g. road too narrow for a high-rise). */
  available: boolean;
  unavailableReason: string | null;
}

export interface UseEvaluation {
  permission: "permitted" | "prohibited" | "conditional";
  detail: string;
  /** A floor-area cap that comes from the use rule itself (office > 10,000 m²). */
  maxGfaM2: number | null;
}

export interface SiteEvaluation {
  zone: Zone | null;
  /** Reasons no regulation results can be shown (outside zone, unsupported type…). */
  blocking: string[];
  support: "supported" | "partial" | "unsupported";
  use: UseEvaluation | null;
  intensity: { far: number; maxGfaM2: number; bonusCeilingGfaM2: number } | null;
  openSpace: {
    osrPercent: number;
    buildingControlPercentOfPlot: number;
    buildingControlMinM2: number;
    /** Required open space if the full FAR is built. */
    requiredAtMaxGfaM2: number;
    governingAtMaxGfa: "zoning-osr" | "building-control";
    /** Ground coverage still allowed when the full FAR is built. */
    maxCoverageAtMaxGfaM2: number;
    permeableMinAtMaxGfaM2: number;
  } | null;
  scenarios: Scenario[];
  cards: RuleCard[];
  warnings: string[];
}
