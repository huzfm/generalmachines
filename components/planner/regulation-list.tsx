"use client";

import { ChevronDown, ExternalLink } from "lucide-react";
import { useState } from "react";
import { getSource } from "@/data/regulations/bangkok";
import type { SourceRef } from "@/data/regulations/schema";
import type { RuleCard } from "@/features/regulations/engine/types";
import { cn } from "@/lib/utils";
import { usePlannerStore } from "@/store/planner-store";
import { OutcomeIcon, StatusBadge } from "./status";

const GROUPS: { title: string; categories: RuleCard["category"][] }[] = [
  { title: "Use", categories: ["use"] },
  { title: "Floor area", categories: ["intensity"] },
  { title: "Open space", categories: ["open-space"] },
  { title: "Setbacks", categories: ["setback"] },
  { title: "Height", categories: ["height", "classification"] },
  { title: "Road access", categories: ["access"] },
  { title: "Other and unresolved", categories: ["other"] },
];

export function SourceLine({ s }: { s: SourceRef }) {
  const doc = getSource(s.documentId);
  return (
    <li className="space-y-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className="font-medium">{s.clause}</span>
        <span className="text-muted-foreground">p. {s.page}</span>
        <a href={doc.inspectedUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-sky-700 hover:underline">
          {doc.layer === "secondary" ? "secondary source" : "document read"} <ExternalLink className="size-3" />
        </a>
        {doc.officialUrl && (
          <a href={doc.officialUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-sky-700 hover:underline">
            official <ExternalLink className="size-3" />
          </a>
        )}
      </div>
      <p className="text-muted-foreground">{doc.titleEn}</p>
      {s.textTh && <p lang="th" className="rounded bg-muted/60 p-1.5 leading-relaxed">{s.textTh}</p>}
      <p>{s.translationEn}</p>
    </li>
  );
}

/** How selecting a rule shows on the map: as a shape, or as a budget in the metrics panel. */
const MAP_EFFECT: Record<string, string> = {
  "bc.road-setback": "Its exclusion zone is highlighted on the map.",
  "bc.openings": "Its exclusion zone is highlighted on the map.",
  "bc.around": "Its exclusion zone is highlighted on the map.",
  "bc.highrise-setback": "Its exclusion zone is highlighted on the map.",
  "bc.height-road": "The sky plane is shown in 3D.",
  "bc.classes": "The regime's height cap is shown in 3D.",
  "y9.far": "A floor-area budget, not a shape: see the metrics panel.",
  "bc.highrise-far": "A floor-area budget, not a shape: see the metrics panel.",
  "y9.far-bonus": "A floor-area budget, not a shape: see the metrics panel.",
  "y9.osr": "An open-space budget, not a shape: see the metrics panel.",
  "bc.open-space": "An open-space budget, not a shape: see the metrics panel.",
  "y9.permeable": "An open-space budget, not a shape: see the metrics panel.",
};

function Card({ card }: { card: RuleCard }) {
  const [open, setOpen] = useState(false);
  const highlighted = usePlannerStore((s) => s.highlightRuleId === card.ruleId);
  const setHighlight = usePlannerStore((s) => s.setHighlightRuleId);
  const effect = MAP_EFFECT[card.ruleId];
  return (
    <div className={cn("rounded-md border bg-card", highlighted && "border-amber-400 ring-1 ring-amber-300")}>
      <button
        type="button"
        onClick={() => {
          setOpen(!open);
          setHighlight(open ? null : card.ruleId);
        }}
        className="flex w-full items-start gap-2 p-2.5 text-left"
        aria-expanded={open}
      >
        <OutcomeIcon outcome={card.outcome} className="mt-0.5" />
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex items-start justify-between gap-2">
            <span className="text-[13px] leading-tight font-medium">{card.name}</span>
            <StatusBadge status={card.status} />
          </div>
          <p className="text-xs text-muted-foreground">{card.value}</p>
          <p className="text-xs font-medium tabular-nums">{card.result}</p>
        </div>
        <ChevronDown className={cn("mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <div className="space-y-2 border-t px-2.5 py-2 text-xs">
          {effect && <p className="rounded bg-amber-50 px-1.5 py-1 text-[11px] text-amber-900">{effect}</p>}
          <p className="leading-relaxed">{card.explanation}</p>
          <p className="text-[10px] tracking-wide text-muted-foreground uppercase">
            {card.layer === "zoning" ? "Zoning (comprehensive plan)" : "Building control"}
          </p>
          {card.sources.length > 0 ? (
            <ul className="space-y-2">
              {card.sources.map((s, i) => (
                <SourceLine key={i} s={s} />
              ))}
            </ul>
          ) : (
            <p className="text-muted-foreground">No source text: this item records a gap.</p>
          )}
        </div>
      )}
    </div>
  );
}

export function RegulationList({ cards }: { cards: RuleCard[] }) {
  return (
    <div className="space-y-4">
      {GROUPS.map((g) => {
        const items = cards.filter((c) => g.categories.includes(c.category));
        if (!items.length) return null;
        return (
          <section key={g.title} className="space-y-1.5">
            <h3 className="text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">{g.title}</h3>
            {items.map((c) => (
              <Card key={c.ruleId} card={c} />
            ))}
          </section>
        );
      })}
    </div>
  );
}
