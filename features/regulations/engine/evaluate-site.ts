import { getZone, rulesForZone } from "@/data/regulations/bangkok";
import type { BuildingType, Rule, Zone } from "@/data/regulations/schema";
import {
  accessTier,
  findRule,
  requireRule,
  roadSetbackFromBoundary,
  landUseRuleFor,
} from "./rules";
import type {
  EdgeSetback,
  HeightBand,
  Outcome,
  RuleCard,
  Scenario,
  SiteEvaluation,
  SiteInput,
  UseEvaluation,
} from "./types";

const RESIDENTIAL: ReadonlySet<BuildingType> = new Set(["condo", "townhouse"]);

export const fmtM2 = (v: number) => `${Math.round(v).toLocaleString("en-US")} m²`;
export const fmtM = (v: number) => `${(Math.round(v * 100) / 100).toLocaleString("en-US")} m`;

function empty(blocking: string[], zone: Zone | null = null, cards: RuleCard[] = []): SiteEvaluation {
  return {
    zone,
    blocking,
    support: "unsupported",
    use: null,
    intensity: null,
    openSpace: null,
    scenarios: [],
    cards,
    warnings: [],
  };
}

/**
 * Evaluate which rules apply to a plot and what limits they set.
 * Pure and deterministic: legal values come from /data/regulations, plot facts
 * from the input. Rules that depend on the proposed building are resolved per
 * height regime (scenario) here; a concrete building is checked by the
 * independent compliance engine in features/compliance.
 */
export function evaluateSite(input: SiteInput): SiteEvaluation {
  const { zoneMatch } = input;

  if (zoneMatch.status === "pending") return empty(["Checking which zone the plot is in…"]);
  if (zoneMatch.status === "outside" || zoneMatch.status === "unmapped") {
    return empty([
      "The plot is outside every published zone of the 2013 Bangkok Comprehensive Plan (e.g. military land, palace grounds, or outside Bangkok). No rules can be evaluated.",
    ]);
  }
  if (zoneMatch.status === "mixed") {
    const parts = zoneMatch.parts.map((p) => `${p.zone} ${(p.share * 100).toFixed(1)}%`);
    if (zoneMatch.unmappedM2 > 0.5) parts.push(`unmapped ${fmtM2(zoneMatch.unmappedM2)}`);
    return empty([
      `The plot spans more than one zone (${parts.join(", ")}). Each zone has different rules, and how they combine on a split plot is not modelled. Redraw the plot inside one zone.`,
    ]);
  }

  const code = zoneMatch.parts[0]?.zone;
  const zone = code ? getZone(code) : undefined;
  if (!zone) {
    return empty([
      `The plot is in zone ${code ?? "?"}, which this tool does not model. Only ย.9 (high-density residential) is supported.`,
    ]);
  }

  const rules = rulesForZone(zone);
  const bt = input.buildingType;
  const support = zone.supportedBuildingTypes.includes(bt)
    ? "supported"
    : zone.partiallySupportedBuildingTypes.includes(bt)
      ? "partial"
      : "unsupported";

  const use = evaluateUse(rules, input);
  const useRule = landUseRuleFor(rules, bt);

  if (support === "unsupported") {
    const cards = useRule ? [landUseCard(useRule, use)] : [];
    return empty(
      [`Building type “${bt}” is not supported in ${zone.code}: ${useRule?.interpretation ?? "no rules modelled."}`],
      zone,
      cards,
    );
  }
  if (use.permission === "prohibited") {
    return { ...empty([`${bt} is prohibited here: ${use.detail}`], zone, useRule ? [landUseCard(useRule, use)] : []), support };
  }

  // ── Intensity ────────────────────────────────────────────────────────────
  const farRule = findRule(rules, "far-max", (r) => r.layer === "zoning");
  if (!farRule) throw new Error(`Zone ${zone.code} has no zoning FAR rule`);
  const far = farRule.params.ratio;
  const farGfa = far * input.plotAreaM2;
  const bonus = findRule(rules, "far-bonus");
  const effMaxGfa = Math.min(farGfa, use.maxGfaM2 ?? Number.POSITIVE_INFINITY);

  // ── Open space ───────────────────────────────────────────────────────────
  const osrRule = findRule(rules, "osr-min-of-gfa");
  if (!osrRule) throw new Error(`Zone ${zone.code} has no OSR rule`);
  const floorRule = requireRule(rules, osrRule.params.floorRuleId, "open-space-min-of-plot");
  const residential = RESIDENTIAL.has(bt);
  const bcPercent = residential ? floorRule.params.residentialPercent : floorRule.params.nonResidentialPercent;
  const bcMinM2 = (bcPercent / 100) * input.plotAreaM2;
  const osrAtMax = (osrRule.params.percent / 100) * effMaxGfa;
  const requiredAtMax = Math.max(bcMinM2, osrAtMax);
  const permeable = findRule(rules, "permeable-min-of-open-space");
  const openSpace = {
    osrPercent: osrRule.params.percent,
    buildingControlPercentOfPlot: bcPercent,
    buildingControlMinM2: bcMinM2,
    requiredAtMaxGfaM2: requiredAtMax,
    governingAtMaxGfa: osrAtMax > bcMinM2 ? ("zoning-osr" as const) : ("building-control" as const),
    maxCoverageAtMaxGfaM2: Math.max(0, input.plotAreaM2 - requiredAtMax),
    permeableMinAtMaxGfaM2: ((permeable?.params.percent ?? 0) / 100) * requiredAtMax,
  };

  // ── Height regimes ───────────────────────────────────────────────────────
  const scenarios = buildScenarios(rules, input, effMaxGfa);

  const warnings: string[] = [
    "Every plot edge other than the road edge is assumed to adjoin private land. Mark a second road frontage by redrawing if needed (not yet supported).",
    "The road edge is assumed to be the road boundary, and road width is the right-of-way width you entered. Verify both with the district office.",
  ];
  if (zone.geography.note) warnings.push(`Zone boundary: ${zone.geography.note}`);
  if (input.nearestStationM === null && use.permission === "conditional") {
    warnings.push("Distance to the nearest mass-transit station is unknown, so the station exception could not be checked.");
  }
  if (support === "partial") {
    warnings.push(
      `${bt} is only partly supported: zoning use and envelope rules are evaluated, but rules specific to public/commercial buildings (e.g. ordinance ข้อ 52 (6)–(7)) are not.`,
    );
  }

  const evaluation: SiteEvaluation = {
    zone,
    blocking: [],
    support,
    use,
    intensity: {
      far,
      maxGfaM2: effMaxGfa,
      bonusCeilingGfaM2: farGfa * (1 + (bonus?.params.maxTotalPercent ?? 0) / 100),
    },
    openSpace,
    scenarios,
    cards: [],
    warnings,
  };
  evaluation.cards = buildCards(rules, input, evaluation);
  return evaluation;
}

