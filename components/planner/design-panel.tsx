"use client";

import { ChevronDown, CircleCheck, CircleHelp, CircleMinus, CircleX, TriangleAlert } from "lucide-react";
import type React from "react";
import { useEffect, useState } from "react";
import { SourceLine } from "@/components/planner/regulation-list";
import type { CheckStatus, ComplianceCheck, Design, OverallStatus } from "@/features/designs/types";
import { usePlanner } from "@/features/planner/planner-context";
import { fmtM, fmtM2 } from "@/features/regulations/engine/evaluate-site";
import { cn } from "@/lib/utils";
import { usePlannerStore } from "@/store/planner-store";
import { PlainSummary } from "./plain-summary";
import { Term } from "./term";

/** Stable per-object ids, so per-design UI state resets when the designs are regenerated. */
const ids = new WeakMap<object, number>();
let nextId = 0;
const objectId = (o: object) => {
  if (!ids.has(o)) ids.set(o, ++nextId);
  return ids.get(o)!;
};

const CHECK: Record<
  CheckStatus,
  { Icon: typeof CircleCheck; label: string; short: string; group: string; hint: string; row: string; icon: string }
> = {
  fail: {
    Icon: CircleX,
    label: "Fails",
    short: "Fail",
    group: "Breaks the rule",
    hint: "The building as drawn does not meet these rules.",
    row: "border-rose-200 bg-rose-50",
    icon: "text-rose-600",
  },
  unknown: {
    Icon: CircleHelp,
    label: "Cannot confirm",
    short: "Check",
    group: "To confirm elsewhere",
    hint: "These rules apply, but need details a massing study does not have (for example parking or landscaping). An architect or the district office must confirm them.",
    row: "border-amber-200 bg-amber-50",
    icon: "text-amber-600",
  },
  pass: {
    Icon: CircleCheck,
    label: "Passes",
    short: "Pass",
    group: "Meets the rule",
    hint: "Measured from the building's geometry and within the legal limit.",
    row: "border-emerald-200 bg-emerald-50/60",
    icon: "text-emerald-600",
  },
  "not-applicable": {
    Icon: CircleMinus,
    label: "Not applicable",
    short: "N/A",
    group: "Does not apply",
    hint: "These rules do not apply to a building of this size or type.",
    row: "border-zinc-200 bg-zinc-50",
    icon: "text-zinc-400",
  },
};

/** The overall verdict in plain words, and what it means for the user. */
const OVERALL: Record<OverallStatus, { label: string; detail: string; className: string; Icon: typeof CircleCheck }> = {
  "passes-evaluated": {
    label: "Meets every rule checked",
    detail: "Every rule that could be checked is met.",
    className: "bg-emerald-100 text-emerald-900",
    Icon: CircleCheck,
  },
  fails: {
    label: "Breaks a rule",
    detail: "This building would not be allowed as drawn.",
    className: "bg-rose-100 text-rose-900",
    Icon: CircleX,
  },
  "cannot-confirm": {
    label: "No rule broken · some items to confirm",
    detail: "Nothing checked here is broken, but a few rules need information this tool does not have.",
    className: "bg-amber-100 text-amber-900",
    Icon: CircleHelp,
  },
};

/** One sentence describing the building, for people who do not read planning tables. */
function describe(d: Design): string {
  const m = d.metrics!;
  return `A ${m.floorCount}-storey building, ${fmtM(m.heightM)} tall, with ${fmtM2(m.gfaM2)} of floor space. It covers ${fmtM2(m.footprintM2)} of the plot and leaves ${fmtM2(m.openSpaceM2)} as open ground.`;
}

const ORDER: CheckStatus[] = ["fail", "unknown", "pass", "not-applicable"];
const n = (v: number, d = 0) => v.toLocaleString("en-US", { maximumFractionDigits: d, minimumFractionDigits: d });

