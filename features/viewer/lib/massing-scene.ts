import * as THREE from "three";
import type { Envelope3D, FloorStack, MassingModel } from "@/features/envelope/lib/massing";
import type { Ring2 } from "@/types/geo";
import { extrudePolygons, outlineGeometry, polygonToShape, quadGeometry } from "./extrude";

export const MASSING_COLOURS = {
  envelope: 0x4f46e5,
  envelopeEdge: 0x312e81,
  envelopeGhost: 0xa5b4fc,
  floor: 0x0d9488,
  floorSelected: 0xf59e0b,
  maxHeight: 0xdc2626,
  skyPlane: 0xea580c,
} as const;

export interface MassingGeometryInput {
  plot: Ring2;
  model: MassingModel;
  envelope: Envelope3D;
  floors: FloorStack;
}

export interface MassingStyle {
  envelope: boolean;
  floors: boolean;
  maxHeight: boolean;
  skyPlane: boolean;
  opacity: number;
  selectedFloor: number | null;
  /** Emphasise one height rule when it is selected in the sidebar. */
  highlight: "sky-plane" | "max-height" | null;
  /**
   * A building concept is shown inside the envelope: the envelope takes a
   * paler colour and a lighter outline so the building reads first. Its
   * opacity still comes from the slider.
   */
  ghost: boolean;
}

const SLAB_M = 0.3;

/**
 * Owns the proposed-massing objects in the Three scene. Geometry is rebuilt
 * only when the envelope changes. Style changes (opacity, visibility, the
 * selected floor) only touch materials. Shared materials are created once, and
 * old geometries are disposed on every rebuild.
 */
export class MassingScene {
  readonly root = new THREE.Group();
  private envelopeGroup = new THREE.Group();
  private floorsGroup = new THREE.Group();
  private maxHeightGroup = new THREE.Group();
  private skyPlaneGroup = new THREE.Group();
  private floorMeshes: THREE.Mesh[] = [];
  private floorLines: THREE.LineSegments[] = [];

  private mats = {
    /** Inner caps between stacked envelope sections are not drawn: dozens of translucent caps pile up into an opaque haze. */
    hidden: new THREE.MeshBasicMaterial({ visible: false }),
    envelope: new THREE.MeshLambertMaterial({ color: MASSING_COLOURS.envelope, transparent: true, opacity: 0.35, side: THREE.DoubleSide, depthWrite: false }),
    envelopeEdge: new THREE.LineBasicMaterial({ color: MASSING_COLOURS.envelopeEdge, transparent: true, opacity: 0.9 }),
    floor: new THREE.MeshLambertMaterial({ color: MASSING_COLOURS.floor, transparent: true, opacity: 0.55, side: THREE.DoubleSide }),
    floorSelected: new THREE.MeshLambertMaterial({ color: MASSING_COLOURS.floorSelected, transparent: true, opacity: 0.85, side: THREE.DoubleSide }),
    floorEdge: new THREE.LineBasicMaterial({ color: 0x134e4a }),
    maxHeight: new THREE.MeshBasicMaterial({ color: MASSING_COLOURS.maxHeight, transparent: true, opacity: 0.15, side: THREE.DoubleSide, depthWrite: false }),
    maxHeightEdge: new THREE.LineDashedMaterial({ color: MASSING_COLOURS.maxHeight, dashSize: 1.5, gapSize: 1 }),
    skyPlane: new THREE.MeshBasicMaterial({ color: MASSING_COLOURS.skyPlane, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false }),
  };

  constructor() {
    this.root.add(this.envelopeGroup, this.floorsGroup, this.maxHeightGroup, this.skyPlaneGroup);
  }

  private clear(group: THREE.Group) {
    for (const child of [...group.children]) {
      group.remove(child);
      (child as THREE.Mesh).geometry?.dispose();
    }
  }

  private add(group: THREE.Group, obj: THREE.Object3D) {
    obj.frustumCulled = false; // the layer's camera matrix includes the model transform
    group.add(obj);
  }

