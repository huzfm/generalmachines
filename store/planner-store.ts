"use client";

import { create } from "zustand";
import type { BuildingType } from "@/data/regulations/schema";
import type { Demolition } from "@/features/collisions/lib/collisions";
import type { DesignId } from "@/features/designs/types";
import { DEFAULT_FLOOR_HEIGHT_M } from "@/features/planner/limits";
import type { ScenarioId } from "@/features/regulations/engine/types";
import type { LngLat, LngLatRing } from "@/types/geo";

/** Map overlays the user can switch on and off. Rule layers are keyed by rule id. */
export interface LayerVisibility {
  plot: boolean;
  zoning: boolean;
  roadEdge: boolean;
  footprint: boolean;
  stations: boolean;
  context: boolean;
  /** Mapped trees (OSM). */
  trees: boolean;
  /** Aerial imagery under the map (Esri World Imagery). */
  satellite: boolean;
  /** Proposed massing (Three.js). */
  envelope: boolean;
  floors: boolean;
  maxHeight: boolean;
  skyPlane: boolean;
  /** The selected building concept. */
  design: boolean;
  rules: Record<string, boolean>;
}

export type ViewMode = "2d" | "3d";

/** One-shot instructions to the map, identified by a nonce so repeats still fire. */
export type MapCommand =
  | { kind: "draw"; nonce: number }
  | { kind: "clear"; nonce: number }
  | { kind: "load-plot"; plot: LngLatRing; nonce: number }
  | { kind: "fly-to"; center: LngLat; zoom?: number; nonce: number }
  | { kind: "fit-plot"; nonce: number }
  | { kind: "reset-camera"; nonce: number }
  | { kind: "reset-workspace"; nonce: number }
  | { kind: "rotate"; deltaDeg: number; nonce: number };

type CommandInput =
  | { kind: "draw" }
  | { kind: "clear" }
  | { kind: "load-plot"; plot: LngLatRing }
  | { kind: "fly-to"; center: LngLat; zoom?: number }
  | { kind: "fit-plot" }
  | { kind: "reset-camera" }
  | { kind: "reset-workspace" }
  | { kind: "rotate"; deltaDeg: number };

interface PlannerState {
  plot: LngLatRing | null;
  roadEdgeIndex: number;
  roadWidthM: number;
  buildingType: BuildingType;
  scenarioId: ScenarioId;
  layers: LayerVisibility;
  pickingRoadEdge: boolean;
  drawing: boolean;
  command: MapCommand | null;
  viewMode: ViewMode;
  envelopeOpacity: number;
  /** The user moved the opacity slider: automatic defaults no longer change it. */
  envelopeOpacityByUser: boolean;
  satelliteByUser: boolean;
  /** Existing buildings on the plot explicitly marked for demolition / redevelopment; all others must be kept clear of. */
  demolition: Demolition;
  /** Mark (or unmark) one existing building for demolition. */
  setDemolish: (id: string, on: boolean) => void;
  /** Mark (or unmark) every existing building on the plot for demolition / redevelopment. */
  setDemolishAll: (on: boolean) => void;
  /** Before the user touches the slider: a faint default while a building option is shown, the normal one otherwise. */
  syncAutoEnvelopeOpacity: (buildingShown: boolean) => void;
  /** Floor-to-floor height used to slice the envelope (m). */
  floorHeightM: number;
  selectedFloor: number | null;
  /** Rule selected in the sidebar; its spatial effect is emphasised on the map. */
  highlightRuleId: string | null;
  designId: DesignId;
  /** Floors to emphasise in 3D (e.g. those failing a selected check). */
  highlightFloors: number[];
  /** "fail": floors breaking a rule (red); "closest": the floor nearest a limit (amber). */
  highlightTone: "fail" | "closest";

  setPlot: (plot: LngLatRing | null) => void;
  setRoadEdgeIndex: (i: number) => void;
  setRoadWidthM: (w: number) => void;
  setBuildingType: (t: BuildingType) => void;
  setScenarioId: (id: ScenarioId) => void;
  setLayer: (key: Exclude<keyof LayerVisibility, "rules">, on: boolean) => void;
  setRuleLayer: (ruleId: string, on: boolean) => void;
  setPickingRoadEdge: (on: boolean) => void;
  setDrawing: (on: boolean) => void;
  send: (cmd: CommandInput) => void;
  setViewMode: (m: ViewMode) => void;
  setEnvelopeOpacity: (v: number) => void;
  setFloorHeightM: (v: number) => void;
  setSelectedFloor: (i: number | null) => void;
  setHighlightRuleId: (id: string | null) => void;
  setDesignId: (id: DesignId) => void;
  setHighlight: (ruleId: string | null, floors?: number[], tone?: "fail" | "closest") => void;
  /** Clear only the floor highlight (e.g. when the designs regenerate and floor numbers change). */
  clearFloorHighlight: () => void;
  /** Side panels; collapsing one gives the map its space. Not reset with the workspace. */
  panels: { inputs: boolean; results: boolean };
  /** Camera slowly circles the plot until the user touches the map. */
  orbiting: boolean;
  setOrbiting: (on: boolean) => void;
  togglePanel: (which: "inputs" | "results") => void;
  /** Back to a blank workspace: no plot, default inputs, layers and camera. */
  resetWorkspace: () => void;
}

export { DEFAULT_FLOOR_HEIGHT_M, FLOOR_HEIGHT_RANGE_M } from "@/features/planner/limits";

/** Envelope opacity on its own, and the fainter starting value while a building option is shown inside it. */
export const ENVELOPE_OPACITY_DEFAULT = 0.14;
export const ENVELOPE_OPACITY_WITH_BUILDING = 0.06;

