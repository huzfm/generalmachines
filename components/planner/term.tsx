"use client";

import type { ReactNode } from "react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

/** Plain-language definitions of the planning terms used in the interface. */
export const GLOSSARY = {
  far: "Floor Area Ratio: total floor area divided by plot area. In ย.9 the limit is 7, so a 1,000 m² plot may hold up to 7,000 m² of floor area.",
  gfa: "Gross floor area: the sum of every floor's area, measured from each floor's outline.",
  osr: "Open Space Ratio, as the Bangkok plan defines it: open (unbuilt) ground divided by total floor area, in percent. Not open ground divided by plot area.",
  setback: "The minimum distance a building must keep from a plot boundary or road. It can grow with the building's height.",
  row: "Right-of-way: the full legal width of the road, boundary to boundary, not just the paved lanes. Many rules depend on it.",
  skyPlane: "A sloping height limit from the road: at any point, the building may be at most twice as tall as the distance to the far side of the road.",
  envelope: "The largest 3D space a building may occupy after setbacks, height limits and the sky plane. A design fills only part of it.",
  frontage: "Length of the plot edge that faces the road.",
  highRise: "Under Bangkok building law a high-rise is 23 m or taller, and an extra-large building has 10,000 m² or more floor area. Both bring stricter access, setback and fire rules.",
  floorToFloor: "Vertical distance from one floor level to the next, including the slab.",
  coverage: "Share of the plot covered by the building's footprint seen from above.",
  rai: "Thai land unit: 1 rai = 1,600 m².",
  roadEdge: "The plot edge that adjoins the public road. Road setbacks, the sky plane and access rules are measured from it.",
} as const;

export type TermKey = keyof typeof GLOSSARY;

/** A term with a dotted underline that explains itself on hover or keyboard focus. */
export function Term({ k, children }: { k: TermKey; children: ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={<span tabIndex={0} />}
        className="cursor-help underline decoration-muted-foreground/60 decoration-dotted underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
      >
        {children}
      </TooltipTrigger>
      <TooltipContent className="max-w-72 leading-snug">{GLOSSARY[k]}</TooltipContent>
    </Tooltip>
  );
}
