"use client";

import { Box, Crosshair, Focus, Map as MapIcon, Orbit, RotateCcw, RotateCw, Satellite, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { usePlanner } from "@/features/planner/planner-context";
import { usePlannerStore } from "@/store/planner-store";

/** View controls. Zoom and the compass (orientation) are MapLibre's own control, top right. */
export function MapToolbar() {
  const viewMode = usePlannerStore((s) => s.viewMode);
  const setViewMode = usePlannerStore((s) => s.setViewMode);
  const send = usePlannerStore((s) => s.send);
  const hasPlot = usePlannerStore((s) => s.plot !== null);
  const designId = usePlannerStore((s) => s.designId);
  const setDesignId = usePlannerStore((s) => s.setDesignId);
  const orbiting = usePlannerStore((s) => s.orbiting);
  const setOrbiting = usePlannerStore((s) => s.setOrbiting);
  const satellite = usePlannerStore((s) => s.layers.satellite);
  const setLayer = usePlannerStore((s) => s.setLayer);
  const { designs, designsPending } = usePlanner();
  const options = designs && !designsPending ? designs.designs : [];
  return (
    <div className="flex flex-wrap gap-1 rounded-lg border bg-background/95 p-1 shadow-sm backdrop-blur" role="toolbar" aria-label="Map view">
      <div className="flex rounded-md bg-muted p-0.5" role="group" aria-label="View mode">
        <Button size="xs" variant={viewMode === "2d" ? "default" : "ghost"} onClick={() => setViewMode("2d")} aria-pressed={viewMode === "2d"} title="Plan view: ground-level setbacks">
          <Square /> 2D
        </Button>
        <Button size="xs" variant={viewMode === "3d" ? "default" : "ghost"} onClick={() => setViewMode("3d")} aria-pressed={viewMode === "3d"} title="3D view: envelope, concepts and surrounding buildings">
          <Box /> 3D
        </Button>
      </div>
      <div className="flex rounded-md bg-muted p-0.5" role="group" aria-label="Basemap">
        <Button size="xs" variant={!satellite ? "default" : "ghost"} onClick={() => setLayer("satellite", false)} aria-pressed={!satellite} title="Drawn map (OpenStreetMap)">
          <MapIcon /> Map
        </Button>
        <Button size="xs" variant={satellite ? "default" : "ghost"} onClick={() => setLayer("satellite", true)} aria-pressed={satellite} title="Aerial imagery (Esri World Imagery)">
          <Satellite /> Satellite
        </Button>
      </div>
      {options.length > 0 && (
        <div className="flex rounded-md bg-muted p-0.5" role="group" aria-label="Building concept shown">
          {options.map((d) => (
            <Button
              key={d.id}
              size="xs"
              variant={designId === d.id ? "default" : "ghost"}
              onClick={() => setDesignId(d.id)}
              aria-pressed={designId === d.id}
              disabled={!d.metrics}
              title={d.metrics ? d.name : `${d.name}: not feasible on this plot`}
            >
              {d.id === "compact" ? "Concept A" : "Concept B"}
            </Button>
          ))}
        </div>
      )}
      <div className="flex items-center rounded-md bg-muted p-0.5" role="group" aria-label="Turn the view">
        <Button size="icon-xs" variant="ghost" onClick={() => send({ kind: "rotate", deltaDeg: -45 })} aria-label="Turn the view left 45°" title="Turn left 45° (or right-drag / Ctrl + drag the map to turn freely through 360°)">
          <RotateCcw />
        </Button>
        <Button
          size="xs"
          variant={orbiting ? "default" : "ghost"}
          onClick={() => setOrbiting(!orbiting)}
          aria-pressed={orbiting}
          title="Circle slowly around the plot (360°). Click or scroll the map to stop."
        >
          <Orbit /> Orbit
        </Button>
        <Button size="icon-xs" variant="ghost" onClick={() => send({ kind: "rotate", deltaDeg: 45 })} aria-label="Turn the view right 45°" title="Turn right 45° (or right-drag / Ctrl + drag the map to turn freely through 360°)">
          <RotateCw />
        </Button>
      </div>
      <Button size="xs" variant="ghost" disabled={!hasPlot} onClick={() => send({ kind: "fit-plot" })} title="Fit the plot in view">
        <Crosshair /> Fit
      </Button>
      <Button size="xs" variant="ghost" onClick={() => send({ kind: "reset-camera" })} title="Reset camera angle and position">
        <Focus /> Reset view
      </Button>
    </div>
  );
}
