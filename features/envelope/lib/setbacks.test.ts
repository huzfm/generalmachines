import { describe, expect, it } from "vitest";
import type { Ring2 } from "@/types/geo";
import { applyEdgeSetbacks, classifyEdges, polygonArea } from "./setbacks";

const rect = (w: number, h: number): Ring2 => [
  { x: 0, y: 0 },
  { x: w, y: 0 },
  { x: w, y: h },
  { x: 0, y: h },
];
const total = (r: ReturnType<typeof applyEdgeSetbacks>) => r.reduce((s, p) => s + polygonArea(p), 0);

describe("classifyEdges", () => {
  it("marks road edge front, opposite edge rear, others side", () => {
    expect(classifyEdges(rect(40, 30), 0)).toEqual(["front", "side", "rear", "side"]);
  });

  it("is orientation independent", () => {
    const cw = [...rect(40, 30)].reverse(); // edges: (0,h)->(w,h) top first
    expect(classifyEdges(cw, 0)).toEqual(["front", "side", "rear", "side"]);
  });
});

describe("applyEdgeSetbacks", () => {
  it("shrinks a rectangle by per-edge distances", () => {
    // front 6, sides 2, rear 3 → (40-4) × (30-9)
    const out = applyEdgeSetbacks(rect(40, 30), [6, 2, 3, 2]);
    expect(out).toHaveLength(1);
    expect(total(out)).toBeCloseTo(36 * 21, 1);
  });

  it("returns nothing when setbacks consume the plot", () => {
    expect(applyEdgeSetbacks(rect(10, 10), [6, 6, 6, 6])).toEqual([]);
  });

  it("handles a concave L-shaped plot", () => {
    const L: Ring2 = [
      { x: 0, y: 0 }, { x: 40, y: 0 }, { x: 40, y: 20 },
      { x: 20, y: 20 }, { x: 20, y: 40 }, { x: 0, y: 40 },
    ];
    const out = applyEdgeSetbacks(L, Array(6).fill(2));
    // Points ≥2 m from every edge. A mitred inward offset gives 896 m², but near
    // the reflex corner (20,20) distance is measured to the vertex, so the 2×2
    // square beyond the mitre is kept except a quarter circle of r=2: +(4 − π).
    const mitred = 36 * 16 + 16 * 20;
    expect(total(out)).toBeCloseTo(mitred + (4 - Math.PI), 1);
  });
});
