import { rulesForZone } from "@/data/regulations/bangkok";
import type { Rule, SourceRef } from "@/data/regulations/schema";
import type {
  CheckStatus,
  ComplianceCheck,
  ComplianceReport,
  DesignGeometry,
  DesignMetrics,
  OverallStatus,
} from "@/features/designs/types";
import { MassingModel, distanceIntoPlot, type MassingSpec } from "@/features/envelope/lib/massing";
import { polygonArea } from "@/features/envelope/lib/setbacks";
import { isSelfIntersecting } from "@/features/plot/lib/validate";
import { fmtM, fmtM2 } from "@/features/regulations/engine/evaluate-site";
import { accessTier, classifyBuilding, findRule, landUseRuleFor, requireRule, roadSetbackFromBoundary, type BuildingClass } from "@/features/regulations/engine/rules";
import type { EdgeSetback, SiteEvaluation, SiteInput } from "@/features/regulations/engine/types";
import { areaOutside, distanceToSegment, totalArea, unionPolygons } from "@/lib/geo/polygons";
import { area } from "@/lib/geo/ring";
import type { Ring2 } from "@/types/geo";
import { mappedRoadKeepOut } from "@/features/roads/lib/keep-out";
import type { LocalRoad } from "@/features/roads/lib/roads";
import { RESTRICTION_LABEL } from "@/features/collisions/lib/collisions";
import type { RestrictionContext } from "@/features/collisions/lib/keep-out";

/**
 * Independent compliance checker.
 *
 * It sees only the plot, the site facts the user entered, and a finished
 * building (floors with footprints and heights). It does not know which
 * strategy, regime or inset produced the building. Every requirement is
 * derived again from /data/regulations using the building's own measured
 * height, storeys and floor area. So the checker can catch a generator bug,
 * and a design is never accepted because the generator made it.
 */

export interface ComplianceContext {
  plot: Ring2;
  site: SiteInput;
  /** Site-level results only: zone, use permission, blocking reasons. */
  evaluation: SiteEvaluation;
  /** Mapped public roads whose centreline runs through the plot (verified overlaps). */
  roads?: LocalRoad[];
  /** Mapped buildings, water, rail and restricted land on the plot (keep-out zones, local metres). */
  restrictions?: RestrictionContext;
}

const TOL_M = 0.02; // Clipper arc tolerance (0.01 m) plus rounding
const TOL_M2 = 0.05;
const RESIDENTIAL = new Set(["condo", "townhouse"]);

const pct = (v: number) => `${(Math.round(v * 10) / 10).toLocaleString("en-US")}%`;

export function measureDesign(plotAreaM2: number, g: DesignGeometry, maxGfa: { m2: number; exclusive: boolean }): DesignMetrics {
  const gfaM2 = g.floors.reduce((s, f) => s + f.areaM2, 0);
  const footprintM2 = totalArea(unionPolygons(g.floors.flatMap((f) => f.footprints)));
  const openSpaceM2 = Math.max(0, plotAreaM2 - footprintM2);
  const heightM = g.floors.length ? g.floors[g.floors.length - 1].toM : 0;
  const areas = g.floors.map((f) => f.areaM2).sort((a, b) => a - b);
  return {
    floorCount: g.floors.length,
    heightM,
    gfaM2,
    footprintM2,
    typicalFloorM2: areas.length ? areas[Math.floor(areas.length / 2)] : 0,
    far: plotAreaM2 > 0 ? gfaM2 / plotAreaM2 : 0,
    openSpaceM2,
    osrPercent: gfaM2 > 0 ? (openSpaceM2 / gfaM2) * 100 : 0,
    coverageRatio: plotAreaM2 > 0 ? footprintM2 / plotAreaM2 : 0,
    maxGfaM2: maxGfa.m2,
    maxGfaExclusive: maxGfa.exclusive,
    remainingGfaM2: maxGfa.m2 - gfaM2,
    utilisationPercent: maxGfa.m2 > 0 ? (gfaM2 / maxGfa.m2) * 100 : 0,
  };
}

/** Legal floor-area ceiling on this site: zoning FAR and any use-based cap. */
export function siteMaxGfa(ctx: ComplianceContext): { m2: number; exclusive: boolean; far: number } | null {
  const zone = ctx.evaluation.zone;
  if (!zone) return null;
  const rules = rulesForZone(zone);
  const far = findRule(rules, "far-max", (r) => r.layer === "zoning")?.params.ratio;
  if (far === undefined) return null;
  const farGfa = far * area(ctx.plot);
  const useCap = ctx.evaluation.use?.maxGfaM2 ?? Infinity;
  return { m2: Math.min(farGfa, useCap), exclusive: false, far };
}