  setGeometry(input: MassingGeometryInput | null) {
    for (const g of [this.envelopeGroup, this.floorsGroup, this.maxHeightGroup, this.skyPlaneGroup]) this.clear(g);
    this.floorMeshes = [];
    this.floorLines = [];
    if (!input) return;
    const { envelope, floors, model, plot } = input;

    envelope.sections.forEach((s, i) => {
      const geom = extrudePolygons(s.footprints, s.fromM, s.toM);
      if (!geom) return;
      // Outline setback steps and the top. The 1 m sky-plane steps would only add stripes.
      const isTop = i === envelope.sections.length - 1;
      // ExtrudeGeometry groups: 0 = caps, 1 = walls. Only the walls and the top cap are drawn.
      this.add(this.envelopeGroup, new THREE.Mesh(geom, [isTop ? this.mats.envelope : this.mats.hidden, this.mats.envelope]));
      if (!s.skyPlaneBinding || isTop) {
        this.add(this.envelopeGroup, new THREE.LineSegments(new THREE.EdgesGeometry(geom, 20), this.mats.envelopeEdge));
      }
    });

    for (const f of floors.floors) {
      const geom = extrudePolygons(f.footprints, f.fromM, f.fromM + SLAB_M);
      if (!geom) continue;
      const mesh = new THREE.Mesh(geom, this.mats.floor);
      mesh.userData.floorIndex = f.index;
      this.floorMeshes.push(mesh);
      this.add(this.floorsGroup, mesh);
      const line = new THREE.LineSegments(outlineGeometry(f.footprints, f.fromM + SLAB_M), this.mats.floorEdge);
      line.userData.floorIndex = f.index;
      this.floorLines.push(line);
      this.add(this.floorsGroup, line);
    }

    if (envelope.limit === "regime" && envelope.topM > 0) {
      const cap = new THREE.ShapeGeometry(polygonToShape({ outer: plot, holes: [] }));
      cap.translate(0, 0, envelope.topM);
      this.add(this.maxHeightGroup, new THREE.Mesh(cap, this.mats.maxHeight));
      const outline = new THREE.LineSegments(outlineGeometry([{ outer: plot, holes: [] }], envelope.topM), this.mats.maxHeightEdge);
      outline.computeLineDistances();
      this.add(this.maxHeightGroup, outline);
    }

    // Sky plane: rises from the far side of the road at ratio : 1 across the plot.
    // Drawn only up to a little above the envelope, where it explains the shape.
    const { a, u, n, minD, maxD: plotMaxD, minU, maxU } = model.frame;
    const zShown = envelope.topM + 6;
    const maxD = Math.max(minD + 1, Math.min(plotMaxD, zShown / model.scenario.heightPlane.ratio - model.scenario.heightPlane.roadWidthM));
    const corner = (s: number, d: number) =>
      new THREE.Vector3(a.x + u.x * s + n.x * d, a.y + u.y * s + n.y * d, Math.max(0, model.skyPlaneHeightAt(d)));
    this.add(
      this.skyPlaneGroup,
      new THREE.Mesh(
        quadGeometry([corner(minU - 2, minD), corner(maxU + 2, minD), corner(maxU + 2, maxD), corner(minU - 2, maxD)]),
        this.mats.skyPlane,
      ),
    );
  }

  setStyle(style: MassingStyle) {
    this.envelopeGroup.visible = style.envelope;
    this.floorsGroup.visible = style.floors || style.selectedFloor !== null;
    this.maxHeightGroup.visible = style.maxHeight || style.highlight === "max-height";
    this.skyPlaneGroup.visible = style.skyPlane || style.highlight === "sky-plane";
    this.mats.envelope.opacity = style.opacity;
    this.mats.envelope.color.setHex(style.ghost ? MASSING_COLOURS.envelopeGhost : MASSING_COLOURS.envelope);
    this.mats.envelopeEdge.opacity = Math.min(1, style.opacity + (style.ghost ? 0.25 : 0.4));
    this.mats.skyPlane.opacity = style.highlight === "sky-plane" ? 0.3 : 0.12;
    this.mats.maxHeight.opacity = style.highlight === "max-height" ? 0.35 : 0.15;
    for (const m of this.floorMeshes) {
      const selected = m.userData.floorIndex === style.selectedFloor;
      m.material = selected ? this.mats.floorSelected : this.mats.floor;
      // With a floor selected but the floors layer off, show only that floor.
      m.visible = style.floors || selected;
    }
    for (const l of this.floorLines) l.visible = style.floors || l.userData.floorIndex === style.selectedFloor;
  }

  /** The opacity the envelope is actually drawn with (exposed for tests). */
  get envelopeOpacity(): number {
    return this.mats.envelope.opacity;
  }

  dispose() {
    this.setGeometry(null);
    for (const m of Object.values(this.mats)) m.dispose();
  }
}
