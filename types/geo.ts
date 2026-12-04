/** [lng, lat] in WGS84 degrees. */
export type LngLat = [number, number];

/** A closed ring of [lng, lat] positions. First and last positions are equal (GeoJSON style). */
export type LngLatRing = LngLat[];

/** Planar point in metres, in a local tangent frame centred on the plot. x = east, y = north. */
export interface Vec2 {
  x: number;
  y: number;
}

/** Open ring of planar points (no repeated closing vertex), counter-clockwise for outer rings. */
export type Ring2 = Vec2[];

/** A polygon with optional holes, in local metres. */
export interface Polygon2 {
  outer: Ring2;
  holes: Ring2[];
}
