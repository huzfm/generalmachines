import { BUILDING_CONTROL_RULES } from "@/data/regulations/bangkok/building-control";
import { mappedRoadKeepOut } from "@/features/roads/lib/keep-out";
import { BLOCKING_SHARE, RESTRICTION_LABEL } from "@/features/collisions/lib/collisions";
import { checkDesign, measureDesign, siteMaxGfa, type ComplianceContext } from "@/features/compliance/check-design";
import { MassingModel, type Envelope3D } from "@/features/envelope/lib/massing";
import { fmtM, fmtM2 } from "@/features/regulations/engine/evaluate-site";
import type { Scenario, ScenarioId } from "@/features/regulations/engine/types";
import { insetPolygons, openPolygons, perimeter, totalArea, unionPolygons } from "@/lib/geo/polygons";
import type { Polygon2, Ring2, Vec2 } from "@/types/geo";
import { shapeLowRiseStack, type FormFrame } from "./form";
import type { Adjustment, ComplianceReport, Design, DesignFloor, DesignGeometry, DesignId, DesignParams } from "../types";

/**
 * Procedural, deterministic building concepts.
 *
 * Every floor plate is cut from the legal envelope at that floor's height
 * (so it follows the real plot, steps with the setbacks and stays under the
 * sky plane), then shrunk by a strategy-specific uniform inset. No dimension
 * is fixed in advance: the plate shape comes from the plot and the rules, and
 * the number of floors from the floor-area cap and the envelope.
 *
 * The result is checked by the independent compliance engine. Failures are
 * fed back into the parameters (fewer floors, more inset) for a bounded
 * number of rounds.
 */

/** Plate pieces smaller than this are slivers, not usable floor space (design assumption, D-01). */
export const MIN_PIECE_M2 = 25;
/** Parts of a plate narrower than this are dropped: no usable room fits (design assumption, D-02). */
export const MIN_PLATE_WIDTH_M = 6;
export const MAX_ADJUST_ITERATIONS = 25;
/**
 * Design B keeps full-width plates unless they use less than this share of the
 * floor-area allowance (e.g. one huge storey, because a second one would cross
 * the cap). Only then does it shrink the plates to add floors.
 */
export const WIDE_FILL_BELOW_UTILISATION = 0.85;
const BISECTION_STEPS = 18;

export interface DesignContext extends ComplianceContext {
  floorHeightM: number;
}

interface Regime {
  scenario: Scenario;
  envelope: Envelope3D;
  frame: FormFrame;
}

/** Shapes a whole stack of floors (ground first). Must only remove area from each floor. */
type StackShaper = (floors: DesignFloor[]) => DesignFloor[];

function pointInRing(p: Vec2, ring: Ring2): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i];
    const b = ring[j];
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * Floor plates for a regime and inset, before any floor-area cap: one per
 * envelope floor, limited to the single building mass grown from the largest
 * ground-floor piece. A plot whose setbacks split it gets one building on its
 * largest part. The spacing rules between separate buildings are not modelled.
 */
const openingsRule = BUILDING_CONTROL_RULES.find((r) => r.id === "bc.openings")!.params;
if (openingsRule.kind !== "opening-boundary-setback") throw new Error("bc.openings has unexpected parameters");
const OPENINGS = openingsRule;

class PlateSource {
  private cache = new Map<string, Polygon2[]>();
  constructor(
    readonly regime: Regime,
    readonly floorHeightM: number,
    readonly shape: StackShaper | null = null,
  ) {}

