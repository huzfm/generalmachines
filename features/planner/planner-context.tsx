"use client";

import { createContext, useContext, useDeferredValue, useEffect, useMemo, useState, type ReactNode } from "react";
import { useShallow } from "zustand/react/shallow";
import type { ZoneMatch } from "@/features/regulations/engine/types";
import { nearestStation, type Station } from "@/features/site-context/lib/stations";
import { useRoadStore } from "@/features/roads/road-store";
import { sourcesForPlot, useRestrictionStore } from "@/features/collisions/restriction-store";
import { createLocalProjection } from "@/lib/geo/local-projection";
import { matchPlotToZones } from "@/features/zoning/lib/zone-index";
import { useSiteData, type SiteData } from "@/features/zoning/lib/use-site-data";
import { usePlannerStore } from "@/store/planner-store";
import type { LngLatRing } from "@/types/geo";
import { deriveDesigns, deriveMassing, deriveSite, measureAndValidate, type DerivedSite, type Designs, type Massing } from "./derive";

export interface PlannerResult extends DerivedSite {
  data: ReturnType<typeof useSiteData>;
  zoneMatch: ZoneMatch | null;
  station: { station: Station; distanceM: number } | null;
  massing: Massing | null;
  /** Both concepts with their compliance reports (null until a valid plot is evaluated). */
  designs: Designs | null;
  /** True while the 3D massing lags behind the latest edit (debounced). */
  massingPending: boolean;
  /** True while the designs lag behind the plot, road, type or floor height. Stale designs are never shown. */
  designsPending: boolean;
  /** A geometry or rule computation threw; its results are withheld rather than shown half-computed. */
  computeError: string | null;
}

/** Run one derivation step; on an exception, report it and return the fallback instead of crashing the page. */
function guarded<T>(step: string, f: () => T, fallback: T): { value: T; error: string | null } {
  const t0 = performance.now();
  try {
    const value = f();
    // User Timing entries (visible in the browser's performance panel; used by the profiling run).
    performance.measure(`planner:${step}`, { start: t0, end: performance.now() });
    return { value, error: null };
  } catch (e) {
    console.error(`[planner] ${step} failed`, e);
    return { value: fallback, error: `${step} failed: ${(e as Error).message}` };
  }
}

const Ctx = createContext<PlannerResult | null>(null);

/** Debounce a value: expensive steps (zone intersection, 3D slicing) skip intermediate drag states. */
function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

function zoneLookup(data: SiteData, plot: LngLatRing) {
  const { measurements: m, validation } = measureAndValidate(plot);
  if (!m || !validation?.valid) return null;
  return {
    zoneMatch: matchPlotToZones(data.zoneIndex, m.vertices, m.local, m.projection),
    station: nearestStation(data.stations, m.local, m.projection),
  };
}

/**
 * Runs the derivation once and shares it. Measurements, rules and the 2D
 * footprint follow every edit immediately. The zone lookup and the 3D massing
 * are debounced while a vertex is dragged. Nothing here touches the map
 * camera, so recalculation never moves the view.
 */
export function PlannerProvider({ children }: { children: ReactNode }) {
  const data = useSiteData();
  const { plot, roadEdgeIndex, roadWidthM, buildingType, scenarioId, floorHeightM, demolition } = usePlannerStore(
    useShallow((s) => ({
      plot: s.plot,
      roadEdgeIndex: s.roadEdgeIndex,
      roadWidthM: s.roadWidthM,
      buildingType: s.buildingType,
      scenarioId: s.scenarioId,
      floorHeightM: s.floorHeightM,
      demolition: s.demolition,
    })),
  );

  const pre = useMemo(() => measureAndValidate(plot), [plot]);

  const debouncedPlot = useDebounced(plot, 150);
  const lookup = useMemo(
    () => (data.status === "ready" && debouncedPlot ? zoneLookup(data.data, debouncedPlot) : null),
    [data, debouncedPlot],
  );

  // Road width is typed; defer it so typing stays responsive.
  const deferredWidth = useDeferredValue(roadWidthM);
  const mappedRoads = useRoadStore((s) => s.roads);
  const restrictionData = useRestrictionStore(useShallow((s) => ({ buildings: s.buildings, tiles: s.tiles })));
  // Restriction sources change only when new map data arrives, or when the plot leaves the area they cover.
  const restrictions = useMemo(
    () =>
      sourcesForPlot(restrictionData, plot, (a, b) => {
        const p = createLocalProjection(a).toLocal(b);
        return Math.hypot(p.x, p.y);
      }),
    [restrictionData, plot],
  );

  const siteResult = useMemo(() => {
    const zoneMatch: ZoneMatch =
      data.status === "error"
        ? { status: "unmapped", parts: [], unmappedM2: pre.measurements?.areaM2 ?? 0 }
        : (lookup?.zoneMatch ?? { status: "pending", parts: [], unmappedM2: 0 });
    return guarded(
      "Rule evaluation",
      () =>
        deriveSite(
          { plot, roadEdgeIndex, roadWidthM: deferredWidth, buildingType, demolition },
          { zoneMatch, nearestStationM: lookup?.station?.distanceM ?? null, roads: mappedRoads, restrictions },
          pre,
        ),
      { ...pre, dimensions: null, evaluation: null, siteInput: null, envelopes: {}, roads: null, keepOut: [], collisions: null, restrictions: undefined } as DerivedSite,
    );
  }, [plot, pre, roadEdgeIndex, deferredWidth, buildingType, demolition, lookup, data.status, mappedRoads, restrictions]);
  const site = siteResult.value;

  const massingInputs = useMemo(() => ({ site, scenarioId, floorHeightM }), [site, scenarioId, floorHeightM]);
  const debouncedMassingInputs = useDebounced(massingInputs, 120);
  const massingResult = useMemo(
    () =>
      guarded(
        "3D envelope",
        () => deriveMassing(debouncedMassingInputs.site, debouncedMassingInputs.scenarioId, debouncedMassingInputs.floorHeightM),
        null,
      ),
    [debouncedMassingInputs],
  );
  const massing = massingResult.value;

  // Designs regenerate with the same debounce as the massing, and only from settled inputs.
  const designsResult = useMemo(
    () => guarded("Design generation", () => deriveDesigns(debouncedMassingInputs.site, debouncedMassingInputs.floorHeightM), null),
    [debouncedMassingInputs.site, debouncedMassingInputs.floorHeightM],
  );
  const designs = designsResult.value;
  const computeError = siteResult.error ?? massingResult.error ?? designsResult.error;

  const value = useMemo<PlannerResult>(
    () => ({
      ...site,
      data,
      zoneMatch: site.evaluation ? (lookup?.zoneMatch ?? null) : null,
      station: lookup?.station ?? null,
      // Hide stale massing when the plot has gone invalid or been cleared.
      massing: site.evaluation ? massing : null,
      designs: site.evaluation ? designs : null,
      massingPending: debouncedMassingInputs !== massingInputs,
      designsPending: debouncedMassingInputs.site !== site || debouncedMassingInputs.floorHeightM !== floorHeightM,
      computeError,
    }),
    [site, data, lookup, massing, designs, debouncedMassingInputs, massingInputs, floorHeightM, computeError],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePlanner(): PlannerResult {
  const v = useContext(Ctx);
  if (!v) throw new Error("usePlanner must be used inside <PlannerProvider>");
  return v;
}
