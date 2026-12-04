"use client";

import { MapPinned, TrainFront, TriangleAlert } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { RULE_LABELS } from "@/features/regulations/engine/labels";
import { fmtM, fmtM2 } from "@/features/regulations/engine/evaluate-site";
import type { ScenarioId } from "@/features/regulations/engine/types";
import { usePlanner } from "@/features/planner/planner-context";
import { usePlannerStore } from "@/store/planner-store";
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