function evaluateUse(rules: readonly Rule[], input: SiteInput): UseEvaluation {
  const rule = landUseRuleFor(rules, input.buildingType);
  if (!rule) return { permission: "prohibited", detail: "No use rule for this building type.", maxGfaM2: null };
  const p = rule.params;
  if (p.permission === "permitted") return { permission: "permitted", detail: "Not among the uses prohibited in this zone.", maxGfaM2: null };
  if (p.permission === "prohibited") return { permission: "prohibited", detail: rule.interpretation, maxGfaM2: null };

  const met: string[] = [];
  const missed: string[] = [];
  for (const ex of p.exceptions) {
    if (ex.kind === "road-row-min") {
      (input.roadWidthM >= ex.metres ? met : missed).push(`road right-of-way ≥ ${ex.metres} m (you entered ${input.roadWidthM} m)`);
    } else if (input.nearestStationM === null) {
      missed.push(`within ${ex.metres} m of a mass-transit station (distance unknown)`);
    } else {
      (input.nearestStationM <= ex.metres ? met : missed).push(
        `within ${ex.metres} m of a mass-transit station (nearest ≈ ${Math.round(input.nearestStationM)} m)`,
      );
    }
  }
  const t = p.threshold;
  if (met.length > 0 || !t) {
    return { permission: "permitted", detail: `Size limit lifted: ${met.join("; ")}.`, maxGfaM2: null };
  }
  const limit = t.metric === "rooms" ? `${t.above} rooms` : fmtM2(t.above);
  return {
    permission: "conditional",
    detail: `Allowed up to ${limit}. Larger needs one of: ${missed.join("; ")}.`,
    maxGfaM2: t.metric === "gfa-m2" ? t.above : null,
  };
}

