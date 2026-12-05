import { create } from "zustand";
import type { MappedRoad } from "./lib/roads";

/**
 * Mapped public roads around the plot, collected by the map from the basemap's road data (it holds the vector
 * tiles). Kept apart from the planner store, which holds only the user's inputs.
 */
interface RoadState {
  /** null while not yet collected (no plot, or the map's tiles are still loading). */
  roads: MappedRoad[] | null;
  setRoads: (roads: MappedRoad[] | null) => void;
}

export const useRoadStore = create<RoadState>((set) => ({
  roads: null,
  setRoads: (roads) => set({ roads }),
}));
