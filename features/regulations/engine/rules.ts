import type { BuildingType, Rule, RuleParams } from "@/data/regulations/schema";

type ParamsOf<K extends RuleParams["kind"]> = Extract<RuleParams, { kind: K }>;

/** Find a rule by id and check its params kind; throws if the legal data is inconsistent. */
export function requireRule<K extends RuleParams["kind"]>(
  rules: readonly Rule[],
  id: string,
  kind: K,
): Rule & { params: ParamsOf<K> } {
  const rule = rules.find((r) => r.id === id);
  if (!rule) throw new Error(`Rule ${id} missing from regulation data`);
  if (rule.params.kind !== kind) throw new Error(`Rule ${id} has kind ${rule.params.kind}, expected ${kind}`);
  return rule as Rule & { params: ParamsOf<K> };
}

export function findRule<K extends RuleParams["kind"]>(
  rules: readonly Rule[],
  kind: K,
  predicate: (r: Rule & { params: ParamsOf<K> }) => boolean = () => true,
): (Rule & { params: ParamsOf<K> }) | undefined {
  return rules.find((r) => r.params.kind === kind && predicate(r as Rule & { params: ParamsOf<K> })) as
    | (Rule & { params: ParamsOf<K> })
    | undefined;
}

export function landUseRuleFor(rules: readonly Rule[], buildingType: BuildingType) {
  return findRule(rules, "use", (r) => r.params.buildingType === buildingType);
}

export interface BuildingClass {
  highRise: boolean;
  extraLarge: boolean;
  large: boolean;
}

/** Classify a proposed building. Thresholds are inclusive where the law says “ตั้งแต่”. */
export function classifyBuilding(p: ParamsOf<"building-classes">, heightM: number, gfaM2: number): BuildingClass {
  return {
    highRise: heightM >= p.highRiseMinHeightM,
    extraLarge: gfaM2 >= p.extraLargeMinGfaM2,
    large: gfaM2 > p.largeMinGfaM2 || (heightM >= p.largeAltMinHeightM && gfaM2 > p.largeAltMinGfaM2),
  };
}

/**
 * Road setback measured from the plot's road edge (assumed to be the road boundary).
 * `tiered` = the building is over 2 storeys / 8 m or is a large building, so the
 * width-dependent tiers apply; otherwise only the narrow-road base rule does.
 */
export function roadSetbackFromBoundary(
  p: ParamsOf<"road-setback-tiers">,
  roadWidthM: number,
  tiered: boolean,
): { metres: number; tierLabel: string } {
  const half = roadWidthM / 2;
  const base =
    roadWidthM < p.baseRule.roadWidthBelowM ? Math.max(0, p.baseRule.fromCentrelineM - half) : 0;
  if (!tiered) {
    return {
      metres: base,
      tierLabel: base > 0 ? `road < ${p.baseRule.roadWidthBelowM} m: ${p.baseRule.fromCentrelineM} m from centreline` : "no road setback",
    };
  }
  const tier = p.tiers.find(
    (t) =>
      roadWidthM >= t.minWidthM &&
      (t.maxWidthM === null || (t.maxInclusive ? roadWidthM <= t.maxWidthM : roadWidthM < t.maxWidthM)),
  );
  // Tier (3) is written “เกิน 20” (> 20); tier (2) includes 20, and tiers are ordered, so 20 hits tier (2).
  if (!tier) return { metres: base, tierLabel: "no tier matched" };
  const raw = tier.distance.kind === "fixed" ? tier.distance.metres : tier.distance.fraction * roadWidthM;
  const fromBoundary = tier.measureFrom === "centreline" ? Math.max(0, raw - half) : raw;
  const label =
    tier.distance.kind === "fixed"
      ? `${tier.distance.metres} m from ${tier.measureFrom === "centreline" ? "centreline" : "road boundary"}`
      : `1/${Math.round(1 / tier.distance.fraction)} of road width from road boundary`;
  return { metres: Math.max(base, fromBoundary), tierLabel: label };
}

/** Which access tier applies to a building of `gfaM2`. */
export function accessTier(p: ParamsOf<"highrise-road-access">, gfaM2: number) {
  return p.tiers.find((t) => t.maxGfaM2 === null || gfaM2 <= t.maxGfaM2) ?? p.tiers[p.tiers.length - 1];
}