function buildScenarios(rules: readonly Rule[], input: SiteInput, effMaxGfa: number): Scenario[] {
  const classes = requireRule(rules, "bc.classes", "building-classes").params;
  const road = requireRule(rules, "bc.road-setback", "road-setback-tiers").params;
  const openings = requireRule(rules, "bc.openings", "opening-boundary-setback").params;
  const around = requireRule(rules, "bc.around", "open-space-around").params;
  const hr = requireRule(rules, "bc.highrise-setback", "highrise-boundary-setback").params;
  const access = requireRule(rules, "bc.highrise-access", "highrise-road-access").params;
  const plane = requireRule(rules, "bc.height-road", "height-road-ratio").params;

  // Both regimes assume a building over 15 m (a condo of 5+ storeys), so the
  // tiered road setback, 3 m opening distance and 2 m all-round space apply.
  const roadSb = roadSetbackFromBoundary(road, input.roadWidthM, true);

  const edges = (openingsM: number, extra: { ruleId: string; metres: number }[]): EdgeSetback[] =>
    Array.from({ length: input.edgeCount }, (_, i) => {
      const isRoad = i === input.roadEdgeIndex;
      const components = [
        ...(isRoad ? [{ ruleId: "bc.road-setback", metres: roadSb.metres }] : [{ ruleId: "bc.openings", metres: openingsM }]),
        { ruleId: "bc.around", metres: around.aboveM },
        ...extra,
      ].filter((c) => c.metres > 0);
      const governing = components.reduce<{ ruleId: string; metres: number } | null>(
        (g, c) => (!g || c.metres > g.metres ? c : g),
        null,
      );
      return {
        edgeIndex: i,
        role: isRoad ? "road" : "neighbour",
        metres: governing?.metres ?? 0,
        governingRuleId: governing?.ruleId ?? null,
        components,
      };
    });

  // ข้อ 54 is per portion of wall: openings up to 9 m need 2 m, above 9 m need 3 m.
  const bandsFor = (extra: { ruleId: string; metres: number }[]): HeightBand[] => [
    { fromM: 0, toM: openings.lowerBandMaxHeightM, edgeSetbacks: edges(openings.lowerBandM, extra) },
    { fromM: openings.lowerBandMaxHeightM, toM: null, edgeSetbacks: edges(openings.upperBandM, extra) },
  ];

  const lowBands = bandsFor([]);
  const highBands = bandsFor([{ ruleId: "bc.highrise-setback", metres: hr.metres }]);
  const lowEdges = lowBands[0].edgeSetbacks;
  const highEdges = highBands[0].edgeSetbacks;
  const frontLine = (es: EdgeSetback[]) =>
    plane.ratio * (input.roadWidthM + (es[input.roadEdgeIndex]?.metres ?? 0));

  // High-rise access (MR 33 ข้อ 2)
  let highAvailable = true;
  let highReason: string | null = null;
  let highMaxGfa = effMaxGfa;
  let accessOutcome: Outcome = "pass";
  const smallTier = access.tiers[0];
  const bigTier = access.tiers[access.tiers.length - 1];
  const parts: string[] = [];
  if (input.roadFrontageM < access.minFrontageM) {
    highAvailable = false;
    accessOutcome = "fail";
    highReason = `Road frontage ${fmtM(input.roadFrontageM)} is under the ${access.minFrontageM} m required for a high-rise or extra-large building.`;
  } else if (input.roadWidthM < smallTier.minRowM) {
    highAvailable = false;
    accessOutcome = "fail";
    highReason = `Road right-of-way ${fmtM(input.roadWidthM)} is under the ${smallTier.minRowM} m required for a high-rise or extra-large building.`;
  } else {
    const tier = accessTier(access, effMaxGfa);
    if (input.roadWidthM < tier.minRowM && smallTier.maxGfaM2 !== null) {
      highMaxGfa = Math.min(effMaxGfa, smallTier.maxGfaM2);
      accessOutcome = "conditional";
      parts.push(
        `Road ${fmtM(input.roadWidthM)} allows up to ${fmtM2(smallTier.maxGfaM2)}; above that needs a right-of-way of ${bigTier.minRowM} m.`,
      );
    } else {
      parts.push(`Frontage ${fmtM(input.roadFrontageM)} ≥ ${access.minFrontageM} m and right-of-way ${fmtM(input.roadWidthM)} ≥ ${tier.minRowM} m.`);
    }
    parts.push("Not checked: the road must keep that width all the way to another qualifying public road.");
  }

  const lowMaxGfa = Math.min(effMaxGfa, classes.extraLargeMinGfaM2);
  return [
    {
      id: "low-rise",
      label: `Under ${classes.highRiseMinHeightM} m`,
      description: `Building over 15 m but under ${classes.highRiseMinHeightM} m and under ${fmtM2(classes.extraLargeMinGfaM2)}: ordinance setbacks apply, MR 33 does not.`,
      heightRangeM: { min: 0, max: classes.highRiseMinHeightM, maxExclusive: true },
      maxGfaM2: lowMaxGfa,
      maxGfaExclusive: classes.extraLargeMinGfaM2 <= effMaxGfa,
      edgeSetbacks: lowEdges,
      bands: lowBands,
      maxHeightM: classes.highRiseMinHeightM,
      maxHeightExclusive: true,
      heightPlane: { ratio: plane.ratio, roadWidthM: input.roadWidthM, roadEdgeIndex: input.roadEdgeIndex },
      heightAtFrontLineM: frontLine(lowEdges),
      access: { outcome: "not-applicable", detail: "High-rise road-access rules do not apply under 23 m and 10,000 m²." },
      available: true,
      unavailableReason: null,
    },
    {
      id: "high-rise",
      label: `${classes.highRiseMinHeightM} m and over`,
      description: `High-rise (≥ ${classes.highRiseMinHeightM} m) or extra-large (≥ ${fmtM2(classes.extraLargeMinGfaM2)}): MR 33 adds a 6 m clearance on every edge and road-access conditions.`,
      heightRangeM: { min: classes.highRiseMinHeightM, max: null, maxExclusive: false },
      maxGfaM2: highMaxGfa,
      maxGfaExclusive: false,
      edgeSetbacks: highEdges,
      bands: highBands,
      maxHeightM: null,
      maxHeightExclusive: false,
      heightPlane: { ratio: plane.ratio, roadWidthM: input.roadWidthM, roadEdgeIndex: input.roadEdgeIndex },
      heightAtFrontLineM: frontLine(highEdges),
      access: { outcome: accessOutcome, detail: highReason ?? parts.join(" ") },
      available: highAvailable,
      unavailableReason: highReason,
    },
  ];
}

