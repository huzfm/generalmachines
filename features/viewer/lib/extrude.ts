import * as THREE from "three";
import { signedArea } from "@/lib/geo/ring";
import type { Polygon2, Ring2 } from "@/types/geo";

/**
 * Geometry is built in the plot's local metric frame: x = east, y = north,
 * z = up, metres. ThreeLayer maps that frame onto the map.
 */

const v2 = (r: Ring2, ccw: boolean) => {
  const pts = r.map((p) => new THREE.Vector2(p.x, p.y));
  return (signedArea(r) > 0) === ccw ? pts : pts.reverse();
};

export function polygonToShape(p: Polygon2): THREE.Shape {
  const shape = new THREE.Shape(v2(p.outer, true));
  for (const h of p.holes) shape.holes.push(new THREE.Path(v2(h, false)));
  return shape;
}

/** Extrude polygons (with holes) as a prism from z0 to z1 metres. */
export function extrudePolygons(polys: Polygon2[], z0: number, z1: number): THREE.BufferGeometry | null {
  if (!polys.length || !(z1 > z0)) return null;
  const geom = new THREE.ExtrudeGeometry(polys.map(polygonToShape), { depth: z1 - z0, bevelEnabled: false, curveSegments: 1 });
  geom.translate(0, 0, z0);
  return geom;
}

/** Closed outlines of polygons at height z, as line-segment pairs. */
export function outlineGeometry(polys: Polygon2[], z: number): THREE.BufferGeometry {
  const pts: number[] = [];
  for (const p of polys) {
    for (const r of [p.outer, ...p.holes]) {
      for (let i = 0; i < r.length; i++) {
        const a = r[i];
        const b = r[(i + 1) % r.length];
        pts.push(a.x, a.y, z, b.x, b.y, z);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
  return g;
}

/** A flat quad from four corner points (used for the sky plane). */
export function quadGeometry(corners: [THREE.Vector3, THREE.Vector3, THREE.Vector3, THREE.Vector3]): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry().setFromPoints(corners);
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.computeVertexNormals();
  return g;
}