interface Building {
  heightM: number;
  storeys: number;
  gfaM2: number;
  cls: BuildingClass;
  residential: boolean;
}

/** Setbacks the law requires on each edge for a building like this one, at floor-top height z. */
function requiredSetbacks(rules: readonly Rule[], ctx: ComplianceContext, b: Building, z: number, storey = 1): EdgeSetback[] {
  const road = requireRule(rules, "bc.road-setback", "road-setback-tiers").params;
  const openings = requireRule(rules, "bc.openings", "opening-boundary-setback").params;
  const around = requireRule(rules, "bc.around", "open-space-around").params;
  const hr = requireRule(rules, "bc.highrise-setback", "highrise-boundary-setback").params;
  const ex = road.exemptResidential;
  const exempt = b.residential && b.storeys <= ex.maxStoreys && b.heightM <= ex.maxHeightM && b.gfaM2 <= ex.maxAreaM2;
  const tiered = !exempt && (b.storeys > road.appliesAboveStoreys || b.heightM > road.appliesAboveHeightM || b.cls.large);
  const roadM = roadSetbackFromBoundary(road, ctx.site.roadWidthM, tiered).metres;
  // ข้อ 54: 2 m only for storeys 1–2 that are also at most 9 m; otherwise 3 m (conservative reading of overlapping conditions).
  const lower = z <= openings.lowerBandMaxHeightM + 1e-9 && storey <= openings.lowerBandMaxStoreys;
  const openingsM = lower ? openings.lowerBandM : openings.upperBandM;
  const aroundM = b.heightM <= around.thresholdHeightM ? around.belowOrEqualM : around.aboveM;
  const hrM = b.cls.highRise || b.cls.extraLarge ? hr.metres : 0;
  return Array.from({ length: ctx.plot.length }, (_, i) => {
    const isRoad = i === ctx.site.roadEdgeIndex;
    const components = [
      isRoad ? { ruleId: "bc.road-setback", metres: roadM } : { ruleId: "bc.openings", metres: openingsM },
      { ruleId: "bc.around", metres: aroundM },
      { ruleId: "bc.highrise-setback", metres: hrM },
    ].filter((c) => c.metres > 0);
    const gov = components.reduce<{ ruleId: string; metres: number } | null>((g, c) => (!g || c.metres > g.metres ? c : g), null);
    return { edgeIndex: i, role: isRoad ? "road" : "neighbour", metres: gov?.metres ?? 0, governingRuleId: gov?.ruleId ?? null, components };
  });
}

