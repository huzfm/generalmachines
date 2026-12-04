import { CircleAlert, CircleCheck, CircleHelp, CircleMinus, CircleX, Info } from "lucide-react";
import type { VerificationStatus } from "@/data/regulations/schema";
import type { Outcome } from "@/features/regulations/engine/types";
import { cn } from "@/lib/utils";

const STATUS: Record<VerificationStatus, { label: string; className: string; title: string }> = {
  verified: {
    label: "Verified",
    className: "border-emerald-200 bg-emerald-50 text-emerald-800",
    title: "Value read in the full legal text; clause and page recorded.",
  },
  assumed: {
    label: "Assumed",
    className: "border-amber-200 bg-amber-50 text-amber-800",
    title: "An interpretation we made where the text is silent or ambiguous.",
  },
  unsupported: {
    label: "Not modelled",
    className: "border-zinc-200 bg-zinc-100 text-zinc-700",
    title: "Known to apply but not modelled by this tool.",
  },
  unknown: {
    label: "Unresolved",
    className: "border-rose-200 bg-rose-50 text-rose-800",
    title: "May apply; we could not establish whether or how.",
  },
};

export function StatusBadge({ status }: { status: VerificationStatus }) {
  const s = STATUS[status];
  return (
    <span title={s.title} className={cn("inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-medium", s.className)}>
      {s.label}
    </span>
  );
}

const OUTCOME = {
  pass: { Icon: CircleCheck, className: "text-emerald-600" },
  fail: { Icon: CircleX, className: "text-rose-600" },
  conditional: { Icon: CircleAlert, className: "text-amber-600" },
  info: { Icon: Info, className: "text-sky-600" },
  "not-applicable": { Icon: CircleMinus, className: "text-zinc-400" },
  unknown: { Icon: CircleHelp, className: "text-rose-500" },
} satisfies Record<Outcome, { Icon: typeof Info; className: string }>;

export function OutcomeIcon({ outcome, className }: { outcome: Outcome; className?: string }) {
  const { Icon, className: c } = OUTCOME[outcome];
  return <Icon className={cn("size-4 shrink-0", c, className)} aria-label={outcome} />;
}