  plates(insetM: number): DesignFloor[] {
    const key = insetM.toFixed(4);
    const env = this.regime.envelope;
    const floors: DesignFloor[] = [];
    if (env.empty || !(this.floorHeightM > 0)) return floors;
    let region: Ring2 | null = null;
    for (let i = 0; ; i++) {
      const fromM = i * this.floorHeightM;
      const toM = fromM + this.floorHeightM;
      if (env.topExclusive ? toM >= env.topM - 1e-9 : toM > env.topM + 1e-9) break;
      // ข้อ 54: from the 3rd storey, openings need the upper-band distance even below 9 m. The envelope
      // only steps by height, so such a storey is cut from the section just above the band change
      // (sections shrink with height, so that plate also lies within the section at its real top).
      const cutM = i + 1 > OPENINGS.lowerBandMaxStoreys ? Math.max(toM, OPENINGS.lowerBandMaxHeightM + 1e-6) : toM;
      const si = env.sections.findIndex((s) => cutM > s.fromM + 1e-9 && cutM <= s.toM + 1e-9);
      if (si < 0) break;
      const ck = `${si}:${key}`;
      let plate = this.cache.get(ck);
      if (!plate) {
        plate = openPolygons(insetPolygons(env.sections[si].footprints, insetM), MIN_PLATE_WIDTH_M / 2).filter(
          (p) => totalArea([p]) >= MIN_PIECE_M2,
        );
        this.cache.set(ck, plate);
      }
      if (!region) {
        const largest = [...plate].sort((a, b) => totalArea([b]) - totalArea([a]))[0];
        if (!largest) break;
        region = largest.outer;
      }
      const r: Ring2 = region;
      const mine = plate.filter((p) => pointInRing(p.outer[0], r) || p.outer.some((v) => pointInRing(v, r)));
      const areaM2 = totalArea(mine);
      if (areaM2 < MIN_PIECE_M2) break;
      floors.push({ index: i, fromM, toM, footprints: mine, areaM2 });
    }
    return floors;
  }
}

function applyCap(plates: DesignFloor[], cap: { m2: number; exclusive: boolean }, maxFloors: number | null): DesignFloor[] {
  const out: DesignFloor[] = [];
  let sum = 0;
  for (const f of plates) {
    if (maxFloors !== null && out.length >= maxFloors) break;
    const next = sum + f.areaM2;
    if (cap.exclusive ? next >= cap.m2 - 1e-6 : next > cap.m2 + 1e-6) break;
    out.push(f);
    sum = next;
  }
  return out;
}

function regimeCap(s: Scenario, ctx: DesignContext) {
  const site = siteMaxGfa(ctx);
  const m2 = Math.min(s.maxGfaM2, site?.m2 ?? Infinity);
  return { m2, exclusive: s.maxGfaExclusive && m2 === s.maxGfaM2 };
}

interface Built {
  geometry: DesignGeometry;
  report: ComplianceReport;
}

const underCap = (floors: DesignFloor[], cap: { m2: number; exclusive: boolean }) => {
  const sum = floors.reduce((s, f) => s + f.areaM2, 0);
  return cap.exclusive ? sum < cap.m2 - 1e-6 : sum <= cap.m2 + 1e-6;
};

/**
 * Floors for the given parameters. With a form (B), the capped stack is shaped as a whole; shaping frees
 * floor area, so storeys are added back while the shaped stack stays under the cap and inside the envelope.
 */
function stackFor(src: PlateSource, params: DesignParams, cap: { m2: number; exclusive: boolean }): DesignFloor[] {
  const plates = src.plates(params.insetM);
  let floors = applyCap(plates, cap, params.maxFloors);
  if (!src.shape) return floors;
  floors = src.shape(floors);
  for (let n = floors.length + 1; n <= plates.length && (params.maxFloors === null || n <= params.maxFloors); n++) {
    const cand = src.shape(plates.slice(0, n));
    if (cand.length < n || !underCap(cand, cap)) break;
    floors = cand;
  }
  return floors;
}

function build(src: PlateSource, params: DesignParams, ctx: DesignContext): Built {
  const cap = regimeCap(src.regime.scenario, ctx);
  const floors = stackFor(src, params, cap);
  const geometry: DesignGeometry = { floors, floorHeightM: ctx.floorHeightM };
  return { geometry, report: checkDesign(ctx, geometry) };
}

