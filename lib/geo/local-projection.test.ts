import { describe, expect, it } from "vitest";
import { createLocalProjection, ringToLocal } from "./local-projection";
import { area } from "./ring";

describe("local projection", () => {
  const proj = createLocalProjection([100.56, 13.73]);

  it("round-trips lng/lat", () => {
    const p: [number, number] = [100.5612, 13.7311];
    const [lng, lat] = proj.toLngLat(proj.toLocal(p));
    expect(lng).toBeCloseTo(p[0], 10);
    expect(lat).toBeCloseTo(p[1], 10);
  });

  it("uses WGS84 scale at Bangkok: ~110.64 km per degree of latitude, ~108.16 km of longitude", () => {
    // Reference values for 13.73° N on the WGS84 ellipsoid.
    expect(proj.toLocal([100.56, 13.74]).y).toBeCloseTo(1106.4, 0);
    expect(proj.toLocal([100.57, 13.73]).x).toBeCloseTo(1081.6, 0);
  });

  it("computes plot area in m²", () => {
    const d = 0.0005; // ~54 m × ~55 m
    const ring = ringToLocal(
      [[100.56, 13.73], [100.56 + d, 13.73], [100.56 + d, 13.73 + d], [100.56, 13.73 + d], [100.56, 13.73]],
      proj,
    );
    const expected = d * proj.kx * d * proj.ky;
    expect(expected).toBeGreaterThan(2990);
    expect(expected).toBeLessThan(2995); // 54.08 m × 55.32 m
    expect(area(ring)).toBeCloseTo(expected, 0);
  });
});
