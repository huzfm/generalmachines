import type { LngLatRing } from "@/types/geo";

/**
 * A real location inside zone ย.9 (Phaya Thai district): the north-west side of
 * Soi Ari 4, a public lane in OpenStreetMap (way 124710070).
 *
 * The outline is ILLUSTRATIVE, not a title-deed parcel: it was drawn 4 m off
 * the lane's centreline to show an irregular plot fronting a real road. The
 * lane's right-of-way width is not recorded in OSM; the example's road width
 * is an assumption the user should replace with a surveyed value.
 */
export const EXAMPLE_SITE = {
  name: "Soi Ari 4, Phaya Thai (illustrative plot)",
  plot: [
    [100.5406639, 13.7807887],
    [100.5409587, 13.7811133],
    [100.5407082, 13.781355],
    [100.5405009, 13.7813174],
    [100.5403796, 13.7811566],
    [100.5404441, 13.7809554],
    [100.5406639, 13.7807887],
  ] as LngLatRing,
  roadEdgeIndex: 0,
  roadWidthM: 8,
  roadWidthNote: "Assumed 8 m right-of-way for the example; not surveyed.",
} as const;

/** True while the plot is still the example outline (by coordinates: the map may hand back a copy). */
export function isExamplePlot(plot: LngLatRing | null): boolean {
  const ex = EXAMPLE_SITE.plot;
  return !!plot && plot.length === ex.length && plot.every((p, i) => Math.abs(p[0] - ex[i][0]) < 1e-9 && Math.abs(p[1] - ex[i][1]) < 1e-9);
}