export function checkDesign(ctx: ComplianceContext, g: DesignGeometry): ComplianceReport {
  const checks: ComplianceCheck[] = [];
  const ev = ctx.evaluation;
  const plotAreaM2 = area(ctx.plot);
  const push = (c: Omit<ComplianceCheck, "sources"> & { sources?: SourceRef[] }) => checks.push({ sources: [], ...c });

  // ── Zoning applicability and use ─────────────────────────────────────────
  const zone = ev.zone;
  const zm = ev.blocking.length === 0 && zone !== null;
  push({
    id: "zoning",
    ruleId: null,
    category: "zoning",
    name: "Plot lies in a supported zone",
    required: "Wholly inside ย.9",
    actual: zone ? `Inside ${zone.code}` : ctx.site.zoneMatch.status,
    unit: "",
    status: zm ? "pass" : ctx.site.zoneMatch.status === "pending" ? "unknown" : "fail",
    explanation: zm ? "All rules below are the ones for this zone." : ev.blocking.join(" "),
    method: "Plot polygon intersected with the 2013 zoning map in local metres.",
    conditions: "Mixed-zone, unmapped and other-zone plots are not evaluated.",
  });
  if (!zone) return finish(checks, { highRise: false, extraLarge: false, large: false });
  const rules = rulesForZone(zone);

  // ── Measurements of the design itself ────────────────────────────────────
  const max = siteMaxGfa(ctx)!;
  const m = measureDesign(plotAreaM2, g, max);
  const classes = requireRule(rules, "bc.classes", "building-classes");
  const cls = classifyBuilding(classes.params, m.heightM, m.gfaM2);
  const b: Building = { heightM: m.heightM, storeys: m.floorCount, gfaM2: m.gfaM2, cls, residential: RESIDENTIAL.has(ctx.site.buildingType) };

  const useRule = landUseRuleFor(rules, ctx.site.buildingType);
  if (useRule) {
    const p = useRule.params;
    let status: CheckStatus = "pass";
    let actual = "Permitted";
    let explanation = useRule.interpretation;
    let deficit: number | undefined;
    if (p.permission === "prohibited") status = "fail";
    else if (p.permission === "conditional" && ev.use?.permission === "conditional" && p.threshold) {
      if (p.threshold.metric === "gfa-m2") {
        status = m.gfaM2 <= p.threshold.above ? "pass" : "fail";
        actual = fmtM2(m.gfaM2);
        deficit = m.gfaM2 - p.threshold.above;
      } else {
        status = "unknown";
        actual = "room count not designed";
        explanation = `${ev.use.detail} A massing study does not set the number of rooms, so this cannot be checked.`;
      }
    }
    push({
      id: "use",
      ruleId: useRule.id,
      category: "use",
      name: useRule.name,
      required: p.permission === "conditional" && p.threshold ? `${p.threshold.metric === "rooms" ? `≤ ${p.threshold.above} rooms` : `≤ ${fmtM2(p.threshold.above)}`} unless an exception is met` : p.permission,
      actual,
      unit: "",
      status: useRule.status === "verified" ? status : "unknown",
      explanation,
      method: "Use permission for the selected building type; size thresholds compared with the design's floor area.",
      conditions: ev.use?.detail ?? "",
      sources: useRule.sources,
      deficit,
    });
  }
  if (zone.partiallySupportedBuildingTypes.includes(ctx.site.buildingType)) {
    push({
      id: "type-coverage",
      ruleId: null,
      category: "unmodelled",
      name: "Rules specific to this building type",
      required: "All type-specific rules modelled",
      actual: "Partly modelled",
      unit: "",
      status: "unknown",
      explanation: `Only condominiums are fully supported. Rules specific to ${ctx.site.buildingType}s (e.g. hotel or office building regulations) are not modelled.`,
      method: "—",
      conditions: "",
    });
  }

  // ── Geometry validity and floor-area accounting ──────────────────────────
  const bad = g.floors.filter((f) => f.footprints.some((p) => [p.outer, ...p.holes].some((r) => r.length < 3 || isSelfIntersecting(r))));
  const recount = g.floors.reduce((s, f) => s + f.footprints.reduce((t, p) => t + polygonArea(p), 0), 0);
  const gaps = g.floors.filter((f, i) => i > 0 && Math.abs(f.fromM - g.floors[i - 1].toM) > 1e-6);
  push({
    id: "geometry",
    ruleId: null,
    category: "geometry",
    name: "Valid geometry and floor-area accounting",
    required: "Simple polygons; stacked floors; Σ floor areas = GFA",
    actual: `${bad.length} invalid floor(s); Σ ${fmtM2(recount)} vs GFA ${fmtM2(m.gfaM2)}`,
    unit: "",
    status: bad.length === 0 && gaps.length === 0 && Math.abs(recount - m.gfaM2) < 0.01 && g.floors.length > 0 ? "pass" : "fail",
    explanation: "Each floor's area is recomputed from its polygons (holes subtracted) and must match the stated total.",
    method: "Self-intersection test on every ring; shoelace area of every polygon; sum over floors.",
    conditions: "",
    floors: [...bad, ...gaps].map((f) => f.index),
  });

  // ── Intensity ────────────────────────────────────────────────────────────
  const farRule = findRule(rules, "far-max", (r) => r.layer === "zoning")!;
  push({
    id: "far",
    ruleId: farRule.id,
    category: "intensity",
    name: "Floor area ratio (FAR)",
    required: `≤ ${farRule.params.ratio} : 1`,
    actual: `${m.far.toFixed(2)} : 1`,
    unit: "ratio",
    status: m.far <= farRule.params.ratio + 1e-9 ? "pass" : "fail",
    explanation: `${fmtM2(m.gfaM2)} of floor area on ${fmtM2(plotAreaM2)} of plot.`,
    method: "Total floor area (sum of floor polygons) ÷ plot area.",
    conditions: "FAR bonuses (clauses 51–57) are not applied. Floor-area exclusions (e.g. parking) are not applied because they were not verified.",
    sources: farRule.sources,
    deficit: m.gfaM2 - farRule.params.ratio * plotAreaM2,
  });
  push({
    id: "gfa",
    ruleId: farRule.id,
    category: "intensity",
    name: "Maximum gross floor area",
    required: `≤ ${fmtM2(max.m2)}`,
    actual: fmtM2(m.gfaM2),
    unit: "m²",
    status: m.gfaM2 <= max.m2 + 1e-6 ? "pass" : "fail",
    explanation: `The lower of FAR × plot (${fmtM2(farRule.params.ratio * plotAreaM2)}) and any cap from the use rule. ${fmtM2(Math.max(0, max.m2 - m.gfaM2))} of allowance left (${pct(m.utilisationPercent)} used).`,
    method: "Sum of floor polygon areas.",
    conditions: "",
    sources: farRule.sources,
    deficit: m.gfaM2 - max.m2,
  });
  const hrFar = requireRule(rules, "bc.highrise-far", "far-max");
  push({
    id: "hr-far",
    ruleId: hrFar.id,
    category: "intensity",
    name: hrFar.name,
    required: `≤ ${hrFar.params.ratio} : 1`,
    actual: `${m.far.toFixed(2)} : 1`,
    unit: "ratio",
    status: cls.highRise || cls.extraLarge ? (m.far <= hrFar.params.ratio ? "pass" : "fail") : "not-applicable",
    explanation: cls.highRise || cls.extraLarge ? "Applies because the design is high-rise or extra-large." : "The design is neither high-rise nor extra-large.",
    method: "Same FAR as above.",
    conditions: "High-rise (≥ 23 m) or extra-large (≥ 10,000 m²) only.",
    sources: hrFar.sources,
  });

  // ── Open space ───────────────────────────────────────────────────────────
  const osr = findRule(rules, "osr-min-of-gfa")!;
  const bcOpen = requireRule(rules, osr.params.floorRuleId, "open-space-min-of-plot");
  const bcPercent = b.residential ? bcOpen.params.residentialPercent : bcOpen.params.nonResidentialPercent;
  const bcReq = (bcPercent / 100) * plotAreaM2;
  const osrReq = (osr.params.percent / 100) * m.gfaM2;
  push({
    id: "open-space-bc",
    ruleId: bcOpen.id,
    category: "open-space",
    name: bcOpen.name,
    required: `≥ ${fmtM2(bcReq)} (${bcPercent}% of plot)`,
    actual: `${fmtM2(m.openSpaceM2)} (${pct((m.openSpaceM2 / plotAreaM2) * 100)})`,
    unit: "m²",
    status: m.openSpaceM2 + TOL_M2 >= bcReq ? "pass" : "fail",
    explanation: "Open space is plot area not covered by the building in plan (all floors projected to the ground).",
    method: "Plot area − area of the union of all floor polygons.",
    conditions: b.residential ? "Residential building: 30% of the plot." : "Non-residential building: 10% of the plot.",
    sources: bcOpen.sources,
    deficit: bcReq - m.openSpaceM2,
  });
  push({
    id: "osr",
    ruleId: osr.id,
    category: "open-space",
    name: osr.name,
    required: `≥ ${osr.params.percent}% of floor area (${fmtM2(osrReq)})`,
    actual: `${pct(m.osrPercent)} (${fmtM2(m.openSpaceM2)})`,
    unit: "%",
    status: m.openSpaceM2 + TOL_M2 >= osrReq ? "pass" : "fail",
    explanation: "The plan defines OSR as open space as a share of total floor area, not of plot area.",
    method: "(Plot area − building coverage) ÷ total floor area × 100.",
    conditions: "Applies in addition to the building-control minimum; the larger requirement governs.",
    sources: osr.sources,
    deficit: osrReq - m.openSpaceM2,
  });
  const permeable = findRule(rules, "permeable-min-of-open-space");
  if (permeable) {
    const need = (permeable.params.percent / 100) * Math.max(osrReq, bcReq);
    const fits = m.openSpaceM2 + TOL_M2 >= need;
    push({
      id: "permeable",
      ruleId: permeable.id,
      category: "open-space",
      name: permeable.name,
      required: `≥ ${fmtM2(need)} planted`,
      actual: fits ? `Room for it (${fmtM2(m.openSpaceM2)} open)` : `Only ${fmtM2(m.openSpaceM2)} open`,
      unit: "m²",
      status: fits ? "unknown" : "fail",
      explanation: fits
        ? "The open space can hold the planted area, but a massing study does not lay out landscaping. Confirm with a site plan."
        : "There is not enough open space to hold the required planted area.",
      method: "Required planted area compared with the available open space.",
      conditions: "",
      sources: permeable.sources,
    });
  }
  push({
    id: "coverage",
    ruleId: null,
    category: "open-space",
    name: "Building coverage limit",
    required: "No separate coverage cap in ย.9",
    actual: `${pct(m.coverageRatio * 100)} of plot`,
    unit: "%",
    status: "not-applicable",
    explanation: "Coverage is limited only through the open-space rules above.",
    method: "Union of floor polygons ÷ plot area.",
    conditions: "",
  });

  // ── Classification and road access ───────────────────────────────────────
  push({
    id: "class",
    ruleId: classes.id,
    category: "classification",
    name: "Building classification (from the design's measurements)",
    required: `High-rise ≥ ${classes.params.highRiseMinHeightM} m; extra-large ≥ ${fmtM2(classes.params.extraLargeMinGfaM2)}`,
    actual: `${fmtM(m.heightM)}, ${fmtM2(m.gfaM2)} → ${cls.highRise ? "high-rise" : cls.extraLarge ? "extra-large" : cls.large ? "large building" : "ordinary building"}`,
    unit: "",
    status: "pass",
    explanation: "Determines which rules apply below. Thresholds are inclusive (ตั้งแต่).",
    method: "Height to the top of the last floor; GFA as summed above.",
    conditions: "Parapets and rooftop structures are not modelled.",
    sources: classes.sources,
  });
  const access = requireRule(rules, "bc.highrise-access", "highrise-road-access");
  const needsAccess = cls.highRise || cls.extraLarge;
  const tier = accessTier(access.params, m.gfaM2);
  const accessOk = ctx.site.roadFrontageM >= access.params.minFrontageM && ctx.site.roadWidthM >= tier.minRowM;
  push({
    id: "access",
    ruleId: access.id,
    category: "access",
    name: access.name,
    required: `Frontage ≥ ${access.params.minFrontageM} m on a road ≥ ${tier.minRowM} m`,
    actual: `Frontage ${fmtM(ctx.site.roadFrontageM)}, road ${fmtM(ctx.site.roadWidthM)}`,
    unit: "m",
    status: needsAccess ? (accessOk ? "pass" : "fail") : "not-applicable",
    explanation: needsAccess ? "Road width tier depends on the design's floor area (above 30,000 m² needs 18 m)." : "Only high-rise and extra-large buildings have these access rules.",
    method: "Road-edge length and the entered right-of-way.",
    conditions: "Right-of-way width as entered by the user (assumption A-05).",
    sources: access.sources,
  });
  push({
    id: "access-continuity",
    ruleId: access.id,
    category: "access",
    name: "Access road continues to a road of the same width",
    required: "Road keeps the required width to another public road",
    actual: "Not known",
    unit: "",
    status: needsAccess ? "unknown" : "not-applicable",
    explanation: "Needs a road survey beyond the plot.",
    method: "—",
    conditions: "High-rise and extra-large only.",
    sources: access.sources,
  });
  const fire = requireRule(rules, "bc.fire-road", "fire-access-road");
  push({
    id: "fire-road",
    ruleId: fire.id,
    category: "access",
    name: fire.name,
    required: `${fire.params.surfaceWidthM} m wide road around the building`,
    actual: "Site layout not designed",
    unit: "",
    status: needsAccess ? "unknown" : "not-applicable",
    explanation: "Needs a site plan with a trafficable fire-engine route.",
    method: "—",
    conditions: "High-rise and extra-large only.",
    sources: fire.sources,
  });

  // ── Setbacks (per rule, per floor, per edge) ─────────────────────────────
  const plot = ctx.plot;
  const edge = (i: number) => [plot[i], plot[(i + 1) % plot.length]] as const;
  const setbackRules: { ruleId: string; name: string }[] = [
    { ruleId: "bc.road-setback", name: "Road setback" },
    { ruleId: "bc.openings", name: "Window distance from neighbouring land" },
    { ruleId: "bc.around", name: "Open space around the building" },
    { ruleId: "bc.highrise-setback", name: "High-rise clearance" },
  ];
  for (const sr of setbackRules) {
    const rule = rules.find((r) => r.id === sr.ruleId)!;
    let worst = Infinity;
    let worstReq = 0;
    let worstActual = Infinity;
    let worstFloor = -1;
    const failing = new Set<number>();
    const reqs = new Set<number>();
    for (const f of g.floors) {
      const req = requiredSetbacks(rules, ctx, b, f.toM, f.index + 1);
      req.forEach((e) => {
        const c = e.components.find((x) => x.ruleId === sr.ruleId);
        if (!c) return;
        reqs.add(c.metres);
        const [a, bb] = edge(e.edgeIndex);
        const d = distanceToSegment(f.footprints, a, bb);
        if (d - c.metres < worst) {
          worst = d - c.metres;
          worstReq = c.metres;
          worstActual = d;
          worstFloor = f.index;
        }
        if (d < c.metres - TOL_M) failing.add(f.index);
      });
    }
    const applies = reqs.size > 0;
    push({
      id: `setback:${sr.ruleId}`,
      ruleId: sr.ruleId,
      category: "setback",
      name: rule.name,
      required: applies ? `≥ ${[...reqs].sort((x, y) => x - y).map((v) => fmtM(v)).join(" / ")}` : "—",
      actual: applies ? `closest ${fmtM(worstActual)} (needs ${fmtM(worstReq)})` : "—",
      unit: "m",
      status: !applies ? "not-applicable" : failing.size ? "fail" : "pass",
      explanation: applies
        ? `Checked on every floor against every edge this rule governs.${failing.size ? ` Floors ${[...failing].map((i) => i + 1).join(", ")} are too close.` : ""}`
        : "This rule does not apply to a building of this size.",
      method: "Exact minimum distance between each floor polygon and each plot edge segment.",
      conditions: rule.interpretation,
      sources: rule.sources,
      floors: [...failing],
      closestFloor: applies && worstFloor >= 0 ? worstFloor : undefined,
      deficit: applies ? -worst : 0,
    });
  }

  // ── Sky plane (height vs road) ───────────────────────────────────────────
  const plane = requireRule(rules, "bc.height-road", "height-road-ratio");
  let worstOver = -Infinity;
  const overFloors: number[] = [];
  let atTop = { allowed: Infinity, top: 0, index: -1 };
  for (const f of g.floors) {
    const minD = Math.min(...f.footprints.flatMap((p) => p.outer).map((v) => distanceIntoPlot(plot, ctx.site.roadEdgeIndex, v)));
    const allowed = plane.params.ratio * (ctx.site.roadWidthM + minD);
    if (f.toM - allowed > worstOver) {
      worstOver = f.toM - allowed;
      atTop = { allowed, top: f.toM, index: f.index };
    }
    if (f.toM > allowed + TOL_M) overFloors.push(f.index);
  }
  push({
    id: "sky-plane",
    ruleId: plane.id,
    category: "height",
    name: "Maximum height: road sky plane",
    required: `height ≤ ${plane.params.ratio} × distance to far side of road`,
    actual: g.floors.length ? `tightest floor: top ${fmtM(atTop.top)} vs allowed ${fmtM(atTop.allowed)}` : "—",
    unit: "m",
    status: overFloors.length ? "fail" : "pass",
    explanation: overFloors.length ? `Floors ${overFloors.map((i) => i + 1).join(", ")} break the plane.` : "Every floor top lies under the plane at its closest point to the road.",
    method: "For each floor, the nearest footprint vertex to the road line gives the plane height there; the floor top must not exceed it.",
    conditions: "Far side of the road assumed parallel to the road edge at the entered width (A-13).",
    sources: plane.sources,
    floors: overFloors,
    closestFloor: atTop.index >= 0 ? atTop.index : undefined,
    deficit: worstOver,
  });
  const areaRule = rules.find((r) => r.id === "bc.area-restrictions");
  push({
    id: "height-other",
    ruleId: areaRule?.id ?? null,
    category: "height",
    name: "Other height limits (area ordinances, aviation)",
    required: "Not established for this plot",
    actual: fmtM(m.heightM),
    unit: "m",
    status: "unknown",
    explanation: areaRule?.interpretation ?? "Not established.",
    method: "—",
    conditions: "",
    sources: areaRule?.sources ?? [],
  });

  // ── Containment: plot and the legal envelope for THIS building ───────────
  const openingsP = requireRule(rules, "bc.openings", "opening-boundary-setback").params;
  const spec: MassingSpec = {
    id: cls.highRise || cls.extraLarge ? "high-rise" : "low-rise",
    bands: [
      { fromM: 0, toM: openingsP.lowerBandMaxHeightM, edgeSetbacks: requiredSetbacks(rules, ctx, b, openingsP.lowerBandMaxHeightM) },
      { fromM: openingsP.lowerBandMaxHeightM, toM: null, edgeSetbacks: requiredSetbacks(rules, ctx, b, Infinity) },
    ],
    heightPlane: { ratio: plane.params.ratio, roadWidthM: ctx.site.roadWidthM, roadEdgeIndex: ctx.site.roadEdgeIndex },
    maxHeightM: null,
    maxHeightExclusive: false,
  };
  const model = new MassingModel(plot, spec);
  const outsidePlot: number[] = [];
  const outsideEnv: number[] = [];
  let worstOutside = 0;
  for (const f of g.floors) {
    if (areaOutside(f.footprints, [{ outer: plot, holes: [] }]) > TOL_M2) outsidePlot.push(f.index);
    const out = areaOutside(f.footprints, model.footprintAt(f.toM).footprints);
    worstOutside = Math.max(worstOutside, out);
    if (out > TOL_M2) outsideEnv.push(f.index);
  }
  push({
    id: "contain-plot",
    ruleId: null,
    category: "geometry",
    name: "Building stays inside the plot",
    required: "0 m² outside",
    actual: outsidePlot.length ? `${outsidePlot.length} floor(s) cross the boundary` : "0 m² outside",
    unit: "m²",
    status: outsidePlot.length ? "fail" : "pass",
    explanation: "Each floor polygon is clipped against the plot outline.",
    method: "Polygon difference (floor − plot), area summed.",
    conditions: "",
    floors: outsidePlot,
  });
  push({
    id: "contain-envelope",
    ruleId: null,
    category: "geometry",
    name: "Every floor inside its permitted envelope",
    required: "0 m² outside the space allowed at that height",
    actual: `${fmtM2(worstOutside)} outside (worst floor)`,
    unit: "m²",
    status: outsideEnv.length ? "fail" : "pass",
    explanation: "The envelope is rebuilt here from the rules for a building of this measured class and height, independent of how the design was generated.",
    method: "For each floor: area of (floor − allowed footprint at the floor's top), allowing 0.05 m² for rounding.",
    conditions: "Combines all setbacks above and the sky plane.",
    floors: outsideEnv,
  });

  // ── Mapped public roads through the plot ─────────────────────────────────
  {
    const road = requireRule(rules, "bc.road-setback", "road-setback-tiers").params;
    const ex = road.exemptResidential;
    const exempt = b.residential && b.storeys <= ex.maxStoreys && b.heightM <= ex.maxHeightM && b.gfaM2 <= ex.maxAreaM2;
    const tiered = !exempt && (b.storeys > road.appliesAboveStoreys || b.heightM > road.appliesAboveHeightM || b.cls.large);
    const keep = mappedRoadKeepOut(plot, ctx.roads, ev, tiered);
    const zone = keep.flatMap((k) => k.polygons);
    const onRoad: number[] = [];
    let worst = 0;
    for (const f of g.floors) {
      const inside = totalArea(f.footprints) - areaOutside(f.footprints, zone);
      worst = Math.max(worst, inside);
      if (inside > TOL_M2) onRoad.push(f.index);
    }
    const names = (ctx.roads ?? []).map((r) => `${r.label} (${fmtM(r.widthM)} wide, ${r.widthSource === "entered" ? "as entered" : "estimated"})`).join(", ");
    push({
      id: "road-clear",
      ruleId: "bc.road-setback",
      category: "geometry",
      name: "No floor on a mapped public road or in its road setback",
      required: ctx.roads?.length ? "0 m² on the road or within its ข้อ 50 setback" : "—",
      actual: ctx.roads?.length ? `${fmtM2(worst)} (worst floor)` : "No mapped road crosses the plot",
      unit: "m²",
      status: !ctx.roads?.length ? "not-applicable" : onRoad.length ? "fail" : "pass",
      explanation: ctx.roads?.length
        ? `A mapped road runs through the plot: ${names}. Its position is OSM data; its boundary is the centreline ± half the width.`
        : "No mapped road centreline runs through the plot. Roads beside the plot are covered by the road-edge setback.",
      method: "Keep-out zone rebuilt here from the road centrelines: corridor of half the road width plus the road setback for this building's measured height and class; area of each floor inside it.",
      conditions: "Road widths not entered by the user are estimated from the road class.",
      floors: onRoad,
    });
  }

  // ── Mapped restrictions: existing buildings, water, rail, restricted land ──
  {
    const r = ctx.restrictions;
    const zones = (r?.zones ?? []).filter((z) => z.polygons.length);
    const hits: string[] = [];
    const floors = new Set<number>();
    let worst = 0;
    for (const z of zones) {
      let kindWorst = 0;
      for (const f of g.floors) {
        const inside = totalArea(f.footprints) - areaOutside(f.footprints, z.polygons);
        kindWorst = Math.max(kindWorst, inside);
        if (inside > TOL_M2) floors.add(f.index);
      }
      worst = Math.max(worst, kindWorst);
      if (kindWorst > TOL_M2) hits.push(`${RESTRICTION_LABEL[z.kind].toLowerCase()} (${fmtM2(kindWorst)}: ${z.labels.slice(0, 3).join(", ")})`);
    }
    const incomplete = !r || r.status.buildings !== "ready" || r.status.tiles !== "ready";
    const onPlot = zones.map((z) => `${RESTRICTION_LABEL[z.kind].toLowerCase()} ${fmtM2(totalArea(z.polygons))}`).join(", ");
    const demolished = r?.demolished.length ? ` ${r.demolished.length} existing building(s) marked for demolition / redevelopment are allowed to be built over.` : "";
    push({
      id: "collision-clear",
      ruleId: null,
      category: "geometry",
      name: "No floor on a mapped existing building, water body, railway or restricted land",
      required: "0 m² overlapping a mapped restriction",
      actual: hits.length ? `${fmtM2(worst)} (worst floor)` : zones.length ? `0 m² (on the plot: ${onPlot})` : "No mapped restriction on the plot",
      unit: "m²",
      status: hits.length ? "fail" : incomplete ? "unknown" : "pass",
      explanation: hits.length
        ? `The building overlaps ${hits.join("; ")}. Mark an existing building for demolition if it is to be redeveloped; water, rail and restricted land cannot be built on.${demolished}`
        : incomplete
          ? `Not every map source around the plot was loaded (${!r ? "no data" : [r.status.buildings !== "ready" && "existing buildings", r.status.tiles !== "ready" && "water / rail"].filter(Boolean).join(", ")}), so overlaps cannot be ruled out.${demolished}`
          : `Clear of every mapped restriction.${demolished}`,
      method: "Area of each floor inside the keep-out zones (plot ∩ mapped feature, found with Turf.js in lng/lat and converted to the plot's local metres).",
      conditions:
        "MAPPED, not legally verified: OpenStreetMap / OpenMapTiles positions, good to a few metres; canal and railway widths are assumed. A cadastral survey is needed for legal boundaries. Any legal setback from a waterway or railway is not modelled.",
      floors: [...floors].sort((a, b) => a - b),
    });
  }

  // ── Known rules that are not modelled ────────────────────────────────────
  const other = rules.find((r) => r.id === "bc.other-unsupported");
  push({
    id: "unmodelled",
    ruleId: other?.id ?? null,
    category: "unmodelled",
    name: other?.name ?? "Other building rules",
    required: "Parking, EIA, fire systems, unit sizes",
    actual: "Not evaluated",
    unit: "",
    status: "unknown",
    explanation: "These rules apply to real projects but are outside this tool. They can reduce the buildable floor area.",
    method: "—",
    conditions: "",
    sources: other?.sources ?? [],
  });

  return finish(checks, cls);
}

function finish(checks: ComplianceCheck[], measuredClass: BuildingClass): ComplianceReport {
  const counts: Record<CheckStatus, number> = { pass: 0, fail: 0, unknown: 0, "not-applicable": 0 };
  for (const c of checks) counts[c.status]++;
  const status: OverallStatus = counts.fail > 0 ? "fails" : counts.unknown > 0 ? "cannot-confirm" : "passes-evaluated";
  return { checks, status, counts, measuredClass };
}
