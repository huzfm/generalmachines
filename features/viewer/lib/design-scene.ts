import * as THREE from "three";
import type { DesignGeometry } from "@/features/designs/types";
import { extrudePolygons } from "./extrude";

export const DESIGN_COLOURS = {
  spandrel: 0xe7e5e4,
  glass: 0x7dd3fc,
  roof: 0x57534e,
  fail: 0xef4444,
  closest: 0xf59e0b,
} as const;

/** Spandrel (solid band at each floor's base) as a share of floor height, capped at 1 m. */
const SPANDREL_SHARE = 0.32;
const SPANDREL_MAX_M = 1;
/** Mullion spacing on glazing (m). Purely visual. */
const MULLION_SPACING_M = 1.5;

/**
 * Vertical mullion lines drawn on a canvas. ExtrudeGeometry gives wall UVs in
 * metres, so repeating every MULLION_SPACING_M puts a mullion every 1.5 m.
 */
function mullionTexture(): THREE.Texture | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 4;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, 64, 4);
  ctx.fillStyle = "#475569";
  ctx.fillRect(0, 0, 5, 4);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / MULLION_SPACING_M, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Renders one generated building. Details are cut from each floor's own
 * polygon: spandrel and glazing bands split the floor's height, and the roof
 * is the top floor's cap. So no detail extends beyond the floor that was
 * checked. Geometry is rebuilt only when the design changes, and old buffers
 * are disposed.
 */
export class DesignScene {
  readonly root = new THREE.Group();
  private floorObjects = new Map<number, THREE.Mesh[]>();
  private texture = mullionTexture();
  private mats = {
    spandrel: new THREE.MeshLambertMaterial({ color: DESIGN_COLOURS.spandrel, side: THREE.DoubleSide }),
    glass: new THREE.MeshLambertMaterial({
      color: DESIGN_COLOURS.glass,
      map: this.texture,
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide,
    }),
    roof: new THREE.MeshLambertMaterial({ color: DESIGN_COLOURS.roof, side: THREE.DoubleSide }),
    fail: new THREE.MeshLambertMaterial({ color: DESIGN_COLOURS.fail, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
    closest: new THREE.MeshLambertMaterial({ color: DESIGN_COLOURS.closest, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
    edge: new THREE.LineBasicMaterial({ color: 0x44403c }),
  };

  setDesign(geometry: DesignGeometry | null) {
    const t0 = performance.now();
    this.build(geometry);
    performance.measure("viewer:setDesign", { start: t0, end: performance.now() });
  }

  private build(geometry: DesignGeometry | null) {
    for (const child of [...this.root.children]) {
      this.root.remove(child);
      (child as THREE.Mesh).geometry?.dispose();
    }
    this.floorObjects.clear();
    if (!geometry) return;
    const last = geometry.floors.length - 1;
    geometry.floors.forEach((f, i) => {
      const h = f.toM - f.fromM;
      const spandrelTop = f.fromM + Math.min(SPANDREL_MAX_M, h * SPANDREL_SHARE);
      const meshes: THREE.Mesh[] = [];
      const spandrel = extrudePolygons(f.footprints, f.fromM, spandrelTop);
      const glass = extrudePolygons(f.footprints, spandrelTop, f.toM);
      if (spandrel) meshes.push(new THREE.Mesh(spandrel, this.mats.spandrel));
      // ExtrudeGeometry groups: 0 = caps, 1 = walls. The top floor's cap is the roof.
      if (glass) meshes.push(new THREE.Mesh(glass, [i === last ? this.mats.roof : this.mats.spandrel, this.mats.glass]));
      for (const m of meshes) {
        m.frustumCulled = false;
        m.userData.floorIndex = f.index;
        m.userData.material = m.material;
        this.root.add(m);
      }
      if (glass) {
        const edges = new THREE.LineSegments(new THREE.EdgesGeometry(glass, 30), this.mats.edge);
        edges.frustumCulled = false;
        this.root.add(edges);
      }
      this.floorObjects.set(f.index, meshes);
    });
  }

  setStyle(style: { visible: boolean; highlightFloors: number[]; tone: "fail" | "closest" }) {
    const hlMat = style.tone === "fail" ? this.mats.fail : this.mats.closest;
    this.root.visible = style.visible;
    const hl = new Set(style.highlightFloors);
    for (const [index, meshes] of this.floorObjects) {
      for (const m of meshes) {
        m.material = hl.has(index) ? hlMat : (m.userData.material as THREE.Material | THREE.Material[]);
      }
    }
  }

  dispose() {
    this.setDesign(null);
    this.texture?.dispose();
    for (const m of Object.values(this.mats)) m.dispose();
  }
}
