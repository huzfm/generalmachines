import { MercatorCoordinate } from "maplibre-gl";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { SOI_ARI_SITE } from "@/features/plot/lib/example-site";
import { localToMercatorMatrix } from "./three-layer";
import { measurePlot } from "@/features/plot/lib/measure";

/**
 * Geographic alignment: a point in the plot's local metre frame, sent through
 * the same model matrix ThreeLayer uses, must land on the Mercator position of
 * its real longitude and latitude. Checks position, metric scale and
 * orientation (east stays east, north stays north) together.
 */
function modelMatrix(origin: [number, number]) {
  return { m: localToMercatorMatrix(origin), s: MercatorCoordinate.fromLngLat(origin, 0).meterInMercatorCoordinateUnits() };
}

describe("local frame ↔ map alignment", () => {
  const m = measurePlot(SOI_ARI_SITE.plot);
  const { m: matrix, s } = modelMatrix(m.projection.origin);

  it("every plot vertex lands on its geographic position (within 1 mm)", () => {
    m.local.forEach((v, i) => {
      const placed = new THREE.Vector3(v.x, v.y, 0).applyMatrix4(matrix);
      const truth = MercatorCoordinate.fromLngLat(m.vertices[i], 0);
      expect(Math.abs(placed.x - truth.x) / s).toBeLessThan(0.001);
      expect(Math.abs(placed.y - truth.y) / s).toBeLessThan(0.001);
    });
  });

  it("east is east and north is north", () => {
    const o = new THREE.Vector3(0, 0, 0).applyMatrix4(matrix);
    const e = new THREE.Vector3(10, 0, 0).applyMatrix4(matrix);
    const n = new THREE.Vector3(0, 10, 0).applyMatrix4(matrix);
    expect(e.x).toBeGreaterThan(o.x);
    expect(Math.abs(e.y - o.y)).toBeLessThan(1e-15);
    expect(n.y).toBeLessThan(o.y); // Mercator y grows southward
  });

  it("height is metric: 23 m up is 23 m of Mercator altitude", () => {
    const top = new THREE.Vector3(0, 0, 23).applyMatrix4(matrix);
    const truth = MercatorCoordinate.fromLngLat(m.projection.origin, 23);
    expect(top.z).toBeCloseTo(truth.z, 12);
  });
});