let nonce = 0;

const initialLayers = (): LayerVisibility => ({
  plot: true,
  zoning: true,
  roadEdge: true,
  footprint: true,
  stations: true,
  context: true,
  trees: true,
  // Aerial imagery is on in 3D (the opening view) and off in 2D, until the user picks one (see setViewMode).
  satellite: true,
  envelope: true,
  floors: false,
  maxHeight: true,
  skyPlane: false,
  design: true,
  rules: {
    "bc.road-setback": true,
    "bc.openings": true,
    "bc.around": true,
    "bc.highrise-setback": true,
    "road.mapped-surface": true,
    "road.mapped-setback": true,
    "collision.building": true,
    "collision.water": true,
    "collision.rail": true,
    "collision.restricted": true,
  },
});

/** Every input the user can change, at its starting value. */
const initialInputs = () => ({
  plot: null as LngLatRing | null,
  roadEdgeIndex: 0,
  roadWidthM: 10,
  buildingType: "condo" as BuildingType,
  scenarioId: "low-rise" as ScenarioId,
  layers: initialLayers(),
  pickingRoadEdge: false,
  drawing: false,
  viewMode: "3d" as ViewMode,
  envelopeOpacity: ENVELOPE_OPACITY_DEFAULT,
  envelopeOpacityByUser: false,
  /** True once the user has chosen map or satellite; until then the basemap follows the view (3D satellite, 2D map). */
  satelliteByUser: false,
  demolition: { all: false, ids: [] } as Demolition,
  floorHeightM: DEFAULT_FLOOR_HEIGHT_M,
  selectedFloor: null as number | null,
  highlightRuleId: null as string | null,
  designId: "compact" as DesignId,
  highlightFloors: [] as number[],
  highlightTone: "fail" as "fail" | "closest",
});

/** Raw inputs only. Everything derived (measurements, rules, envelope) is computed from these. */
export const usePlannerStore = create<PlannerState>()((set) => ({
  ...initialInputs(),
  command: null,
  panels: { inputs: true, results: true },
  orbiting: false,
  setOrbiting: (orbiting) => set({ orbiting }),
  togglePanel: (which) => set((s) => ({ panels: { ...s.panels, [which]: !s.panels[which] } })),

  setPlot: (plot) =>
    set((s) => {
      const edgeCount = plot ? plot.length - 1 : 0;
      // Keep the road edge if it still exists; vertex edits keep indices stable.
      return { plot, roadEdgeIndex: s.roadEdgeIndex < edgeCount ? s.roadEdgeIndex : 0, selectedFloor: null };
    }),
  setRoadEdgeIndex: (roadEdgeIndex) => set({ roadEdgeIndex, pickingRoadEdge: false }),
  setRoadWidthM: (roadWidthM) => set({ roadWidthM }),
  setBuildingType: (buildingType) => set({ buildingType }),
  setScenarioId: (scenarioId) => set({ scenarioId }),
  setLayer: (key, on) => set((s) => ({ layers: { ...s.layers, [key]: on }, ...(key === "satellite" ? { satelliteByUser: true } : {}) })),
  setRuleLayer: (ruleId, on) => set((s) => ({ layers: { ...s.layers, rules: { ...s.layers.rules, [ruleId]: on } } })),
  setPickingRoadEdge: (pickingRoadEdge) => set({ pickingRoadEdge }),
  setDrawing: (drawing) => set({ drawing }),
  // A new or cleared plot starts with no building marked for demolition: marks are made for a particular site.
  send: (cmd) =>
    set({
      command: { ...cmd, nonce: ++nonce } as MapCommand,
      ...(cmd.kind === "draw" || cmd.kind === "clear" || cmd.kind === "load-plot" ? { demolition: { all: false, ids: [] } } : {}),
    }),
  setViewMode: (viewMode) =>
    set((s) => ({ viewMode, ...(s.satelliteByUser ? {} : { layers: { ...s.layers, satellite: viewMode === "3d" } }) })),
  setDemolish: (id, on) =>
    set((s) => {
      const ids = s.demolition.ids.filter((x) => x !== id);
      return { demolition: { all: s.demolition.all, ids: on ? [...ids, id] : ids } };
    }),
  setDemolishAll: (all) => set((s) => ({ demolition: { all, ids: all ? s.demolition.ids : [] } })),
  setEnvelopeOpacity: (envelopeOpacity) => set({ envelopeOpacity: Math.min(1, Math.max(0.05, envelopeOpacity)), envelopeOpacityByUser: true }),
  syncAutoEnvelopeOpacity: (buildingShown) =>
    set((s) => {
      if (s.envelopeOpacityByUser) return s;
      const v = buildingShown ? ENVELOPE_OPACITY_WITH_BUILDING : ENVELOPE_OPACITY_DEFAULT;
      return s.envelopeOpacity === v ? s : { envelopeOpacity: v };
    }),
  setFloorHeightM: (floorHeightM) => set({ floorHeightM, selectedFloor: null }),
  setSelectedFloor: (selectedFloor) => set({ selectedFloor }),
  setHighlightRuleId: (highlightRuleId) => set({ highlightRuleId, highlightFloors: [] }),
  setDesignId: (designId) => set({ designId, highlightFloors: [], highlightRuleId: null }),
  setHighlight: (highlightRuleId, highlightFloors = [], highlightTone = "fail") => set({ highlightRuleId, highlightFloors, highlightTone }),
  clearFloorHighlight: () => set((s) => (s.highlightFloors.length ? { highlightFloors: [] } : s)),
  resetWorkspace: () => set({ ...initialInputs(), orbiting: false, command: { kind: "reset-workspace", nonce: ++nonce } }),
}));