function landUseCard(rule: Rule, use: UseEvaluation): RuleCard {
  return {
    ruleId: rule.id,
    name: rule.name,
    layer: rule.layer,
    category: rule.category,
    status: rule.status,
    value: rule.params.kind === "use" ? rule.params.permission : "—",
    result: use.permission === "permitted" ? "Permitted" : use.permission === "conditional" ? "Conditional" : "Prohibited",
    outcome: use.permission === "permitted" ? "pass" : use.permission === "conditional" ? "conditional" : "fail",
    explanation: `${use.detail} ${rule.interpretation}`,
    sources: rule.sources,
  };
}

function buildCards(rules: readonly Rule[], input: SiteInput, ev: SiteEvaluation): RuleCard[] {
  const cards: RuleCard[] = [];
  const low = ev.scenarios.find((s) => s.id === "low-rise")!;
  const high = ev.scenarios.find((s) => s.id === "high-rise")!;
  const roadIdx = input.roadEdgeIndex;

  for (const rule of rules) {
    if (rule.appliesTo.length && !rule.appliesTo.includes(input.buildingType)) continue;
    const base = {
      ruleId: rule.id,
      name: rule.name,
      layer: rule.layer,
      category: rule.category,
      status: rule.status,
      sources: rule.sources,
    };
    const p = rule.params;
    let card: Omit<RuleCard, keyof typeof base> | null = null;

    switch (p.kind) {
      case "use":
        cards.push(landUseCard(rule, ev.use!));
        continue;
      case "far-max":
        card =
          rule.layer === "zoning"
            ? {
                value: `≤ ${p.ratio} : 1`,
                result: `Max gross floor area ${fmtM2(ev.intensity!.maxGfaM2)}${
                  ev.use?.maxGfaM2 && ev.use.maxGfaM2 < p.ratio * input.plotAreaM2 ? " (capped by the use rule)" : ""
                }`,
                outcome: "info",
                explanation: rule.interpretation,
              }
            : {
                value: `≤ ${p.ratio} : 1`,
                result: `Not governing (zoning allows ${ev.intensity!.far} : 1)`,
                outcome: "not-applicable",
                explanation: rule.interpretation,
              };
        break;
      case "far-bonus":
        card = {
          value: `up to +${p.maxTotalPercent}% in total`,
          result: `Not applied. Ceiling with every bonus: ${fmtM2(ev.intensity!.bonusCeilingGfaM2)}`,
          outcome: "info",
          explanation: rule.interpretation,
        };
        break;
      case "osr-min-of-gfa": {
        const os = ev.openSpace!;
        card = {
          value: `≥ ${p.percent}% of total floor area, never below building control`,
          result: `At full FAR: open space ≥ ${fmtM2(os.requiredAtMaxGfaM2)}, so ground coverage ≤ ${fmtM2(os.maxCoverageAtMaxGfaM2)} (${
            os.governingAtMaxGfa === "zoning-osr" ? "zoning OSR governs" : "building-control minimum governs"
          })`,
          outcome: "info",
          explanation: rule.interpretation,
        };
        break;
      }
      case "permeable-min-of-open-space":
        card = {
          value: `≥ ${p.percent}% of open space`,
          result: `≥ ${fmtM2(ev.openSpace!.permeableMinAtMaxGfaM2)} permeable at full FAR`,
          outcome: "info",
          explanation: rule.interpretation,
        };
        break;
      case "open-space-min-of-plot":
        card = {
          value: `≥ ${p.residentialPercent}% of plot (residential), ≥ ${p.nonResidentialPercent}% (other)`,
          result: `≥ ${fmtM2(ev.openSpace!.buildingControlMinM2)} for this plot`,
          outcome: "info",
          explanation: rule.interpretation,
        };
        break;
      case "road-setback-tiers": {
        const rs = roadSetbackFromBoundary(p, input.roadWidthM, true);
        card = {
          value: rs.tierLabel,
          result: `${fmtM(rs.metres)} from the road edge (road ${fmtM(input.roadWidthM)})`,
          outcome: "info",
          explanation: rule.interpretation,
        };
        break;
      }
      case "height-road-ratio":
        card = {
          value: `height ≤ ${p.ratio} × distance to far side of road`,
          result: `≤ ${fmtM(low.heightAtFrontLineM)} at the under-23 m building line; ≤ ${fmtM(high.heightAtFrontLineM)} at the high-rise building line, rising ${p.ratio} m per metre further back`,
          outcome: "info",
          explanation: rule.interpretation,
        };
        break;
      case "opening-boundary-setback":
        card = {
          value: `${p.lowerBandM} m for storeys 1–${p.lowerBandMaxStoreys} up to ${p.lowerBandMaxHeightM} m; ${p.upperBandM} m from storey ${p.lowerBandMaxStoreys + 1} or above ${p.lowerBandMaxHeightM} m`,
          result: `${fmtM(p.lowerBandM)} up to ${p.lowerBandMaxHeightM} m, then ${fmtM(p.upperBandM)}, on ${input.edgeCount - 1} neighbouring edge(s); the envelope steps in at ${p.lowerBandMaxHeightM} m`,
          outcome: "info",
          explanation: rule.interpretation,
        };
        break;
      case "open-space-around":
        card = {
          value: `${p.belowOrEqualM} m (≤ ${p.thresholdHeightM} m); ${p.aboveM} m above`,
          result: `${fmtM(p.aboveM)} on every edge`,
          outcome: "info",
          explanation: rule.interpretation,
        };
        break;
      case "highrise-boundary-setback":
        card = {
          value: `≥ ${p.metres} m from neighbours and road`,
          result: `${fmtM(high.edgeSetbacks[roadIdx]?.metres ?? p.metres)} at the road edge, ${fmtM(p.metres)} elsewhere (high-rise only)`,
          outcome: "info",
          explanation: rule.interpretation,
        };
        break;
      case "highrise-road-access":
        card = {
          value: `frontage ≥ ${p.minFrontageM} m on right-of-way ≥ ${p.tiers.map((t) => `${t.minRowM} m${t.maxGfaM2 ? ` (≤ ${fmtM2(t.maxGfaM2)})` : ""}`).join(" / ")}`,
          result: high.access.outcome === "fail" ? "High-rise not possible on this plot" : high.access.outcome === "conditional" ? "High-rise possible with a floor-area cap" : "High-rise access satisfied",
          outcome: high.access.outcome,
          explanation: `${high.access.detail} ${rule.interpretation}`,
        };
        break;
      case "fire-access-road":
        card = {
          value: `${p.surfaceWidthM} m clear road around the building`,
          result: "Checked per design (fits inside the 6 m clearance)",
          outcome: "info",
          explanation: rule.interpretation,
        };
        break;
      case "building-classes":
        card = {
          value: `high-rise ≥ ${p.highRiseMinHeightM} m; extra-large ≥ ${fmtM2(p.extraLargeMinGfaM2)}`,
          result: "Decides which regime applies; see the height tabs",
          outcome: "info",
          explanation: rule.interpretation,
        };
        break;
      case "note":
        card = {
          value: "—",
          result: rule.status === "unknown" ? "Unresolved for this plot" : "Not modelled",
          outcome: "unknown",
          explanation: rule.interpretation,
        };
        break;
    }
    if (card) cards.push({ ...base, ...card });
  }
  return cards;
}
