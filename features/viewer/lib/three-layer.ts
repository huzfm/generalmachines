import { MercatorCoordinate, type CustomLayerInterface, type CustomRenderMethodInput, type Map as MapLibreMap } from "maplibre-gl";
import * as THREE from "three";
import { metresPerDegree } from "@/lib/geo/local-projection";
import type { LngLat } from "@/types/geo";

/**
 * Maps the plot's local frame (true ground metres from `metresPerDegree`) into
 * MapLibre's Mercator space, linearised at the origin:
 * - x: metres → degrees of longitude → Mercator x;
 * - y: metres → degrees of latitude → Mercator y (which points south);
 * - z: metres of height use MapLibre's own altitude scale, the same one its
 *   extruded buildings use, so proposed and existing heights compare 1 : 1.
 * Plot vertices land within millimetres of their geographic positions.
 */
export function localToMercatorMatrix(origin: LngLat): THREE.Matrix4 {
  const mc = MercatorCoordinate.fromLngLat(origin, 0);
  const { kx, ky } = metresPerDegree(origin[1]);
  const sx = 1 / (360 * kx);
  const sy = -(Math.PI / 180) / (2 * Math.PI * Math.cos((origin[1] * Math.PI) / 180)) / ky;
  const sz = mc.meterInMercatorCoordinateUnits();
  return new THREE.Matrix4().makeTranslation(mc.x, mc.y, mc.z ?? 0).scale(new THREE.Vector3(sx, sy, sz));
}

/**
 * A MapLibre custom layer that draws a Three.js scene in the map's own WebGL
 * context. The camera comes from MapLibre on every frame, so zoom, pan, rotate
 * and pitch stay in sync. The scene shares the depth buffer with the map's 3D
 * buildings, so proposed and existing buildings hide each other correctly.
 *
 * Scene units: metres in a local frame at `origin`, x = east, y = north, z = up
 * (see `localToMercatorMatrix`). Mercator y points south, so the matrix flips
 * y. Materials are double-sided because the flip reverses triangle winding.
 *
 * Renders only when MapLibre repaints (no render loop of its own); call
 * `invalidate()` after changing the scene.
 */
export class ThreeLayer implements CustomLayerInterface {
  readonly id: string;
  readonly type = "custom" as const;
  readonly renderingMode = "3d" as const;

  readonly scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private renderer: THREE.WebGLRenderer | null = null;
  private map: MapLibreMap | null = null;
  private modelMatrix = new THREE.Matrix4();
  private readonly onError: (message: string) => void;

  constructor(id: string, origin: LngLat, onError: (message: string) => void) {
    this.id = id;
    this.onError = onError;
    this.setOrigin(origin);
    this.scene.add(new THREE.AmbientLight(0xffffff, 1.4));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-80, 60, 160); // from the north-west, high, in the z-up local frame
    this.scene.add(sun);
    const fill = new THREE.DirectionalLight(0xffffff, 0.5);
    fill.position.set(100, -80, 60);
    this.scene.add(fill);
  }

  /** Re-anchor the local frame (e.g. when a new plot is drawn). Does not move the camera. */
  setOrigin(origin: LngLat) {
    this.modelMatrix = localToMercatorMatrix(origin);
    this.invalidate();
  }

  onAdd(map: MapLibreMap, gl: WebGL2RenderingContext) {
    this.map = map;
    try {
      this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
      this.renderer.autoClear = false;
    } catch (err) {
      this.renderer = null;
      this.onError(`3D rendering is unavailable: ${(err as Error).message}`);
    }
  }

  onRemove() {
    this.renderer?.dispose();
    this.renderer = null;
    this.map = null;
  }

  render(_gl: WebGL2RenderingContext, args: CustomRenderMethodInput) {
    if (!this.renderer) return;
    const m = new THREE.Matrix4().fromArray(args.defaultProjectionData.mainMatrix as ArrayLike<number> as number[]);
    this.camera.projectionMatrix = m.multiply(this.modelMatrix);
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }

  invalidate() {
    this.map?.triggerRepaint();
  }
}
