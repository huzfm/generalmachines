import type { BuildingType } from "@/data/regulations/schema";
import { generateDesigns, type DesignSet } from "@/features/designs/lib/generate";
import { computeEnvelope, type Envelope } from "@/features/envelope/lib/compute-envelope";
import { MassingModel, sliceFloors, type Envelope3D, type FloorStack } from "@/features/envelope/lib/massing";
import { measurePlot, orientedDimensions, type PlotMeasurements } from "@/features/plot/lib/measure";
import { validatePlot, type PlotValidation } from "@/features/plot/lib/validate";
import { evaluateSite } from "@/features/regulations/engine/evaluate-site";
import type { ScenarioId, SiteEvaluation, SiteInput, ZoneMatch } from "@/features/regulations/engine/types";
import { FLOOR_HEIGHT_RANGE_M } from "./limits";
import type { LngLat, LngLatRing, Ring2 } from "@/types/geo";

/**
 * The planner's derivation pipeline as plain functions, independent of React,
 * so it can be tested and reused:
 *   inputs → measurements → validation → rules → 2D envelopes → 3D massing.
 */

export interface SiteInputs {
  plot: LngLatRing | null;
  roadEdgeIndex: number;
  roadWidthM: number;
  buildingType: BuildingType;
}

export interface SiteContext {
  zoneMatch: ZoneMatch;
  nearestStationM: number | null;
}

export interface DerivedSite {
  measurements: PlotMeasurements | null;
  validation: PlotValidation | null;
  dimensions: { widthAlongRoadM: number; depthM: number; frontageM: number } | null;
  evaluation: SiteEvaluation | null;
  /** The facts the rules were evaluated with (also handed to the design checker). */
  siteInput: SiteInput | null;
  envelopes: Partial<Record<ScenarioId, Envelope>>;
}

/** Accepted road right-of-way (m). Bangkok's widest roads are well under the upper bound. */
export const ROAD_WIDTH_RANGE_M = { min: 1, max: 120 } as const;

export function roadWidthIssue(w: number): string | null {
  if (!Number.isFinite(w)) return "Enter the road's right-of-way width in metres.";
  if (w < ROAD_WIDTH_RANGE_M.min || w > ROAD_WIDTH_RANGE_M.max) {
    return `Road right-of-way must be between ${ROAD_WIDTH_RANGE_M.min} and ${ROAD_WIDTH_RANGE_M.max} m (you entered ${w} m).`;
  }
  return null;
}

export const floorHeightInRange = (h: number) => h >= FLOOR_HEIGHT_RANGE_M.min && h <= FLOOR_HEIGHT_RANGE_M.max;

export function measureAndValidate(plot: LngLatRing | null) {
  if (!plot) return { measurements: null, validation: null };
  const finite = plot.every(([lng, lat]) => Number.isFinite(lng) && Number.isFinite(lat) && Math.abs(lng) <= 180 && Math.abs(lat) <= 90);
  // Invalid coordinates cannot be measured; report them without figures.
  const measurements = finite ? measurePlot(plot) : null;
  const validation = validatePlot(plot, measurements?.local ?? []);
  return { measurements, validation };
}

export function deriveSite(
  inputs: SiteInputs,
  context: SiteContext,
  pre = measureAndValidate(inputs.plot),
): DerivedSite {
  const { measurements, validation } = pre;
  if (!measurements || !validation?.valid) {
    return { measurements, validation, dimensions: null, evaluation: null, siteInput: null, envelopes: {} };
  }
  const edge = measurements.edges[inputs.roadEdgeIndex] ?? measurements.edges[0];
  const dims = orientedDimensions(measurements.local, edge.index);
  const siteInput: SiteInput = {
    plotAreaM2: measurements.areaM2,
    edgeCount: measurements.edges.length,
    roadEdgeIndex: edge.index,
    roadFrontageM: edge.lengthM,
    roadWidthM: Number.isFinite(inputs.roadWidthM) && inputs.roadWidthM > 0 ? inputs.roadWidthM : 0,
    buildingType: inputs.buildingType,
    zoneMatch: context.zoneMatch,
    nearestStationM: context.nearestStationM,
  };
  let evaluation = evaluateSite(siteInput);
  // Every road-dependent rule (setbacks, sky plane, access) needs a real width: never evaluate a 0 m road.
  const widthIssue = roadWidthIssue(inputs.roadWidthM);
  if (widthIssue && !evaluation.blocking.length) evaluation = { ...evaluation, blocking: [widthIssue], scenarios: [] };
  const envelopes: DerivedSite["envelopes"] = {};
  for (const s of evaluation.scenarios) envelopes[s.id] = computeEnvelope(measurements.local, s);
  return { measurements, validation, dimensions: { ...dims, frontageM: edge.lengthM }, evaluation, siteInput, envelopes };
}

export interface Massing {
  scenarioId: ScenarioId;
  /** Local frame the geometry is in. Carried with it because massing is debounced and may lag the plot. */
  origin: LngLat;
  plot: Ring2;
  model: MassingModel;
  envelope: Envelope3D;
  floors: FloorStack;
}

/** 3D envelope and floor slices for one regime; null when no rules could be applied. */
export function deriveMassing(site: DerivedSite, scenarioId: ScenarioId, floorHeightM: number): Massing | null {
  const { measurements, evaluation } = site;
  if (!measurements || !evaluation || evaluation.blocking.length) return null;
  const scenario = evaluation.scenarios.find((s) => s.id === scenarioId);
  if (!scenario?.available) return null;
  const model = new MassingModel(measurements.local, scenario);
  const envelope = model.envelope();
  return {
    scenarioId,
    origin: measurements.projection.origin,
    plot: measurements.local,
    model,
    envelope,
    // Out-of-range heights (e.g. mid-typing "0.0") would slice thousands of floors; slice none instead.
    floors: sliceFloors(envelope, floorHeightInRange(floorHeightM) ? floorHeightM : Number.NaN),
  };
}

/** Both building concepts, generated and independently checked; null when there is no evaluable plot. */
export interface Designs extends DesignSet {
  /** Lng/lat of the local frame the design geometry is in. */
  origin: LngLat;
  /** The plot in that frame (for drawing the open ground around the building). */
  plot: Ring2;
}

export function deriveDesigns(site: DerivedSite, floorHeightM: number): Designs | null {
  const { measurements, evaluation, siteInput } = site;
  if (!measurements || !evaluation || !siteInput) return null;
  const origin = measurements.projection.origin;
  const plot = measurements.local;
  if (!floorHeightInRange(floorHeightM)) {
    return { designs: [], blocked: [`Floor-to-floor height must be between ${FLOOR_HEIGHT_RANGE_M.min} and ${FLOOR_HEIGHT_RANGE_M.max} m.`], origin, plot };
  }
  return { ...generateDesigns({ plot, site: siteInput, evaluation, floorHeightM }), origin, plot };
}
