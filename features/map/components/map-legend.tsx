"use client";

import { RULE_LABELS } from "@/features/regulations/engine/labels";
import type { ContextSource } from "@/features/site-context/lib/building-snapshot";
import { ASSUMED_CROWN_M, DEFAULT_HEIGHT_M, LEVEL_HEIGHT_M } from "@/features/site-context/lib/context-buildings";
import { DESIGN_COLOURS } from "@/features/viewer/lib/design-scene";
import { MASSING_COLOURS } from "@/features/viewer/lib/massing-scene";
import { EXCLUSION_COLOURS, HEIGHT_SOURCE_RAMPS, ROAD_ROW_COLOURS, COLLISION_COLOURS, TREE_COLOUR, UNKNOWN_HEIGHT_OPACITY, rampSwatch } from "../lib/map-style";

const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;

export type ContextStatus =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "ready"; counts: { recorded: number; levels: number; default: number }; source: ContextSource; trees: number; parts: number }
  | { state: "error"; message: string };

function Swatch({ colour, label }: { colour: string; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="size-3 shrink-0 rounded-sm border border-black/10" style={{ background: colour }} />
      <span>{label}</span>
    </div>
  );
}

function DashSwatch({ colour, label }: { colour: string; label: string }) {
  return (
    <div className="flex items-center gap-2">
      <span className="h-0 w-3 shrink-0 border-t-2 border-dashed" style={{ borderColor: colour }} />
      <span>{label}</span>
    </div>
  );
}

export function MapLegend({ context }: { context: ContextStatus }) {
  return (
    <details className="absolute bottom-8 left-3 max-h-[55%] w-64 overflow-y-auto rounded-lg border bg-background/95 px-3 py-2 text-[11px] shadow-sm backdrop-blur open:py-3">
      <summary className="cursor-pointer font-medium">Legend</summary>
      <div className="mt-2 space-y-2">
      <div className="space-y-1">
        <p className="font-medium">Plot (ground level)</p>
        <Swatch colour="#111827" label="Plot boundary" />
        <Swatch colour="#dc2626" label="Road-facing edge" />
        <Swatch colour="#16a34a" label="Buildable footprint" />
        {Object.entries(EXCLUSION_COLOURS).map(([id, c]) => (
          <Swatch key={id} colour={c} label={`Excluded by ${RULE_LABELS[id] ?? id}`} />
        ))}
      </div>
      <div className="space-y-1">
        <p className="font-medium">Roads at the plot</p>
        <DashSwatch colour={ROAD_ROW_COLOURS.entered} label="Right-of-way of the road you face, at the width you entered" />
        <DashSwatch colour={ROAD_ROW_COLOURS.estimated} label="Right-of-way of other roads, width estimated from road class" />
        <Swatch colour={ROAD_ROW_COLOURS.verified} label="Mapped road through the plot (removed from the buildable space)" />
        <Swatch colour={ROAD_ROW_COLOURS.possible} label="Possible overlap with an estimated road boundary (not removed)" />
        <p className="text-muted-foreground">Road centrelines are OSM data; there are no surveyed road boundaries.</p>
      </div>
      <div className="space-y-1">
        <p className="font-medium">Mapped restrictions on the plot</p>
        <Swatch colour={COLLISION_COLOURS["keep-out"]} label="Overlap kept clear: existing building, water, railway or restricted land" />
        <DashSwatch colour={COLLISION_COLOURS.demolish} label="Existing building marked for demolition / redevelopment" />
        <DashSwatch colour={COLLISION_COLOURS.advisory} label="Advisory: boundary sliver or pond (not removed)" />
        <p className="text-muted-foreground">Mapped (OpenStreetMap), not legally verified boundaries.</p>
      </div>
      <div className="space-y-1">
        <p className="font-medium">Building concept (3D)</p>
        <Swatch colour={hex(DESIGN_COLOURS.glass)} label="Glazing (ground-floor lobby darker)" />
        <Swatch colour={hex(DESIGN_COLOURS.slab)} label="Floor slab edge" />
        <Swatch colour={hex(DESIGN_COLOURS.roof)} label="Roof" />
        <Swatch colour={hex(DESIGN_COLOURS.ribbon)} label="Balcony bands (concept B)" />
        <Swatch colour={hex(DESIGN_COLOURS.ground)} label="Open ground on the plot" />
        <Swatch colour={hex(DESIGN_COLOURS.deck)} label="Planted roof deck (courtyard, terrace)" />
        <Swatch colour={hex(DESIGN_COLOURS.fail)} label="Floors failing the selected check" />
        <Swatch colour={hex(DESIGN_COLOURS.closest)} label="Floor closest to the selected limit" />
      </div>
      <div className="space-y-1">
        <p className="font-medium">Allowed space (3D)</p>
        <Swatch colour={hex(MASSING_COLOURS.envelope)} label="Maximum spatial envelope" />
        <Swatch colour={hex(MASSING_COLOURS.floor)} label="Floor slices" />
        <Swatch colour={hex(MASSING_COLOURS.maxHeight)} label="Height cap of the regime" />
        <Swatch colour={hex(MASSING_COLOURS.skyPlane)} label="Road sky plane (2 : 1)" />
      </div>
      <div className="space-y-1">
        <p className="font-medium">Surrounding buildings (OSM)</p>
        {context.state === "ready" ? (
          <>
            <Swatch colour={rampSwatch(HEIGHT_SOURCE_RAMPS.recorded)} label={`Recorded height (${context.counts.recorded}); taller is bluer`} />
            <Swatch colour={rampSwatch(HEIGHT_SOURCE_RAMPS.levels)} label={`Estimated: levels × ${LEVEL_HEIGHT_M} m (${context.counts.levels})`} />
            <div className="flex items-center gap-2">
              <span className="size-3 shrink-0 rounded-sm border border-dashed border-black/30" style={{ background: HEIGHT_SOURCE_RAMPS.default.low, opacity: UNKNOWN_HEIGHT_OPACITY + 0.2 }} />
              <span>{`No height in OSM: see-through, drawn at ${DEFAULT_HEIGHT_M} m (${context.counts.default})`}</span>
            </div>
            {context.parts > 0 && <p className="text-muted-foreground">{`Includes ${context.parts} mapped building parts (towers, podiums).`}</p>}
            <p className="text-muted-foreground">Footprints are OSM data; a facade colour is shown only where OSM records one.</p>
            <Swatch colour={TREE_COLOUR} label={`Mapped tree, OSM (${context.trees}); crown ${ASSUMED_CROWN_M} m unless recorded`} />
            <Swatch colour="#64748b" label="Existing building on the plot (outline only)" />
            <p className="text-muted-foreground" data-testid="context-source">
              {context.source.kind === "snapshot"
                ? `OSM snapshot stored with the app${context.source.osmBase ? ` (data of ${context.source.osmBase.slice(0, 10)})` : ""}.`
                : `Live from OSM (${context.source.host}).`}
            </p>
          </>
        ) : context.state === "loading" ? (
          <p className="text-muted-foreground">Loading OSM buildings… Showing basemap heights meanwhile, which do not say whether they are measured or estimated.</p>
        ) : context.state === "error" ? (
          <p className="text-muted-foreground">
            OSM building data unavailable ({context.message}). Showing basemap heights, which do not say whether they are measured or estimated.
          </p>
        ) : (
          <p className="text-muted-foreground">Zoom in to load buildings.</p>
        )}
      </div>
      </div>
    </details>
  );
}
