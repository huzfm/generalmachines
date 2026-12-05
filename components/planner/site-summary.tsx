"use client";

import { Hammer, MapPinned, ShieldAlert, TrainFront, TriangleAlert } from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { RESTRICTION_LABEL, buildingsOnPlot, type CollisionItem } from "@/features/collisions/lib/collisions";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RULE_LABELS } from "@/features/regulations/engine/labels";
import { fmtM, fmtM2 } from "@/features/regulations/engine/evaluate-site";
import type { ScenarioId } from "@/features/regulations/engine/types";
import { usePlanner } from "@/features/planner/planner-context";
import { usePlannerStore } from "@/store/planner-store";
import { totalArea } from "@/lib/geo/polygons";
import { OutcomeIcon } from "./status";
import { Term } from "./term";

export function ZoneStatus() {
  const { evaluation, zoneMatch, station, data, validation } = usePlanner();
  if (!validation?.valid) return null;
  if (data.status === "error") {
    return <p className="rounded-md bg-rose-50 p-2 text-xs text-rose-700">Zoning data could not be loaded ({data.error}). No rules can be checked, and none are guessed. Check your connection and reload the page.</p>;
  }
  if (!evaluation || !zoneMatch || zoneMatch.status === "pending") {
    return <p className="text-xs text-muted-foreground">Checking the zoning map…</p>;
  }
  const tone =
    zoneMatch.status === "inside" && evaluation.zone ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900";
  return (
    <div className={`space-y-1 rounded-md border p-2 text-xs ${tone}`}>
      <p className="flex items-center gap-1.5 font-medium">
        <MapPinned className="size-3.5" />
        {zoneMatch.status === "inside"
          ? `Zone ${zoneMatch.parts[0].zone}${evaluation.zone ? ` · ${evaluation.zone.nameEn}` : ""}`
          : zoneMatch.status === "mixed"
            ? "Plot crosses zone boundaries"
            : zoneMatch.status === "unmapped"
              ? "Plot is on land the zoning map does not cover"
              : "Plot is outside the Bangkok plan area"}
      </p>
      {zoneMatch.status === "mixed" && (
        <p>{zoneMatch.parts.map((p) => `${p.zone} ${(p.share * 100).toFixed(1)}%`).join(" · ")}</p>
      )}
      {evaluation.blocking.map((b) => (
        <p key={b}>{b}</p>
      ))}
      {station && (
        <p className="flex items-center gap-1.5 opacity-80">
          <TrainFront className="size-3.5" /> Nearest station: {station.station.name ?? "unnamed"}, {Math.round(station.distanceM)} m
        </p>
      )}
    </div>
  );
}

