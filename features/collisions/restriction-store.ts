import { create } from "zustand";
import type { LngLat } from "@/types/geo";
import type { MappedRestriction, RestrictionSources, SourceStatus } from "./lib/collisions";

/**
 * Mapped restrictions around the plot, collected by the map (it holds the OSM buildings and the vector tiles).
 * Kept apart from the planner store, which holds only the user's inputs.
 */
interface RestrictionState {
  buildings: { status: SourceStatus; items: MappedRestriction[]; origin: string; center: LngLat | null; radiusM: number };
  tiles: { status: SourceStatus; items: MappedRestriction[] };
  setBuildings: (b: RestrictionState["buildings"]) => void;
  setTiles: (t: RestrictionState["tiles"]) => void;
}

export const useRestrictionStore = create<RestrictionState>((set) => ({
  buildings: { status: "loading", items: [], origin: "", center: null, radiusM: 0 },
  tiles: { status: "loading", items: [] },
  setBuildings: (buildings) => set({ buildings }),
  setTiles: (tiles) => set({ tiles }),
}));

/** The sources as the analysis needs them; buildings count as loaded only if they were fetched around the plot. */
export function sourcesForPlot(
  s: Pick<RestrictionState, "buildings" | "tiles">,
  plot: LngLat[] | null,
  distanceM: (a: LngLat, b: LngLat) => number,
): RestrictionSources {
  let status = s.buildings.status;
  if (status === "ready" && plot && s.buildings.center) {
    // The buildings were fetched within a radius of the view centre: if the plot reaches past it, they are incomplete.
    const far = Math.max(...plot.map((p) => distanceM(p, s.buildings.center!)));
    if (far > s.buildings.radiusM) status = "loading";
  }
  return { buildings: { status, items: s.buildings.items, origin: s.buildings.origin }, tiles: s.tiles };
}
