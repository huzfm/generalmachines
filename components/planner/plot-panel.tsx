"use client";

import type React from "react";
import { MousePointerClick, PenLine, Sparkles, Trash2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { BuildingType } from "@/data/regulations/schema";
import { roadWidthIssue, ROAD_WIDTH_RANGE_M } from "@/features/planner/derive";
import { usePlanner } from "@/features/planner/planner-context";
import { EXAMPLE_SITE, isExamplePlot } from "@/features/plot/lib/example-site";
import { usePlannerStore } from "@/store/planner-store";
import { Term } from "./term";

/** Load the example plot with its road edge and (assumed) road width. */
export function loadExampleSite() {
  const { send, setRoadEdgeIndex, setRoadWidthM, setBuildingType, setDemolishAll } = usePlannerStore.getState();
  send({ kind: "load-plot", plot: EXAMPLE_SITE.plot });
  // The example is a redevelopment site: its existing buildings are marked for demolition (shown, and reversible).
  setDemolishAll(EXAMPLE_SITE.redevelopment);
  setRoadEdgeIndex(EXAMPLE_SITE.roadEdgeIndex);
  setRoadWidthM(EXAMPLE_SITE.roadWidthM);
  setBuildingType("condo");
}

const TYPES: { value: BuildingType; label: string }[] = [
  { value: "condo", label: "Condominium (apartment building)" },
  { value: "office", label: "Office (partly supported)" },
  { value: "hotel", label: "Hotel (partly supported)" },
  { value: "townhouse", label: "Townhouse (not supported)" },
];

const compass = (deg: number) => ["N", "NE", "E", "SE", "S", "SW", "W", "NW"][Math.round(deg / 45) % 8];
const n1 = (v: number) => v.toLocaleString("en-US", { maximumFractionDigits: 1 });

function Stat({ label, value }: { label: React.ReactNode; value: string }) {
  return (
    <div>
      <dt className="text-[10px] text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium tabular-nums">{value}</dd>
    </div>
  );
}

export function PlotActions() {
  const send = usePlannerStore((s) => s.send);
  const drawing = usePlannerStore((s) => s.drawing);
  const plot = usePlannerStore((s) => s.plot);
  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-1.5">
        <Button size="sm" variant={drawing ? "default" : "outline"} onClick={() => send({ kind: "draw" })}>
          <PenLine /> {plot ? "Redraw" : "Draw"}
        </Button>
        <Button size="sm" variant="outline" disabled={!plot} onClick={() => send({ kind: "clear" })}>
          <Trash2 /> Clear
        </Button>
        <Button size="sm" variant="outline" onClick={loadExampleSite} title="Load a real plot location in zone ย.9 (Soi Ari 4)">
          <Sparkles /> Example
        </Button>
      </div>
      <p className="text-[11px] leading-snug text-muted-foreground" aria-live="polite">
        {drawing
          ? "Click to place corners; click the first corner (or double-click) to finish. Self-crossing outlines are rejected."
          : plot
            ? "Drag corners to edit, drag a midpoint to add a corner, right-click a corner to delete it, drag the plot to move it."
            : "Draw a plot of any shape, or load the example site in zone ย.9."}
      </p>
    </div>
  );
}