function DesignCard({ d, selected, onSelect }: { d: Design; selected: boolean; onSelect: () => void }) {
  const m = d.metrics;
  const overall = d.report ? OVERALL[d.report.status] : null;
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "w-full space-y-1.5 rounded-md border p-2.5 text-left text-xs transition-colors",
        selected ? "border-sky-500 bg-sky-50 ring-1 ring-sky-500" : "hover:bg-muted/60",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">{d.name}</span>
        {selected && <span className="text-[10px] font-medium text-sky-700">Selected · on map</span>}
      </div>
      {m ? (
        <>
          <p className="text-[11px] leading-snug">{describe(d)}</p>
          <dl className="grid grid-cols-4 gap-x-2 gap-y-1 text-[11px]">
            <Metric label="Storeys" value={String(m.floorCount)} />
            <Metric label="Height" value={fmtM(m.heightM)} />
            <Metric label="Floor space" value={fmtM2(m.gfaM2)} />
            <Metric label="Open ground" value={fmtM2(m.openSpaceM2)} />
          </dl>
          <div className="space-y-0.5">
            <div className="flex justify-between text-[10px] text-muted-foreground">
              <span>Uses of the floor space allowed</span>
              <span className="font-medium text-foreground tabular-nums">{n(m.utilisationPercent, 0)}%</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              <div className="h-full rounded-full bg-sky-500" style={{ width: `${Math.min(100, m.utilisationPercent)}%` }} />
            </div>
          </div>
        </>
      ) : (
        <p className="text-[11px] text-rose-700">Not possible on this plot: {d.infeasibleReasons[0]}</p>
      )}
      {overall && d.report && (
        <div className={cn("flex items-center gap-1.5 rounded px-1.5 py-1 text-[11px] font-medium", overall.className)}>
          <overall.Icon className="size-3.5 shrink-0" aria-hidden />
          <span>{overall.label}</span>
        </div>
      )}
    </button>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-medium tabular-nums">{value}</dd>
    </div>
  );
}

