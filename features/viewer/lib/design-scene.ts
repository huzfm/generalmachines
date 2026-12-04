import * as THREE from "three";
import type { DesignGeometry } from "@/features/designs/types";
import { differencePolygons, openPolygons } from "@/lib/geo/polygons";
import type { Polygon2, Ring2 } from "@/types/geo";
import { extrudePolygons, outlineGeometry } from "./extrude";

export const DESIGN_COLOURS = {
  slab: 0xe7e2da,
  glass: 0x5f93b8,
  lobby: 0x3f6f8f,
  roof: 0xb8bcc2,
  ground: 0x8fbf7f,
  deck: 0x7fb069,
  ribbon: 0xf7f5f0,
  fail: 0xef4444,
  closest: 0xf59e0b,
} as const;

/** Slab edge (solid band at each floor's base) as a share of floor height, capped. */
const SLAB_SHARE = 0.18;
const SLAB_MAX_M = 0.6;
/** Mullion spacing on glazing (m). Purely visual. */
const MULLION_SPACING_M = 1.5;
/** Open ground is drawn as a thin landscaped layer, well below any floor. */
const GROUND_THICKNESS_M = 0.12;
/** Planted roof decks (courtyards, terraces) are drawn this thick on the roof below. */
const DECK_THICKNESS_M = 0.1;

/**
 * Facade treatments:
 * - curtain-wall: tall glazing with a thin slab edge (the tower, A);
 * - ribbon: deep white balcony bands wrapping each storey over recessed glass, the usual Bangkok
 *   low-rise condominium language (the courtyard block, B).
 * Both use only each floor's own polygon and height.
 */
export type FacadeStyle = "curtain-wall" | "ribbon";
const FACADE = {
  "curtain-wall": { share: SLAB_SHARE, maxM: SLAB_MAX_M },
  ribbon: { share: 0.34, maxM: 1.1 },
} as const;


/**
 * Glazing texture: vertical mullions with a soft vertical sheen, so facades read
 * as curtain wall rather than flat colour. ExtrudeGeometry gives wall UVs in
 * metres, so one repeat per MULLION_SPACING_M puts a mullion every 1.5 m.
 */
function glassTexture(): THREE.Texture | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = 64;
  c.height = 64;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  const g = ctx.createLinearGradient(0, 0, 64, 0);
  g.addColorStop(0, "#c9d7e3");
  g.addColorStop(0.5, "#ffffff");
  g.addColorStop(1, "#dbe6ef");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 64, 64);
  ctx.fillStyle = "#334155";
  ctx.fillRect(0, 0, 4, 64);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = THREE.RepeatWrapping;
  t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(1 / MULLION_SPACING_M, 1);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/**
 * Renders one generated building. Every part is cut from the checked floor
 * polygons and stays within each floor's height: a slab band at the base, a
 * glazed band above it (darker lobby glazing on the ground floor), and the top
 * floor's cap as the roof, outlined as a parapet line. Nothing is added above
 * the checked height. Open ground (plot minus the ground floor) is drawn as a
 * thin landscaped layer. Geometry is rebuilt only when the design changes, and
 * old buffers are disposed.
 */