/**
 * Largest inset at which the envelope still holds the floor-area target
 * (bisection: capacity falls as the inset grows). The target sits 0.5% under
 * the cap so that whole floors fit under it instead of the top floor being cut.
 */
function slimmestInset(src: PlateSource, cap: { m2: number; exclusive: boolean }): number {
  const capacity = (d: number) => src.plates(d).reduce((s, f) => s + f.areaM2, 0);
  const target = cap.m2 * 0.995;
  if (!Number.isFinite(target) || capacity(0) < target) return 0;
  const ground = src.regime.envelope.sections[0]?.footprints ?? [];
  let lo = 0;
  let hi = Math.max(1, Math.sqrt(totalArea(ground)) / 2);
  for (let i = 0; i < BISECTION_STEPS; i++) {
    const mid = (lo + hi) / 2;
    if (capacity(mid) >= target) lo = mid;
    else hi = mid;
  }
  // Round up to whole centimetres (deterministic, printable). This lowers capacity by a hair and keeps it under the cap.
  const up = Math.ceil(lo * 100) / 100;
  return capacity(up) >= target * 0.995 ? up : Math.floor(lo * 100) / 100;
}

/**
 * Bounded repair loop: run the checker, translate the first fixable failure
 * into a parameter change, rebuild, and check again. Stops when nothing fails,
 * when a failure cannot be fixed by these levers, after MAX_ADJUST_ITERATIONS,
 * or when an action would not change anything.
 */
function adjust(src: PlateSource, start: DesignParams, ctx: DesignContext): { params: DesignParams; built: Built; log: Adjustment[]; stuck: string[] } {
  let params = { ...start };
  let built = build(src, params, ctx);
  const log: Adjustment[] = [];
  const classes = { highRise: 23, extraLarge: 10_000 };
  for (let it = 1; it <= MAX_ADJUST_ITERATIONS; it++) {
    const fails = built.report.checks.filter((c) => c.status === "fail");
    if (!fails.length || !built.geometry.floors.length) return { params, built, log, stuck: [] };
    const floors = built.geometry.floors;
    const byId = (id: string) => fails.find((c) => c.id === id);
    const next = { ...params };
    let trigger = "";
    let action = "";

    const cls = built.report.measuredClass;
    // Floor-area failures, including a use cap such as offices over 10,000 m².
    const intensity = fails.filter((c) => (c.category === "intensity" || c.id === "use") && c.deficit !== undefined);
    if (params.regime === "low-rise" && (cls.highRise || cls.extraLarge)) {
      // Crossed into the high-rise / extra-large class this regime was meant to avoid: re-classify by trimming floors.
      let sum = 0;
      let k = 0;
      for (const f of floors) {
        if (f.toM >= classes.highRise || sum + f.areaM2 >= classes.extraLarge) break;
        sum += f.areaM2;
        k++;
      }
      next.maxFloors = k;
      trigger = "Design became high-rise or extra-large";
      action = `Kept ${k} floors so it stays under 23 m and 10,000 m²`;
    } else if (byId("sky-plane")) {
      const first = Math.min(...(byId("sky-plane")!.floors ?? [floors.length]));
      next.maxFloors = first;
      trigger = "Road sky plane exceeded";
      action = `Reduced to ${first} floors`;
    } else if (intensity.length) {
      const gfa = floors.reduce((s, f) => s + f.areaM2, 0);
      const allowed = Math.min(...intensity.map((c) => gfa - c.deficit!));
      let sum = 0;
      let k = 0;
      for (const f of floors) {
        if (sum + f.areaM2 > allowed + 1e-6) break;
        sum += f.areaM2;
        k++;
      }
      next.maxFloors = k;
      trigger = `${intensity[0].name} exceeded`;
      action = `Reduced to ${k} floors (${fmtM2(sum)})`;
    } else if (fails.some((c) => c.category === "open-space")) {
      const worst = fails.filter((c) => c.category === "open-space").reduce((m, c) => Math.max(m, c.deficit ?? 0), 0);
      const ground = floors[0].footprints;
      const step = Math.max(0.25, worst / Math.max(1, perimeter(ground)));
      next.insetM = Math.round((params.insetM + step) * 100) / 100;
      trigger = `Open space short by ${fmtM2(worst)}`;
      action = `Shrank floor plates by a further ${fmtM(step)} on every side (inset ${fmtM(next.insetM)})`;
    } else if (fails.some((c) => c.category === "setback" || c.id === "contain-envelope" || c.id === "contain-plot")) {
      const worst = fails.filter((c) => c.category === "setback").reduce((m, c) => Math.max(m, c.deficit ?? 0), 0);
      const step = Math.max(0.25, worst + 0.05);
      next.insetM = Math.round((params.insetM + step) * 100) / 100;
      trigger = "Setback or envelope breached";
      action = `Increased setbacks by ${fmtM(step)} (inset ${fmtM(next.insetM)})`;
    } else {
      return { params, built, log, stuck: fails.map((c) => `${c.name}: ${c.explanation}`) };
    }

    if (next.maxFloors === params.maxFloors && next.insetM === params.insetM) {
      return { params, built, log, stuck: fails.map((c) => `${c.name}: ${c.explanation}`) };
    }
    params = next;
    built = build(src, params, ctx);
    log.push({ iteration: it, trigger, action });
  }
  const left = built.report.checks.filter((c) => c.status === "fail");
  return { params, built, log, stuck: left.length ? [`Stopped after ${MAX_ADJUST_ITERATIONS} adjustments.`, ...left.map((c) => c.name)] : [] };
}

