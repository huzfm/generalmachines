"use client";

import { ChevronDown, Loader2 } from "lucide-react";
import { useState, type ReactNode } from "react";
import { usePlanner } from "@/features/planner/planner-context";
import { fmtM, fmtM2 } from "@/features/regulations/engine/evaluate-site";
import { cn } from "@/lib/utils";
import { usePlannerStore } from "@/store/planner-store";

const FAR_RULES = new Set(["y9.far", "y9.far-bonus", "bc.highrise-far"]);
const OPEN_SPACE_RULES = new Set(["y9.osr", "y9.permeable", "bc.open-space"]);
const HEIGHT_RULES = new Set(["bc.height-road", "bc.classes"]);

function Row({ label, value, sub, active }: { label: string; value: ReactNode; sub?: ReactNode; active?: boolean }) {
  return (
    <div className={cn("rounded px-1.5 py-1", active && "bg-amber-100 ring-1 ring-amber-300")}>
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-medium tabular-nums">{value}</span>
      </div>
      {sub && <p className="text-[10px] leading-snug text-muted-foreground">{sub}</p>}
    </div>
  );
}

/**
 * Compact figures for the selected regime. It keeps apart what fits in space
 * (the envelope and floor capacity) and what the law allows in floor area (FAR)
 * and open space, which are budgets, not shapes.
 */
export function MetricsPanel() {
  // Folded by default: the plain-language summary in the results panel covers the same limits.
  const [open, setOpen] = useState(false);
  const { measurements, evaluation, envelopes, massing, massingPending } = usePlanner();
  const scenarioId = usePlannerStore((s) => s.scenarioId);
  const floorHeightM = usePlannerStore((s) => s.floorHeightM);
  const hl = usePlannerStore((s) => s.highlightRuleId);
  if (!measurements || !evaluation || evaluation.blocking.length) return null;
  const scenario = evaluation.scenarios.find((s) => s.id === scenarioId);
  const env2d = envelopes[scenarioId];
  const os = evaluation.openSpace;
  const unresolved = evaluation.cards.filter((c) => c.status === "unknown" || c.status === "unsupported").length;

  // While the 3D massing is recalculating, its figures belong to the previous inputs: show none.
  const env = massingPending ? undefined : massing?.envelope;
  const floors = massingPending ? undefined : massing?.floors;
  const legalGfa = scenario?.maxGfaM2 ?? 0;
  const capacity = floors?.theoreticalGfaM2 ?? 0;

  const heightValue = !scenario?.available
    ? "—"
    : !env
      ? "…"
      : env.empty
        ? "no space"
        : `${env.topExclusive ? "< " : "≤ "}${fmtM(env.topM)}`;
  const heightSub = env
    ? env.limit === "regime"
      ? `Regime cap; the sky plane allows ${fmtM(scenario!.heightAtFrontLineM)} at the front building line`
      : env.limit === "sky-plane"
        ? `Set by the road sky plane (2 : 1); stepped every 1 m`
        : env.limit === "compute-cap"
          ? "Computation stopped at 400 m; no verified absolute cap"
          : "Setbacks leave no buildable footprint"
    : undefined;

  return (
    <div className="max-h-[45dvh] w-72 max-w-full overflow-y-auto rounded-lg border bg-background/95 text-[11px] shadow-sm backdrop-blur">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between px-3 py-2 font-medium" aria-expanded={open}>
        <span className="flex items-center gap-1.5">
          Technical figures · {scenario?.label ?? ""}
          {massingPending && <Loader2 className="size-3 animate-spin text-muted-foreground" aria-label="Updating" />}
        </span>
        <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="space-y-0.5 border-t px-1.5 py-1.5">
          <Row label="Plot area" value={fmtM2(measurements.areaM2)} />
          {!scenario?.available ? (
            <p className="px-1.5 py-1 text-rose-700">{scenario?.unavailableReason}</p>
          ) : (
            <>
              <Row label="Buildable footprint (ground)" value={env2d ? fmtM2(env2d.footprintAreaM2) : "—"} sub="Space left by setbacks at ground level" />
              <Row
                label="Max permitted floor area"
                value={`${scenario.maxGfaExclusive ? "< " : "≤ "}${fmtM2(legalGfa)}`}
                sub={evaluation.intensity ? `FAR ${evaluation.intensity.far} : 1 is a floor-area budget, not a shape` : undefined}
                active={hl !== null && FAR_RULES.has(hl)}
              />
              {os && (
                <Row
                  label="Required open space (at max floor area)"
                  value={`≥ ${fmtM2(os.requiredAtMaxGfaM2)}`}
                  sub={`Ground coverage ≤ ${fmtM2(os.maxCoverageAtMaxGfaM2)}; planted ≥ ${fmtM2(os.permeableMinAtMaxGfaM2)}`}
                  active={hl !== null && OPEN_SPACE_RULES.has(hl)}
                />
              )}
              <Row label="Max height" value={heightValue} sub={heightSub} active={hl !== null && HEIGHT_RULES.has(hl)} />
              <Row
                label="Theoretical floor capacity"
                value={floors ? `${floors.floors.length} floors · ${fmtM2(capacity)}` : "…"}
                sub={
                  floors
                    ? `At ${fmtM(floorHeightM)} floor-to-floor, filling the envelope. ${
                        capacity > legalGfa
                          ? `Exceeds the permitted floor area by ${fmtM2(capacity - legalGfa)}: a design can use only part of the envelope.`
                          : "Below the permitted floor area: the envelope, not FAR, is the limit."
                      }`
                    : undefined
                }
              />
            </>
          )}
          <p className="px-1.5 pt-1 text-[10px] leading-snug text-muted-foreground">
            {evaluation.warnings.length} warning(s) · {unresolved} rule(s) unresolved or not modelled. These figures are a feasibility estimate, not a compliance check.
          </p>
        </div>
      )}
    </div>
  );
}