export class DesignScene {
  readonly root = new THREE.Group();
  private floorObjects = new Map<number, THREE.Mesh[]>();
  private texture = glassTexture();
  private mats = {
    slab: new THREE.MeshLambertMaterial({ color: DESIGN_COLOURS.slab, side: THREE.DoubleSide }),
    glass: new THREE.MeshPhongMaterial({
      color: DESIGN_COLOURS.glass,
      map: this.texture,
      specular: 0xdbeafe,
      shininess: 90,
      transparent: true,
      opacity: 0.94,
      side: THREE.DoubleSide,
    }),
    lobby: new THREE.MeshPhongMaterial({
      color: DESIGN_COLOURS.lobby,
      map: this.texture,
      specular: 0xdbeafe,
      shininess: 60,
      side: THREE.DoubleSide,
    }),
    roof: new THREE.MeshLambertMaterial({ color: DESIGN_COLOURS.roof, side: THREE.DoubleSide }),
    ground: new THREE.MeshLambertMaterial({ color: DESIGN_COLOURS.ground, side: THREE.DoubleSide }),
    fail: new THREE.MeshLambertMaterial({ color: DESIGN_COLOURS.fail, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
    closest: new THREE.MeshLambertMaterial({ color: DESIGN_COLOURS.closest, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
    deck: new THREE.MeshLambertMaterial({ color: DESIGN_COLOURS.deck, side: THREE.DoubleSide }),
    ribbon: new THREE.MeshLambertMaterial({ color: DESIGN_COLOURS.ribbon, side: THREE.DoubleSide }),
    edge: new THREE.LineBasicMaterial({ color: 0x1f2937, transparent: true, opacity: 0.45 }),
    parapet: new THREE.LineBasicMaterial({ color: 0xf8fafc }),
  };

  setDesign(geometry: DesignGeometry | null, plot: Ring2 | null = null, facade: FacadeStyle = "curtain-wall") {
    const t0 = performance.now();
    this.build(geometry, plot, facade);
    performance.measure("viewer:setDesign", { start: t0, end: performance.now() });
  }

  private add(obj: THREE.Object3D) {
    obj.frustumCulled = false;
    this.root.add(obj);
  }

  private build(geometry: DesignGeometry | null, plot: Ring2 | null, facade: FacadeStyle) {
    for (const child of [...this.root.children]) {
      this.root.remove(child);
      (child as THREE.Mesh).geometry?.dispose();
    }
    this.floorObjects.clear();
    if (!geometry || !geometry.floors.length) return;

    // Open ground around the building.
    if (plot) {
      const plotPoly: Polygon2[] = [{ outer: plot, holes: [] }];
      const open = differencePolygons(plotPoly, geometry.floors[0].footprints);
      const g = extrudePolygons(open, 0, GROUND_THICKNESS_M);
      if (g) this.add(new THREE.Mesh(g, this.mats.ground));
    }

    // Planted decks wherever a roof is open to the sky below a higher storey (courtyards, terraces, setbacks).
    // Slivers under 2 m wide (the sky-plane steps of a tower) are left as plain roof.
    geometry.floors.slice(0, -1).forEach((f, i) => {
      const exposed = openPolygons(differencePolygons(f.footprints, geometry.floors[i + 1].footprints), 1);
      const g = extrudePolygons(exposed, f.toM, f.toM + DECK_THICKNESS_M);
      if (!g) return;
      this.add(new THREE.Mesh(g, this.mats.deck));
    });
    const band = FACADE[facade];

    const last = geometry.floors.length - 1;
    geometry.floors.forEach((f, i) => {
      const h = f.toM - f.fromM;
      const slabTop = f.fromM + Math.min(band.maxM, h * band.share);
      const meshes: THREE.Mesh[] = [];
      const slab = extrudePolygons(f.footprints, f.fromM, slabTop);
      const glass = extrudePolygons(f.footprints, slabTop, f.toM);
      if (slab) meshes.push(new THREE.Mesh(slab, facade === "ribbon" && i > 0 ? this.mats.ribbon : this.mats.slab));
      // ExtrudeGeometry groups: 0 = caps, 1 = walls. The top floor's cap is the roof.
      if (glass) meshes.push(new THREE.Mesh(glass, [i === last ? this.mats.roof : this.mats.slab, i === 0 ? this.mats.lobby : this.mats.glass]));
      for (const m of meshes) {
        m.userData.floorIndex = f.index;
        m.userData.material = m.material;
        this.add(m);
      }
      // A line at each slab edge defines the storeys; corners come from the edges of the glazing.
      this.add(new THREE.LineSegments(outlineGeometry(f.footprints, f.fromM), this.mats.edge));
      if (glass) this.add(new THREE.LineSegments(new THREE.EdgesGeometry(glass, 30), this.mats.edge));
      if (i === last) this.add(new THREE.LineSegments(outlineGeometry(f.footprints, f.toM), this.mats.parapet));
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
