"use client";

import { Info, TriangleAlert } from "lucide-react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { usePlanner } from "@/features/planner/planner-context";
import { fmtM, fmtM2 } from "@/features/regulations/engine/evaluate-site";
import { cn } from "@/lib/utils";
import { FLOOR_HEIGHT_RANGE_M, usePlannerStore } from "@/store/planner-store";
import { Term } from "./term";

export function MassingPanel() {
  const { evaluation, massing, massingPending } = usePlanner();
  const opacity = usePlannerStore((s) => s.envelopeOpacity);
  const setOpacity = usePlannerStore((s) => s.setEnvelopeOpacity);
  const floorHeightM = usePlannerStore((s) => s.floorHeightM);
  const setFloorHeightM = usePlannerStore((s) => s.setFloorHeightM);
  const selectedFloor = usePlannerStore((s) => s.selectedFloor);
  const setSelectedFloor = usePlannerStore((s) => s.setSelectedFloor);
  const scenarioId = usePlannerStore((s) => s.scenarioId);
  const designShown = usePlannerStore((s) => s.layers.design);

  if (!evaluation || evaluation.blocking.length) {
    return <p className="text-xs text-muted-foreground">The 3D envelope appears once a valid plot in zone ย.9 has a road width.</p>;
  }
  const scenario = evaluation.scenarios.find((s) => s.id === scenarioId);
  if (!scenario?.available) {
    return <p className="text-xs text-muted-foreground">No envelope for this regime: {scenario?.unavailableReason}</p>;
  }
  if (!massing) return <p className="text-xs text-muted-foreground">Building the envelope…</p>;

  const { envelope, floors } = massing;
  const heightInvalid = !(floorHeightM >= FLOOR_HEIGHT_RANGE_M.min && floorHeightM <= FLOOR_HEIGHT_RANGE_M.max);

  return (
    <div className={cn("space-y-3", massingPending && "opacity-60 transition-opacity")}>
      {envelope.empty ? (
        <p className="flex gap-1.5 rounded-md bg-rose-50 p-2 text-xs text-rose-700">
          <TriangleAlert className="size-3.5 shrink-0" /> Setbacks leave no buildable space on this plot in this regime, so no envelope is generated.
        </p>
      ) : (
        <p className="flex gap-1.5 text-[11px] leading-snug text-muted-foreground">
          <Info className="size-3.5 shrink-0" />
          The <Term k="envelope">envelope</Term> is the largest space a building may occupy. It holds {fmtM2(floors.theoreticalGfaM2)} of floor space, but the permitted floor area is{" "}
          {scenario.maxGfaExclusive ? "under" : "at most"} {fmtM2(scenario.maxGfaM2)}, and open space is required too, so a design fills only part of it.
        </p>
      )}

      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1.5">
          <Label htmlFor="envelope-opacity" className="text-xs">Envelope opacity</Label>
          <input
            id="envelope-opacity"
            type="range"
            min={0.05}
            max={1}
            step={0.05}
            value={opacity}
            onChange={(e) => setOpacity(Number(e.target.value))}
            className="h-8 w-full accent-indigo-600"
          />
          {designShown && <p className="text-[10px] leading-snug text-muted-foreground">Drawn faintly while a building option is on the map. Turn off “Selected building concept” in the map layers to see it solid.</p>}
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="floor-height" className="text-xs">
            <Term k="floorToFloor">Floor-to-floor</Term> (m)
          </Label>
          <Input
            id="floor-height"
            type="number"
            min={FLOOR_HEIGHT_RANGE_M.min}
            max={FLOOR_HEIGHT_RANGE_M.max}
            step={0.1}
            className="h-8 text-xs"
            value={Number.isFinite(floorHeightM) ? floorHeightM : ""}
            onChange={(e) => setFloorHeightM(e.target.value === "" ? Number.NaN : Number(e.target.value))}
          />
        </div>
      </div>
      {heightInvalid && (
        <p className="text-xs text-rose-600">
          Enter a floor-to-floor height between {FLOOR_HEIGHT_RANGE_M.min} and {FLOOR_HEIGHT_RANGE_M.max} m.
        </p>
      )}

      {!envelope.empty && !heightInvalid && (
        <div className="space-y-1">
          <div className="flex items-baseline justify-between text-[11px]">
            <span className="font-medium">Floors in the envelope</span>
            <span className="text-muted-foreground">
              {floors.floors.length} floors · {fmtM2(floors.theoreticalGfaM2)}
            </span>
          </div>
          {floors.floors.length === 0 ? (
            <p className="text-xs text-muted-foreground">No full floor of {fmtM(floorHeightM)} fits in the envelope.</p>
          ) : (
            <div className="max-h-48 overflow-y-auto rounded-md border">
              <table className="w-full text-[11px] tabular-nums">
                <thead className="sticky top-0 bg-background text-muted-foreground">
                  <tr>
                    <th className="px-2 py-1 text-left font-normal">Floor</th>
                    <th className="px-2 py-1 text-left font-normal">Level</th>
                    <th className="px-2 py-1 text-right font-normal">Area</th>
                  </tr>
                </thead>
                <tbody>
                  {[...floors.floors].reverse().map((f) => (
                    <tr
                      key={f.index}
                      onClick={() => setSelectedFloor(selectedFloor === f.index ? null : f.index)}
                      className={cn("cursor-pointer hover:bg-muted", selectedFloor === f.index && "bg-amber-100 hover:bg-amber-100")}
                      aria-selected={selectedFloor === f.index}
                    >
                      <td className="px-2 py-0.5">{f.index + 1}</td>
                      <td className="px-2 py-0.5">
                        {f.fromM.toFixed(1)}–{f.toM.toFixed(1)} m
                      </td>
                      <td className="px-2 py-0.5 text-right">{fmtM2(f.areaM2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="text-[10px] leading-snug text-muted-foreground">
            Areas come from the real footprint polygon of each floor. This is theoretical capacity, not a compliant design: FAR, open space, parking and
            the unresolved rules are not checked floor by floor. Click a floor to inspect it on the map.
          </p>
        </div>
      )}
    </div>
  );
}