export function AllowedSpace() {
  const { evaluation, envelopes } = usePlanner();
  const scenarioId = usePlannerStore((s) => s.scenarioId);
  const setScenarioId = usePlannerStore((s) => s.setScenarioId);
  if (!evaluation || evaluation.blocking.length || !evaluation.scenarios.length) return null;
  const scenario = evaluation.scenarios.find((s) => s.id === scenarioId) ?? evaluation.scenarios[0];
  const env = envelopes[scenario.id];
  const os = evaluation.openSpace;

  return (
    <div className="space-y-2">
      <Tabs value={scenario.id} onValueChange={(v) => setScenarioId(v as ScenarioId)}>
        <TabsList className="w-full">
          {evaluation.scenarios.map((s) => (
            <TabsTrigger key={s.id} value={s.id} className="text-xs">
              {s.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <p className="text-[11px] leading-snug text-muted-foreground">{scenario.description}</p>
      {!scenario.available ? (
        <p className="flex gap-1.5 rounded-md bg-rose-50 p-2 text-xs text-rose-700">
          <TriangleAlert className="size-3.5 shrink-0" /> {scenario.unavailableReason}
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
            <dt className="text-muted-foreground">
              Max floor area (<Term k="far">FAR</Term>)
            </dt>
            <dd className="text-right font-medium tabular-nums">
              {scenario.maxGfaExclusive ? "< " : "≤ "}
              {fmtM2(scenario.maxGfaM2)}
            </dd>
            <dt className="text-muted-foreground">Height range</dt>
            <dd className="text-right font-medium tabular-nums">
              {scenario.heightRangeM.max === null
                ? `≥ ${fmtM(scenario.heightRangeM.min)}`
                : `${fmtM(scenario.heightRangeM.min)} – ${scenario.heightRangeM.maxExclusive ? "<" : ""}${fmtM(scenario.heightRangeM.max)}`}
            </dd>
            <dt className="text-muted-foreground">
              Height at front building line (<Term k="skyPlane">sky plane</Term>)
            </dt>
            <dd className="text-right font-medium tabular-nums">≤ {fmtM(scenario.heightAtFrontLineM)}</dd>
            <dt className="text-muted-foreground">Buildable footprint</dt>
            <dd className="text-right font-medium tabular-nums">{env ? fmtM2(env.footprintAreaM2) : "—"}</dd>
            {os && (
              <>
                <dt className="text-muted-foreground">Ground coverage at full FAR</dt>
                <dd className="text-right font-medium tabular-nums">≤ {fmtM2(os.maxCoverageAtMaxGfaM2)}</dd>
              </>
            )}
          </dl>
          {env && env.footprints.length === 0 && (
            <p className="rounded-md bg-rose-50 p-2 text-xs text-rose-700">Setbacks leave no buildable area on this plot in this regime.</p>
          )}
          {env && env.footprints.length > 1 && (
            <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-800">Setbacks split the buildable area into {env.footprints.length} separate pieces.</p>
          )}
          <div className="space-y-1">
            <p className="text-[11px] font-medium text-muted-foreground">
              <Term k="setback">Setback</Term> per edge
            </p>
            <ul className="space-y-0.5 text-[11px] tabular-nums">
              {scenario.edgeSetbacks.map((e) => (
                <li key={e.edgeIndex} className="flex justify-between gap-2">
                  <span>
                    Edge {e.edgeIndex + 1} {e.role === "road" ? "(road)" : ""}
                  </span>
                  <span className="truncate text-muted-foreground">
                    {fmtM(e.metres)} · {e.governingRuleId ? (RULE_LABELS[e.governingRuleId] ?? e.governingRuleId) : "none"}
                  </span>
                </li>
              ))}
            </ul>
          </div>
          <p className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
            <OutcomeIcon outcome={scenario.access.outcome} /> {scenario.access.detail}
          </p>
        </>
      )}
      {evaluation.warnings.map((w) => (
        <p key={w} className="flex gap-1.5 rounded-md bg-amber-50 p-2 text-[11px] text-amber-800">
          <TriangleAlert className="size-3.5 shrink-0" /> {w}
        </p>
      ))}
    </div>
  );
}

/**
 * Road-overlap check: mapped public roads (OSM centrelines) that reach into the plot.
 * - Verified: a road runs through the plot. Its area and its road setback are removed from the buildable space.
 * - Possible: an estimated right-of-way reaches into the plot from outside. Warned about, not removed.
 */
export function RoadOverlapStatus() {
  const { roads, keepOut, validation, evaluation } = usePlanner();
  if (!validation?.valid || !evaluation || evaluation.blocking.length) return null;
  if (!roads) return <p className="text-xs text-muted-foreground" data-testid="road-check">Road check: waiting for the map&apos;s road data around the plot…</p>;
  const verified = roads.overlaps.filter((o) => o.kind === "verified");
  const possible = roads.overlaps.filter((o) => o.kind === "estimated");
  const removedM2 = keepOut.filter((k) => k.ruleId.startsWith("road.")).reduce((s, k) => s + totalArea(k.polygons), 0);
  const widthText = (o: (typeof roads.overlaps)[number]) =>
    `${fmtM(o.road.widthM)} right-of-way ${o.road.widthSource === "entered" ? "as you entered it" : "estimated from the road class"}`;
  if (!verified.length && !possible.length)
    return (
      <p className="text-xs text-muted-foreground" data-testid="road-check">
        Road check: no mapped public road reaches into the plot ({roads.roads.length} nearby, OSM centrelines).
      </p>
    );
  return (
    <div className="space-y-1.5" data-testid="road-check">
      {verified.map((o) => (
        <div key={o.road.id} className="space-y-0.5 rounded-md border border-rose-200 bg-rose-50 p-2 text-xs text-rose-900">
          <p className="flex items-center gap-1.5 font-medium">
            <TriangleAlert className="size-3.5" /> {o.road.label} runs through the plot
          </p>
          <p>
            A mapped public road crosses the plot ({fmtM2(o.areaM2)} of road, {widthText(o)}). A public road cannot be built on, so it and its road setback
            are removed from the buildable space.
          </p>
        </div>
      ))}
      {verified.length > 0 && <p className="text-xs text-rose-900">Removed from the buildable space: {fmtM2(removedM2)} (road and setback). Road position: OSM, verified on the map; width: see above.</p>}
      {possible.map((o) => (
        <div key={o.road.id} className="space-y-0.5 rounded-md border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">
          <p className="flex items-center gap-1.5 font-medium">
            <TriangleAlert className="size-3.5" /> Plot may extend into {o.road.label}
          </p>
          <p>
            With a {widthText(o)}, the road&apos;s boundary would lie up to {fmtM(o.depthM)} inside the plot ({fmtM2(o.areaM2)}).
            {o.facing ? " Check that the road edge was drawn on the road boundary, not the centre of the road, and the right-of-way you entered." : " Check the plot outline against the road on the map."}{" "}
            This boundary is estimated (no cadastral data), so the area is not removed.
          </p>
        </div>
      ))}
    </div>
  );
}


const pctOf = (a: number, b: number) => (b > 0 ? `${Math.round((a / b) * 100)}%` : "—");

/**
 * Collision check: mapped existing buildings, water, railways and restricted land on the plot (Turf.js).
 * Existing buildings are kept clear unless the user marks them for demolition / redevelopment.
 */
export function CollisionStatus() {
  const { collisions, validation, evaluation } = usePlanner();
  const demolition = usePlannerStore((s) => s.demolition);
  const setDemolish = usePlannerStore((s) => s.setDemolish);
  const setDemolishAll = usePlannerStore((s) => s.setDemolishAll);
  if (!validation?.valid || !evaluation || evaluation.blocking.length || !collisions) return null;
  const { items, status, plotAreaM2, keepOutM2 } = collisions;
  const keep = items.filter((i) => i.treatment === "keep-out");
  const others = keep.filter((i) => i.kind !== "building");
  const buildings = buildingsOnPlot(collisions);
  const advisory = items.filter((i) => i.treatment === "advisory");
  const waiting = [status.buildings !== "ready" && "existing buildings", status.tiles !== "ready" && "water and rail"].filter(Boolean);

  return (
    <div className="space-y-1.5" data-testid="collision-check">
      {waiting.length > 0 && <p className="text-xs text-muted-foreground">Collision check: waiting for map data around the plot ({waiting.join(", ")})…</p>}
      {!items.length && !waiting.length && (
        <p className="text-xs text-muted-foreground">Collision check: no mapped building, water body, railway or restricted land on the plot.</p>
      )}

      {others.map((i) => (
        <div key={i.id} className="space-y-0.5 rounded-md border border-rose-200 bg-rose-50 p-2 text-xs text-rose-900">
          <p className="flex items-center gap-1.5 font-medium">
            <ShieldAlert className="size-3.5" /> {RESTRICTION_LABEL[i.kind]} on the plot: {i.label}
          </p>
          <p>
            {fmtM2(i.areaM2)} of the plot overlaps it. It cannot be built on, so it is removed from the buildable space and any design touching it fails the
            checklist.
          </p>
        </div>
      ))}

      {buildings.length > 0 && (
        <div className="space-y-1 rounded-md border p-2 text-xs" data-testid="existing-buildings">
          <p className="flex items-center gap-1.5 font-medium">
            <Hammer className="size-3.5" /> {buildings.length} existing building{buildings.length > 1 ? "s" : ""} on the plot
          </p>
          <p className="text-muted-foreground">
            Kept clear unless you mark them for demolition or redevelopment. Kept buildings are shown in red and removed from the buildable space.
          </p>
          <label className="flex items-center justify-between gap-2 font-medium">
            <span>Redevelop the whole plot (demolish all)</span>
            <Switch size="sm" checked={demolition.all} onCheckedChange={setDemolishAll} aria-label="Mark all existing buildings on the plot for demolition" />
          </label>
          <ul className="space-y-0.5">
            {buildings.map((b) => (
              <BuildingRow key={b.id} item={b} all={demolition.all} onChange={(on) => setDemolish(b.id, on)} />
            ))}
          </ul>
        </div>
      )}

      {keep.length > 0 && (
        <p className="text-xs text-rose-900">
          Removed from the buildable space: {fmtM2(keepOutM2)} ({pctOf(keepOutM2, plotAreaM2)} of the plot).
        </p>
      )}

      {advisory.map((i) => (
        <p key={i.id} className="flex gap-1.5 rounded-md bg-amber-50 p-2 text-[11px] text-amber-800">
          <TriangleAlert className="size-3.5 shrink-0" /> {i.label}: {fmtM2(i.areaM2)} on the plot. {i.note}
        </p>
      ))}

      {items.length > 0 && (
        <p className="text-[10px] leading-snug text-muted-foreground">
          Mapped restrictions, not legally verified boundaries: positions from {collisions.buildingsOrigin || "OpenStreetMap"} and the basemap, good to a few
          metres; canal and railway widths are assumed. Only a cadastral survey establishes legal boundaries.
        </p>
      )}
    </div>
  );
}

function BuildingRow({ item, all, onChange }: { item: CollisionItem; all: boolean; onChange: (on: boolean) => void }) {
  const marked = item.treatment === "demolish";
  return (
    <li className="flex items-center justify-between gap-2">
      <span className={marked ? "text-muted-foreground line-through" : "text-rose-900"}>
        {item.label} · {fmtM2(item.areaM2)}
        {item.shareInside < 0.95 ? ` (${pctOf(item.shareInside, 1)} of it on the plot)` : ""}
      </span>
      <Switch size="sm" checked={marked} disabled={all} onCheckedChange={onChange} aria-label={`Mark ${item.label} for demolition`} />
    </li>
  );
}
