"use client";

import { ArrowUpFromLine, CircleCheck, CircleHelp, CircleX, Layers, MoveHorizontal, Trees } from "lucide-react";
import type { ReactNode } from "react";
import { usePlanner } from "@/features/planner/planner-context";
import { fmtM, fmtM2 } from "@/features/regulations/engine/evaluate-site";
import type { Scenario } from "@/features/regulations/engine/types";
import { usePlannerStore } from "@/store/planner-store";
import { Term } from "./term";

const TYPE_NAME: Record<string, string> = {
  condo: "Condominiums",
  office: "Offices",
  hotel: "Hotels",
  townhouse: "Townhouses",
};

function Line({ icon, title, children }: { icon: ReactNode; title: ReactNode; children: ReactNode }) {
  return (
    <li className="flex gap-2.5">
      <span className="mt-0.5 shrink-0 text-muted-foreground" aria-hidden>
        {icon}
      </span>
      <div className="min-w-0 space-y-0.5">
        <p className="text-xs font-medium">{title}</p>
        <p className="text-[11px] leading-snug text-muted-foreground">{children}</p>
      </div>
    </li>
  );
}

const neighbourM = (s: Scenario, band: number) => Math.max(0, ...(s.bands[band]?.edgeSetbacks ?? []).filter((e) => e.role !== "road").map((e) => e.metres));
const roadM = (s: Scenario) => s.edgeSetbacks.find((e) => e.role === "road")?.metres ?? 0;

/**
 * The site's main limits as five plain sentences, before any table: what may
 * be built, how much, how tall, how far back, and how much ground stays open.
 * Every figure is read from the same rule evaluation the detailed cards use.
 */
export function PlainSummary() {
  const { evaluation, siteInput, measurements } = usePlanner();
  const storeFloorHeight = usePlannerStore((st) => st.floorHeightM);
  if (!evaluation || !siteInput || !measurements || evaluation.blocking.length || !evaluation.intensity || !evaluation.use) return null;
  const low = evaluation.scenarios.find((s) => s.id === "low-rise");
  const high = evaluation.scenarios.find((s) => s.id === "high-rise");
  const base = low?.available ? low : high?.available ? high : null;
  const highOk = !!high?.available;
  const { far, maxGfaM2 } = evaluation.intensity;
  const use = evaluation.use;
  const UseIcon = use.permission === "permitted" ? CircleCheck : use.permission === "prohibited" ? CircleX : CircleHelp;
  const os = evaluation.openSpace;
  const floorHeightM = storeFloorHeight >= 2.6 ? storeFloorHeight : 3.2;
  const typeName = TYPE_NAME[siteInput.buildingType] ?? "This building type";

  return (
    <section className="space-y-2.5 rounded-lg border bg-muted/30 p-3" aria-label="What the rules allow on this plot">
      <h3 className="text-sm font-semibold">What the rules allow on this {fmtM2(measurements.areaM2)} plot</h3>
      <ul className="space-y-2.5">
        <Line icon={<UseIcon className="size-4" />} title={use.permission === "permitted" ? `${typeName} are allowed here` : use.permission === "prohibited" ? `${typeName} are not allowed here` : `${typeName} are allowed with conditions`}>
          {use.detail}
        </Line>
        <Line
          icon={<Layers className="size-4" />}
          title={
            highOk ? (
              <>Up to {fmtM2(high!.maxGfaM2)} of floor space</>
            ) : (
              <>
                Up to {low?.maxGfaExclusive ? "just under " : ""}
                {fmtM2(low?.maxGfaM2 ?? maxGfaM2)} of floor space
              </>
            )
          }
        >
          All floors added together. The zone allows <Term k="far">{far} times the plot area</Term> ({fmtM2(maxGfaM2)})
          {!highOk && high?.unavailableReason ? <>. A bigger or taller building is not possible here: {high.unavailableReason}</> : "."}
        </Line>
        <Line icon={<ArrowUpFromLine className="size-4" />} title={highOk ? "Can rise above 23 m" : `Must stay under 23 m (up to ${Math.ceil(23 / floorHeightM) - 1} storeys at ${fmtM(floorHeightM)} each)`}>
          {base && (
            <>
              Height is also limited by a <Term k="skyPlane">slope rising from the road</Term>: about {fmtM(base.heightAtFrontLineM)} at the front of the building,
              more further back.
            </>
          )}
        </Line>
        {base && (
          <Line icon={<MoveHorizontal className="size-4" />} title="Keep back from the edges">
            At least {fmtM(roadM(base))} from the road and {fmtM(neighbourM(base, 0))} from neighbours at ground level
            {neighbourM(base, base.bands.length - 1) > neighbourM(base, 0) ? `, ${fmtM(neighbourM(base, base.bands.length - 1))} higher up` : ""}. These are the{" "}
            <Term k="setback">setbacks</Term>; the shaded bands on the map show them.
          </Line>
        )}
        {os && (
          <Line icon={<Trees className="size-4" />} title={`Leave at least ${fmtM2(os.buildingControlMinM2)} of open ground`}>
            {os.buildingControlPercentOfPlot}% of the plot, and never less than {os.osrPercent}% of the floor space. Half of the open ground must be
            planted soil.
          </Line>
        )}
      </ul>
    </section>
  );
}