export function PlotInputs() {
  const { measurements } = usePlanner();
  const roadEdgeIndex = usePlannerStore((s) => s.roadEdgeIndex);
  const setRoadEdgeIndex = usePlannerStore((s) => s.setRoadEdgeIndex);
  const roadWidthM = usePlannerStore((s) => s.roadWidthM);
  const setRoadWidthM = usePlannerStore((s) => s.setRoadWidthM);
  const buildingType = usePlannerStore((s) => s.buildingType);
  const setBuildingType = usePlannerStore((s) => s.setBuildingType);
  const picking = usePlannerStore((s) => s.pickingRoadEdge);
  const setPicking = usePlannerStore((s) => s.setPickingRoadEdge);
  const plot = usePlannerStore((s) => s.plot);
  const isExample = isExamplePlot(plot) && roadWidthM === EXAMPLE_SITE.roadWidthM;
  const widthIssue = roadWidthIssue(roadWidthM);

  return (
    <div className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor="road-edge" className="text-xs">
          <Term k="roadEdge">Road-facing edge</Term>
        </Label>
        <div className="flex gap-1.5">
          <select
            id="road-edge"
            className="h-8 min-w-0 flex-1 rounded-md border bg-transparent px-2 text-xs"
            value={roadEdgeIndex}
            disabled={!measurements}
            onChange={(e) => setRoadEdgeIndex(Number(e.target.value))}
          >
            {measurements?.edges.map((e) => (
              <option key={e.index} value={e.index}>
                Edge {e.index + 1} · {n1(e.lengthM)} m · faces {compass(e.facingDeg)}
              </option>
            )) ?? <option>Draw a plot first</option>}
          </select>
          <Button size="sm" variant={picking ? "default" : "outline"} disabled={!measurements} onClick={() => setPicking(!picking)} title="Pick the edge on the map">
            <MousePointerClick /> Pick
          </Button>
        </div>
        {measurements && (
          <p className="text-[11px] leading-snug text-muted-foreground">
            The road edge is drawn thick and red on the map. Choose it in the list, or press Pick and click the edge.
          </p>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="road-width" className="text-xs">
            Road <Term k="row">right-of-way</Term> (m)
          </Label>
          <Input
            id="road-width"
            type="number"
            inputMode="decimal"
            min={ROAD_WIDTH_RANGE_M.min}
            max={ROAD_WIDTH_RANGE_M.max}
            aria-invalid={widthIssue ? true : undefined}
            aria-describedby={widthIssue ? "road-width-error" : undefined}
            step={0.5}
            className="h-8 text-xs"
            value={Number.isFinite(roadWidthM) ? roadWidthM : ""}
            onChange={(e) => setRoadWidthM(e.target.value === "" ? Number.NaN : Number(e.target.value))}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="building-type" className="text-xs">Building type</Label>
          <select
            id="building-type"
            className="h-8 w-full rounded-md border bg-transparent px-2 text-xs"
            value={buildingType}
            onChange={(e) => setBuildingType(e.target.value as BuildingType)}
          >
            {TYPES.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      {widthIssue && (
        <p id="road-width-error" role="alert" className="text-xs text-rose-600">
          {widthIssue} Road setbacks, the sky plane and access rules depend on it, so nothing is calculated until it is set.
        </p>
      )}
      {isExample && (
        <p className="flex gap-1.5 text-[11px] text-amber-700">
          <TriangleAlert className="size-3.5 shrink-0" /> {EXAMPLE_SITE.roadWidthNote} The plot outline is illustrative, not a title-deed parcel.
        </p>
      )}
    </div>
  );
}

export function PlotMeasurementsView() {
  const { measurements, validation, dimensions } = usePlanner();
  const issues = validation?.issues.map((i) => (
    <p
      key={i.code}
      role={i.severity === "error" ? "alert" : undefined}
      className={i.severity === "error" ? "rounded-md bg-rose-50 p-2 text-xs text-rose-700" : "rounded-md bg-amber-50 p-2 text-xs text-amber-800"}
    >
      <span className="font-medium">{i.severity === "error" ? "Error: " : "Warning: "}</span>
      {i.message}
    </p>
  ));
  if (!measurements) return issues?.length ? <div className="space-y-2">{issues}</div> : null;
  return (
    <div className="space-y-2">
      {issues}
      <dl className="grid grid-cols-3 gap-2">
        <Stat label="Area" value={`${n1(measurements.areaM2)} m²`} />
        <Stat label="Perimeter" value={`${n1(measurements.perimeterM)} m`} />
        <Stat label={<Term k="frontage">Frontage</Term>} value={dimensions ? `${n1(dimensions.frontageM)} m` : "—"} />
        <Stat label="Width along road" value={dimensions ? `${n1(dimensions.widthAlongRoadM)} m` : "—"} />
        <Stat label="Depth" value={dimensions ? `${n1(dimensions.depthM)} m` : "—"} />
        <Stat label={<Term k="rai">Area (rai)</Term>} value={(measurements.areaM2 / 1600).toFixed(2)} />
      </dl>
      <details className="text-xs">
        <summary className="cursor-pointer text-muted-foreground">Coordinates and edges</summary>
        <p className="mt-1 text-muted-foreground">
          Centroid {measurements.centroid[1].toFixed(6)}, {measurements.centroid[0].toFixed(6)}
        </p>
        <table className="mt-1 w-full text-[11px] tabular-nums">
          <thead className="text-muted-foreground">
            <tr>
              <th className="text-left font-normal">#</th>
              <th className="text-left font-normal">Lat</th>
              <th className="text-left font-normal">Lng</th>
              <th className="text-right font-normal">Edge →</th>
            </tr>
          </thead>
          <tbody>
            {measurements.vertices.map(([lng, lat], i) => (
              <tr key={i}>
                <td>{i + 1}</td>
                <td>{lat.toFixed(6)}</td>
                <td>{lng.toFixed(6)}</td>
                <td className="text-right">{n1(measurements.edges[i].lengthM)} m</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}
