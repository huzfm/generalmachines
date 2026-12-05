"use client";

import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { RULE_LABELS } from "@/features/regulations/engine/labels";
import { usePlannerStore, type LayerVisibility } from "@/store/planner-store";

type BaseKey = Exclude<keyof LayerVisibility, "rules">;
const GROUPS: { title: string; items: { key: BaseKey; label: string }[] }[] = [
  {
    title: "Plot",
    items: [
      { key: "plot", label: "Plot boundary" },
      { key: "roadEdge", label: "Edge lengths and road edge" },
      { key: "footprint", label: "Buildable footprint (ground)" },
    ],
  },
  {
    title: "Proposed 3D",
    items: [
      { key: "design", label: "Selected building concept" },
      { key: "envelope", label: "Building envelope" },
      { key: "floors", label: "Floor slices" },
      { key: "maxHeight", label: "Maximum height" },
      { key: "skyPlane", label: "Height-dependent limit (sky plane)" },
    ],
  },
  {
    title: "Context",
    items: [
      { key: "context", label: "Surrounding buildings" },
      { key: "trees", label: "Mapped trees" },
      { key: "satellite", label: "Satellite imagery (Esri)" },
      { key: "zoning", label: "Zoning map" },
      { key: "stations", label: "Rail stations" },
    ],
  },
];

export function LayerToggles() {
  const layers = usePlannerStore((s) => s.layers);
  const setLayer = usePlannerStore((s) => s.setLayer);
  const setRuleLayer = usePlannerStore((s) => s.setRuleLayer);
  return (
    <div className="space-y-1.5 text-xs">
      {GROUPS.map((g) => (
        <div key={g.title} className="space-y-1.5">
          <p className="pt-1 text-[11px] font-medium text-muted-foreground">{g.title}</p>
          {g.items.map((l) => (
            <div key={l.key} className="flex items-center justify-between gap-2">
              <Label htmlFor={`layer-${l.key}`} className="text-xs font-normal">{l.label}</Label>
              <Switch id={`layer-${l.key}`} size="sm" checked={layers[l.key]} onCheckedChange={(v) => setLayer(l.key, v)} />
            </div>
          ))}
        </div>
      ))}
      <p className="pt-1 text-[11px] font-medium text-muted-foreground">Setback exclusions (ground level)</p>
      {Object.keys(layers.rules).map((id) => (
        <div key={id} className="flex items-center justify-between gap-2">
          <Label htmlFor={`layer-${id}`} className="text-xs font-normal capitalize">{RULE_LABELS[id] ?? id}</Label>
          <Switch id={`layer-${id}`} size="sm" checked={layers.rules[id]} onCheckedChange={(v) => setRuleLayer(id, v)} />
        </div>
      ))}
    </div>
  );
}