export interface DesignSet {
  designs: Design[];
  /** Why no design could be attempted at all (outside zone, unsupported type…). */
  blocked: string[];
}

function regimeOf(ctx: DesignContext, id: ScenarioId): Regime | null {
  const scenario = ctx.evaluation.scenarios.find((s) => s.id === id);
  if (!scenario) return null;
  const keepOut = [
    ...mappedRoadKeepOut(ctx.plot, ctx.roads, ctx.evaluation, true).flatMap((k) => k.polygons),
    ...(ctx.restrictions?.zones ?? []).flatMap((z) => z.polygons),
  ];
  const model = new MassingModel(ctx.plot, scenario, keepOut);
  return { scenario, envelope: model.envelope(), frame: model.frame };
}

function envelopeEmptyReason(r: Regime): string {
  const gov = [...new Set(r.scenario.edgeSetbacks.map((e) => `${fmtM(e.metres)} (${e.governingRuleId ?? "—"})`))].join(", ");
  return `Setbacks leave no buildable footprint in the ${r.scenario.label.toLowerCase()} regime. Required edge distances: ${gov}.`;
}

function finalise(
  id: DesignId,
  name: string,
  description: string,
  notes: string[],
  src: PlateSource | null,
  start: DesignParams,
  ctx: DesignContext,
  preReasons: string[],
): Design {
  const empty = (reasons: string[]): Design => ({
    id,
    name,
    description,
    notes,
    params: start,
    geometry: { floors: [], floorHeightM: ctx.floorHeightM },
    metrics: null,
    report: null,
    adjustments: [],
    feasible: false,
    infeasibleReasons: reasons,
  });
  if (!src || preReasons.length) return empty(preReasons);
  const { params, built, log, stuck } = adjust(src, start, ctx);
  if (!built.geometry.floors.length) {
    return { ...empty([...(stuck.length ? stuck : []), "No floor of the chosen height fits while meeting every rule above."]), adjustments: log };
  }
  const cap = regimeCap(src.regime.scenario, ctx);
  const metrics = measureDesign(totalArea([{ outer: ctx.plot, holes: [] }]), built.geometry, cap);
  return {
    id,
    name,
    description,
    notes,
    params,
    geometry: built.geometry,
    metrics,
    report: built.report,
    adjustments: log,
    feasible: built.report.status !== "fails",
    infeasibleReasons: built.report.status === "fails" ? (stuck.length ? stuck : built.report.checks.filter((c) => c.status === "fail").map((c) => c.name)) : [],
  };
}

