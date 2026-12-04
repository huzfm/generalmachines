import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { polygonArea } from "@/features/envelope/lib/setbacks";
import type { Polygon2 } from "@/types/geo";
import { extrudePolygons, outlineGeometry } from "./extrude";

const square = (x0: number, y0: number, s: number) => [
  { x: x0, y: y0 },
  { x: x0 + s, y: y0 },
  { x: x0 + s, y: y0 + s },
  { x: x0, y: y0 + s },
];

/** Sum of triangle areas lying in the plane z = h (the top or bottom cap). */
function capArea(g: THREE.BufferGeometry, h: number) {
  const pos = g.getAttribute("position");
  const idx = g.getIndex();
  const n = idx ? idx.count : pos.count;
  const at = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, idx ? idx.getX(i) : i);
  let sum = 0;
  for (let i = 0; i < n; i += 3) {
    const [a, b, c] = [at(i), at(i + 1), at(i + 2)];
    if ([a, b, c].every((v) => Math.abs(v.z - h) < 1e-6)) sum += new THREE.Triangle(a, b, c).getArea();
  }
  return sum;
}

describe("polygon extrusion", () => {
  // A 20 m square with a 6 m courtyard (clockwise hole).
  const withHole: Polygon2 = { outer: square(0, 0, 20), holes: [square(7, 7, 6).reverse()] };

  it("extrudes between the given heights in metres", () => {
    const g = extrudePolygons([withHole], 9, 23)!;
    g.computeBoundingBox();
    const bb = g.boundingBox!;
    expect(bb.min.z).toBeCloseTo(9);
    expect(bb.max.z).toBeCloseTo(23);
    expect(bb.min.x).toBeCloseTo(0);
    expect(bb.max.x).toBeCloseTo(20);
    expect(bb.max.y).toBeCloseTo(20);
  });

  it("caps have the polygon's true area, holes excluded", () => {
    const g = extrudePolygons([withHole], 0, 3)!;
    expect(polygonArea(withHole)).toBeCloseTo(400 - 36);
    expect(capArea(g, 3)).toBeCloseTo(364, 3);
    expect(capArea(g, 0)).toBeCloseTo(364, 3);
  });

  it("handles clockwise input and several pieces", () => {
    const g = extrudePolygons([{ outer: square(0, 0, 10).reverse(), holes: [] }, { outer: square(30, 0, 5), holes: [] }], 0, 1)!;
    expect(capArea(g, 1)).toBeCloseTo(125, 3);
  });

  it("refuses empty or inverted input instead of making invalid geometry", () => {
    expect(extrudePolygons([], 0, 3)).toBeNull();
    expect(extrudePolygons([withHole], 5, 5)).toBeNull();
  });

  it("outlines include every ring", () => {
    const g = outlineGeometry([withHole], 2);
    expect(g.getAttribute("position").count).toBe((4 + 4) * 2);
  });
});