function Comparison({ designs }: { designs: Design[] }) {
  const rows: [React.ReactNode, (d: Design) => string][] = [
    ["Storeys", (d) => String(d.metrics!.floorCount)],
    ["Height", (d) => fmtM(d.metrics!.heightM)],
    [<>Total floor space (<Term k="gfa">GFA</Term>)</>, (d) => fmtM2(d.metrics!.gfaM2)],
    ["Size of a typical floor", (d) => fmtM2(d.metrics!.typicalFloorM2)],
    [<Term key="c" k="coverage">Ground covered</Term>, (d) => `${fmtM2(d.metrics!.footprintM2)} (${n(d.metrics!.coverageRatio * 100, 1)}%)`],
    ["Open ground", (d) => fmtM2(d.metrics!.openSpaceM2)],
    [<>Floor space ÷ plot (<Term k="far">FAR</Term>)</>, (d) => `${n(d.metrics!.far, 2)} : 1`],
    [<>Open ground ÷ floor space (<Term k="osr">OSR</Term>)</>, (d) => `${n(d.metrics!.osrPercent, 1)}%`],
    ["Floor space still allowed", (d) => fmtM2(Math.max(0, d.metrics!.remainingGfaM2))],
    ["Share of allowance used", (d) => `${n(d.metrics!.utilisationPercent, 1)}%`],
    ["Floors pulled in from the limit by", (d) => fmtM(d.params.insetM)],
  ];
  const ok = designs.filter((d) => d.metrics);
  if (ok.length < 2) return null;
  return (
    <table className="w-full text-[11px]">
      <caption className="sr-only">Side-by-side metrics of the two building concepts</caption>
      <thead>
        <tr className="text-left text-muted-foreground">
          <th className="py-1 font-normal" />
          {ok.map((d) => (
            <th key={d.id} className="py-1 text-right font-medium">
              {d.name.split(" · ")[0]}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, f], i) => (
          <tr key={i} className="border-t">
            <td className="py-1 text-muted-foreground">{label}</td>
            {ok.map((d) => (
              <td key={d.id} className="py-1 text-right tabular-nums">
                {f(d)}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Differences stated as measurements; neither design is called "better". */
function tradeOffs(a: Design, b: Design): string[] {
  const am = a.metrics;
  const bm = b.metrics;
  if (!am || !bm) return [];
  if (Math.abs(am.gfaM2 - bm.gfaM2) < 1 && Math.abs(am.openSpaceM2 - bm.openSpaceM2) < 1 && am.floorCount === bm.floorCount) {
    return ["On this plot both approaches give the same building: the limits leave no room to trade height for floor size."];
  }
  const short = (d: Design) => d.name.split(" · ")[0];
  const out: string[] = [];
  const dGfa = am.gfaM2 - bm.gfaM2;
  if (Math.abs(dGfa) >= 1) out.push(`${short(dGfa > 0 ? a : b)} has ${fmtM2(Math.abs(dGfa))} more floor space to sell or use.`);
  const dOpen = am.openSpaceM2 - bm.openSpaceM2;
  if (Math.abs(dOpen) >= 1) out.push(`${short(dOpen > 0 ? a : b)} leaves ${fmtM2(Math.abs(dOpen))} more open ground for gardens, parking or access.`);
  const dFloors = am.floorCount - bm.floorCount;
  if (dFloors !== 0) {
    const k = Math.abs(dFloors);
    out.push(`${short(dFloors > 0 ? a : b)} is taller: ${k} more storey${k === 1 ? "" : "s"} (${fmtM(Math.abs(am.heightM - bm.heightM))}).`);
  }
  out.push(`${short(am.typicalFloorM2 > bm.typicalFloorM2 ? a : b)} has bigger floors (${fmtM2(Math.max(am.typicalFloorM2, bm.typicalFloorM2))} vs ${fmtM2(Math.min(am.typicalFloorM2, bm.typicalFloorM2))}), so more flats per floor.`);
  if (a.report?.measuredClass.highRise || a.report?.measuredClass.extraLarge) {
    out.push("A counts as a high-rise (23 m or more, or 10,000 m² or more), which brings extra rules on access, fire roads and distance from neighbours.");
  }
  return out;
}

function CheckRow({ c, open, onToggle }: { c: ComplianceCheck; open: boolean; onToggle: () => void }) {
  const s = CHECK[c.status];
  return (
    <li className={cn("relative rounded border text-[11px]", s.row)}>
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex w-full items-start gap-1.5 p-1.5 text-left">
        <s.Icon className={cn("mt-px size-3.5 shrink-0", s.icon)} aria-hidden />
        <span className="min-w-0 flex-1">
          <span className="flex items-start justify-between gap-2">
            <span className="font-medium">{c.name}</span>
            <span className={cn("shrink-0 rounded px-1 text-[9px] font-semibold tracking-wide uppercase", s.icon)}>
              <span className="sr-only">Status: </span>
              {s.short}
            </span>
          </span>
          <span className="block text-muted-foreground">
            Required <span className="text-foreground">{c.required}</span> · Actual <span className="text-foreground">{c.actual}</span>
          </span>
        </span>
        <ChevronDown className={cn("mt-px size-3.5 shrink-0 transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="space-y-1.5 border-t px-1.5 py-1.5 pl-6">
          <p>{c.explanation}</p>
          <p>
            <span className="text-muted-foreground">How it is measured: </span>
            {c.method}
          </p>
          {c.conditions && (
            <p>
              <span className="text-muted-foreground">Conditions: </span>
              {c.conditions}
            </p>
          )}
          {c.floors && c.floors.length > 0 ? (
            <p className="text-rose-700">Floors {c.floors.map((i) => i + 1).join(", ")} are shown in red on the map.</p>
          ) : (
            c.closestFloor !== undefined && <p className="text-amber-700">Floor {c.closestFloor + 1}, the closest to this limit, is shown in amber on the map.</p>
          )}
          {c.sources.length > 0 && (
            <ul className="space-y-2">
              {c.sources.map((src, i) => (
                <SourceLine key={i} s={src} />
              ))}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

function Checklist({ d }: { d: Design }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const setHighlight = usePlannerStore((s) => s.setHighlight);
  if (!d.report) return null;
  const toggle = (c: ComplianceCheck) => {
    const next = openId === c.id ? null : c.id;
    setOpenId(next);
    const failing = c.floors ?? [];
    if (!next) setHighlight(null);
    else if (failing.length) setHighlight(c.ruleId, failing, "fail");
    else setHighlight(c.ruleId, c.closestFloor !== undefined ? [c.closestFloor] : [], "closest");
  };
  const overall = OVERALL[d.report.status];
  return (
    <div className="space-y-3">
      <div className={cn("space-y-0.5 rounded-md px-2.5 py-2 text-xs", overall.className)}>
        <p className="flex items-center gap-1.5 font-semibold">
          <overall.Icon className="size-4 shrink-0" aria-hidden />
          {d.name}: {overall.label}
        </p>
        <p className="text-[11px]">{overall.detail}</p>
      </div>
      <p className="text-[11px] text-muted-foreground">Click a rule to see how it was measured and its legal source. Floors involved light up on the map.</p>
      {ORDER.map((status) => {
        const items = d.report!.checks.filter((c) => c.status === status);
        if (!items.length) return null;
        const meta = CHECK[status];
        const body = (
          <ul className="space-y-1">
            {items.map((c) => (
              <CheckRow key={c.id} c={c} open={openId === c.id} onToggle={() => toggle(c)} />
            ))}
          </ul>
        );
        const heading = (
          <span className="flex items-center gap-1.5 text-xs font-semibold">
            <meta.Icon className={cn("size-3.5", meta.icon)} aria-hidden />
            {meta.group} ({items.length})
          </span>
        );
        // Problems and open items are shown; the long list of passes and non-applicable rules is folded.
        return status === "fail" || status === "unknown" ? (
          <section key={status} className="space-y-1.5" aria-label={meta.group}>
            {heading}
            <p className="text-[11px] text-muted-foreground">{meta.hint}</p>
            {body}
          </section>
        ) : (
          <details key={status} className="group space-y-1.5">
            <summary className="flex cursor-pointer list-none items-center justify-between rounded px-0.5 hover:bg-muted/50">
              {heading}
              <ChevronDown className="size-3.5 text-muted-foreground transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <p className="text-[11px] text-muted-foreground">{meta.hint}</p>
            {body}
          </details>
        );
      })}
    </div>
  );
}

export function DesignPanel() {
  const { designs, designsPending, measurements, validation } = usePlanner();
  const designId = usePlannerStore((s) => s.designId);
  const setDesignId = usePlannerStore((s) => s.setDesignId);
  const setScenarioId = usePlannerStore((s) => s.setScenarioId);
  const selected = designs && !designsPending ? (designs.designs.find((d) => d.id === designId) ?? designs.designs[0]) : undefined;
  const regime = selected?.metrics ? selected.params.regime : undefined;
  const clearFloorHighlight = usePlannerStore((s) => s.clearFloorHighlight);
  // Floor numbers change when designs regenerate: drop any highlight that pointed at the old ones.
  useEffect(() => {
    clearFloorHighlight();
  }, [designs, clearFloorHighlight]);
  // Show the envelope of the regime the selected design was built in (also after regeneration).
  useEffect(() => {
    if (regime) setScenarioId(regime);
  }, [regime, setScenarioId]);

  if (!measurements) {
    return (
      <p className="rounded-md border border-dashed p-3 text-xs leading-relaxed text-muted-foreground">
        Load the example site or draw a plot (step 1 on the left). Two building options and a rule check will appear here.
      </p>
    );
  }
  if (!validation?.valid) return <p className="text-xs text-muted-foreground">Fix the plot outline to generate concepts.</p>;
  // Never show results computed for an earlier version of the inputs.
  if (designsPending || !designs) return <p className="text-xs text-muted-foreground">Recalculating designs…</p>;
  if (designs.blocked.length) {
    return (
      <div className="space-y-1 text-xs">
        <p className="font-medium text-rose-700">No design can be generated yet:</p>
        <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
          {designs.blocked.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      </div>
    );
  }
  const [a, b] = designs.designs;
  if (!selected) return null;
  return (
    <div className="space-y-5">
      <PlainSummary />

      <section className="space-y-2" aria-label="Building concepts">
        <div>
          <h3 className="text-sm font-semibold">Two ways to build here</h3>
          <p className="text-[11px] text-muted-foreground">Both are generated from the rules. Click one to show it on the map and check it below.</p>
        </div>
        {designs.designs.map((d) => (
          <DesignCard key={d.id} d={d} selected={d.id === selected.id} onSelect={() => setDesignId(d.id)} />
        ))}
      </section>

      {a.metrics && b.metrics && (
        <section className="space-y-1.5 text-[11px]" aria-label="How they differ">
          <h3 className="text-sm font-semibold">How they differ</h3>
          <ul className="list-disc space-y-0.5 pl-4 text-muted-foreground">
            {tradeOffs(a, b).map((t) => (
              <li key={t}>{t}</li>
            ))}
          </ul>
          <p className="text-[10px] text-muted-foreground">Neither is ranked: which is better depends on your project.</p>
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center gap-1 font-medium text-sky-700 hover:underline">
              Full side-by-side figures
              <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden />
            </summary>
            <div className="mt-1.5">
              <Comparison designs={designs.designs} />
            </div>
          </details>
        </section>
      )}

      {!selected.feasible && selected.infeasibleReasons.length > 0 && (
        <div className="rounded border border-rose-200 bg-rose-50 p-2 text-[11px] text-rose-800">
          <p className="font-medium">{selected.name} is not possible on this plot, because of:</p>
          <ul className="list-disc pl-4">
            {selected.infeasibleReasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        </div>
      )}

      <section className="space-y-2" aria-label="Rule check">
        <h3 className="text-sm font-semibold">Does {selected.name.split(" · ")[0]} meet the rules?</h3>
        <Checklist key={objectId(selected)} d={selected} />
      </section>

      {(selected.notes.length > 0 || selected.adjustments.length > 0) && (
        <details className="group text-[11px]">
          <summary className="flex cursor-pointer list-none items-center gap-1 font-medium text-muted-foreground hover:text-foreground">
            How this concept was generated
            <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <div className="mt-1.5 space-y-1.5 text-muted-foreground">
            {selected.notes.map((t) => (
              <p key={t}>{t}</p>
            ))}
            {selected.adjustments.length > 0 && (
              <>
                <p className="font-medium text-foreground">Automatic adjustments ({selected.adjustments.length})</p>
                <ol className="list-decimal space-y-0.5 pl-4">
                  {selected.adjustments.map((x) => (
                    <li key={x.iteration}>
                      {x.trigger} → {x.action}
                    </li>
                  ))}
                </ol>
              </>
            )}
          </div>
        </details>
      )}

      <p className="flex items-start gap-1.5 text-[10px] leading-snug text-muted-foreground">
        <TriangleAlert className="mt-px size-3 shrink-0" aria-hidden />
        A first feasibility check, not a building permit or legal advice. Confirm with an architect and the Bangkok Metropolitan Administration.
      </p>
    </div>
  );
}