/** Two strategies on the same plot and rules. */
export function generateDesigns(ctx: DesignContext): DesignSet {
  const ev = ctx.evaluation;
  if (ev.blocking.length || !ev.scenarios.length) return { designs: [], blocked: ev.blocking.length ? ev.blocking : ["No building regime applies to this plot."] };
  if (!(ctx.floorHeightM > 0)) return { designs: [], blocked: ["Enter a floor-to-floor height."] };
  // A plot (almost) wholly covered by mapped restrictions: nothing can be generated.
  const restricted = totalArea(unionPolygons((ctx.restrictions?.zones ?? []).flatMap((z) => z.polygons)));
  const plotArea = totalArea([{ outer: ctx.plot, holes: [] }]);
  if (plotArea > 0 && restricted >= BLOCKING_SHARE * plotArea) {
    const kinds = (ctx.restrictions?.zones ?? []).map((z) => RESTRICTION_LABEL[z.kind].toLowerCase()).join(", ");
    return { designs: [], blocked: [`The plot is covered by mapped restrictions (${kinds}): there is no ground to build on. Mark existing buildings for demolition if the site is to be redeveloped, or redraw the plot.`] };
  }

  const low = regimeOf(ctx, "low-rise");
  const high = regimeOf(ctx, "high-rise");

  // ── A: compact tower ──
  const A = { id: "compact" as const, name: "A · Compact tower" };
  const aDescription =
    "Smaller plates stacked as high as the rules allow: less ground coverage and more open space for the same floor-area target.";
  const compact = (r: Regime, notes: string[]): Design => {
    const src = new PlateSource(r, ctx.floorHeightM);
    if (!src.plates(0).length) {
      return finalise(A.id, A.name, aDescription, notes, null, { regime: r.scenario.id, insetM: 0, maxFloors: null }, ctx, [
        r.envelope.empty ? envelopeEmptyReason(r) : `Setbacks leave no part of the ${r.scenario.label.toLowerCase()} envelope at least ${fmtM(MIN_PLATE_WIDTH_M)} wide (minimum usable floor plate).`,
      ]);
    }
    const inset = slimmestInset(src, regimeCap(r.scenario, ctx));
    const note =
      inset > 0
        ? `Plates inset ${fmtM(inset)} inside the envelope: the slimmest tower that still reaches the floor-area limit.`
        : "The envelope cannot hold the full floor-area allowance, so the tower uses the full envelope plate.";
    return finalise(A.id, A.name, aDescription, [...notes, note], src, { regime: r.scenario.id, insetM: inset, maxFloors: null }, ctx, []);
  };
  let aDesign: Design;
  const highTower = high && high.scenario.available ? compact(high, []) : null;
  if (highTower?.feasible && highTower.metrics) {
    aDesign = highTower;
  } else {
    const why = !high
      ? "No high-rise regime is modelled."
      : !high.scenario.available
        ? `High-rise not permitted here (${high.scenario.unavailableReason}).`
        : `A high-rise tower does not work here (${highTower?.infeasibleReasons[0] ?? "no usable plate"}).`;
    aDesign = low ? compact(low, [`${why} The tower is kept under 23 m.`]) : finalise(A.id, A.name, aDescription, [], null, { regime: "low-rise", insetM: 0, maxFloors: null }, ctx, [why]);
  }

  // ── B: low-rise, wide ──
  const B = { id: "wide" as const, name: "B · Low-rise, wide" };
  const bDescription =
    "A wide, low courtyard building under 23 m: big floors with rounded corners, a garden courtyard above the ground floor and planted terraces stepping back at the rear.";
  const bNotes = ["Kept under 23 m and under 10,000 m², so the MR 33 high-rise rules (6 m clearance, access, fire road) do not apply."];
  let bDesign: Design;
  const lowSrc = low ? new PlateSource(low, ctx.floorHeightM, (floors) => shapeLowRiseStack(floors, low.frame, MIN_PLATE_WIDTH_M, MIN_PIECE_M2)) : null;
  if (!low || !lowSrc || !lowSrc.plates(0).length) {
    bDesign = finalise(B.id, B.name, bDescription, bNotes, null, { regime: "low-rise", insetM: 0, maxFloors: null }, ctx, [
      low ? (low.envelope.empty ? envelopeEmptyReason(low) : `Setbacks leave no part of the envelope at least ${fmtM(MIN_PLATE_WIDTH_M)} wide (minimum usable floor plate).`) : "No low-rise regime.",
    ]);
  } else {
    bDesign = finalise(B.id, B.name, bDescription, bNotes, lowSrc, { regime: "low-rise", insetM: 0, maxFloors: null }, ctx, []);
    // Fill: if full plates overshoot the cap with one more floor, try n floors with plates shrunk just enough.
    const cap = regimeCap(low.scenario, ctx);
    const envFloors = lowSrc.plates(0).length;
    const base = bDesign.metrics?.floorCount ?? 0;
    const underUsed = (bDesign.metrics?.utilisationPercent ?? 100) / 100 < WIDE_FILL_BELOW_UTILISATION;
    for (let n = base + 1; underUsed && bDesign.feasible && n <= envFloors; n++) {
      const sumN = (d: number) => {
        const p = lowSrc.plates(d);
        return p.length >= n ? p.slice(0, n).reduce((t, f) => t + f.areaM2, 0) : 0;
      };
      const fits = (d: number) => sumN(d) > 0 && (cap.exclusive ? sumN(d) < cap.m2 - 1e-6 : sumN(d) <= cap.m2);
      let lo = 0;
      let hi = Math.max(1, Math.sqrt(totalArea(low.envelope.sections[0].footprints)) / 2);
      for (let i = 0; i < BISECTION_STEPS; i++) {
        const mid = (lo + hi) / 2;
        if (fits(mid) || sumN(mid) === 0) hi = mid;
        else lo = mid;
      }
      const d = Math.ceil(hi * 100) / 100;
      if (!fits(d)) break;
      const cand = finalise(B.id, B.name, bDescription, bNotes, lowSrc, { regime: "low-rise", insetM: d, maxFloors: n }, ctx, []);
      if (cand.feasible && cand.metrics && bDesign.metrics && cand.metrics.gfaM2 > bDesign.metrics.gfaM2 + 1) {
        bDesign = {
          ...cand,
          notes: [...bNotes, `Plates shrunk by ${fmtM(d)} so that ${n} floors fit under the floor-area limit (${fmtM2(cand.metrics.gfaM2)} instead of ${fmtM2(bDesign.metrics.gfaM2)}).`],
        };
      } else break;
    }
  }
  if (bDesign.metrics) bDesign = { ...bDesign, notes: [...bDesign.notes, formNote(bDesign)] };
  return { designs: [aDesign, bDesign], blocked: [] };
}

/** Describe the form actually built (read from the final geometry, not from intentions). */
function formNote(d: Design): string {
  const floors = d.geometry.floors;
  const parts: string[] = [];
  const courtFloors = floors.filter((f) => f.footprints.some((p) => p.holes.length > 0)).length;
  if (courtFloors) parts.push(`a courtyard open to the sky on ${courtFloors} upper storey${courtFloors > 1 ? "s" : ""}, over the ground-floor podium`);
  if (floors.length >= 3) parts.push("a top storey set back at the rear behind a roof terrace");
  const shape = parts.length ? parts.join(" and ") : "one compact mass";
  return `Form: rounded corners, ${shape}. Shaping only removes floor area from each storey's legal plate, so every setback and the sky plane still hold; the floor areas are those of the shaped floors.`;
}
