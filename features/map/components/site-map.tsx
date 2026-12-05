"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import * as maplibregl from "maplibre-gl";
import type { FeatureCollection } from "geojson";
import { useEffect, useRef, useState } from "react";
import { TerraDraw, TerraDrawPolygonMode, TerraDrawSelectMode, ValidateNotSelfIntersecting } from "terra-draw";
import { TerraDrawMapLibreGLAdapter } from "terra-draw-maplibre-gl-adapter";
import { usePlanner } from "@/features/planner/planner-context";
import { loadContextBuildings } from "@/features/site-context/lib/building-snapshot";
import { collectRoads, roadsSignature, type TileLineFeature } from "@/features/roads/lib/collect";
import { useRoadStore } from "@/features/roads/road-store";
import { buildingRestrictions, collectTileRestrictions, restrictionsSignature } from "@/features/collisions/lib/collect";
import { polygonRestriction } from "@/features/collisions/lib/collisions";
import { useRestrictionStore } from "@/features/collisions/restriction-store";
import type { ContextBuildings, ContextTrees } from "@/features/site-context/lib/context-buildings";
import { distanceToPolygon } from "@/features/site-context/lib/stations";
import { DesignScene } from "@/features/viewer/lib/design-scene";
import { MassingScene } from "@/features/viewer/lib/massing-scene";
import { ThreeLayer } from "@/features/viewer/lib/three-layer";
import { createLocalProjection } from "@/lib/geo/local-projection";
import { usePlannerStore } from "@/store/planner-store";
import type { LngLat, LngLatRing, Polygon2 } from "@/types/geo";
import { MapLegend, type ContextStatus } from "./map-legend";
import { MapToolbar } from "./map-toolbar";
import { MetricsPanel } from "./metrics-panel";
import {
  ATTRIBUTION,
  BASEMAP_STYLE_URL,
  BANGKOK_DEFAULT_VIEW,
  EXCLUSION_COLOURS,
  FALLBACK_BUILDINGS_LAYER_ID,
  BUILDING_EXTRUSION_PAINT,
  applyRealisticBasemap,
  contextBuildingColour,
  CONTEXT_LAYER_ID,
  CONTEXT_UNKNOWN_LAYER_ID,
  UNKNOWN_HEIGHT_OPACITY,
  TREE_COLOUR,
  ROAD_ROW_COLOURS,
  COLLISION_COLOURS,
  treeRadius,
  addSatelliteLayer,
  setSatellite,
  addFallbackBuildings,
  zoneColourExpression,
  zoneLatinLabel,
} from "../lib/map-style";

// maplibre-gl 6 resolves its worker from a computed file name, which bundlers cannot
// see, so the hashed asset Next.js emits is never found. Name it statically here so the
// bundler emits it and substitutes its real URL.
maplibregl.setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).href);

const EMPTY: FeatureCollection = { type: "FeatureCollection", features: [] };
const CONTEXT_RADIUS_M = 350;
const VIEW_3D = { pitch: 55, bearing: -25 };
const SPATIAL_HIGHLIGHT: Record<string, "sky-plane" | "max-height"> = {
  "bc.height-road": "sky-plane",
  "bc.classes": "max-height",
};

function plotBounds(plot: LngLat[]): [[number, number], [number, number]] {
  const lngs = plot.map((p) => p[0]);
  const lats = plot.map((p) => p[1]);
  return [
    [Math.min(...lngs), Math.min(...lats)],
    [Math.max(...lngs), Math.max(...lats)],
  ];
}
const REFETCH_DISTANCE_M = 150;

function polysToFeatures(polys: Polygon2[], toLngLat: (v: { x: number; y: number }) => LngLat, props: Record<string, unknown>) {
  return polys.map((p) => ({
    type: "Feature" as const,
    properties: props,
    geometry: {
      type: "Polygon" as const,
      coordinates: [p.outer, ...p.holes].map((r) => {
        const ring = r.map(toLngLat);
        ring.push(ring[0]);
        return ring;
      }),
    },
  }));
}

/** Ray-casting point-in-polygon on lng/lat (fine at plot scale). */
function insideRing(p: LngLat, ring: LngLat[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function setData(map: maplibregl.Map, id: string, data: FeatureCollection) {
  (map.getSource(id) as maplibregl.GeoJSONSource | undefined)?.setData(data);
}

function setVisible(map: maplibregl.Map, ids: string[], on: boolean) {
  for (const id of ids) if (map.getLayer(id)) map.setLayoutProperty(id, "visibility", on ? "visible" : "none");
}

export default function SiteMap() {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const rotateTargetRef = useRef<number | null>(null);
  /** OSM buildings are on the map (so the basemap fallback stays hidden while a later area loads). */
  const contextLoadedRef = useRef(false);
  const drawRef = useRef<TerraDraw | null>(null);
  const threeRef = useRef<ThreeLayer | null>(null);
  const massingRef = useRef<MassingScene | null>(null);
  const designRef = useRef<DesignScene | null>(null);
  const [threeError, setThreeError] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [fatal, setFatal] = useState<string | null>(null);
  const [tileError, setTileError] = useState(false);
  const [contextStatus, setContextStatus] = useState<ContextStatus>({ state: "idle" });
  const lastFetchRef = useRef<LngLat | null>(null);
  const [contextFc, setContextFc] = useState<ContextBuildings | null>(null);
  const [contextTrees, setContextTrees] = useState<ContextTrees | null>(null);
  /** The basemap's own layers (before this app added any), hidden under aerial imagery. */
  const basemapLayerIdsRef = useRef<string[]>([]);
  const abortRef = useRef<AbortController | null>(null);

  const planner = usePlanner();
  const layers = usePlannerStore((s) => s.layers);
  const command = usePlannerStore((s) => s.command);
  const picking = usePlannerStore((s) => s.pickingRoadEdge);
  const roadEdgeIndex = usePlannerStore((s) => s.roadEdgeIndex);
  const scenarioId = usePlannerStore((s) => s.scenarioId);
  const viewMode = usePlannerStore((s) => s.viewMode);
  const envelopeOpacity = usePlannerStore((s) => s.envelopeOpacity);
  const selectedFloor = usePlannerStore((s) => s.selectedFloor);
  const highlightRuleId = usePlannerStore((s) => s.highlightRuleId);
  const designId = usePlannerStore((s) => s.designId);
  const highlightFloors = usePlannerStore((s) => s.highlightFloors);
  const highlightTone = usePlannerStore((s) => s.highlightTone);

  // ── Map + Terra Draw, created once ─────────────────────────────────────────
  useEffect(() => {
    if (!containerRef.current) return;
    const { setPlot, setDrawing } = usePlannerStore.getState();

    let map: maplibregl.Map;
    try {
      map = new maplibregl.Map({
        container: containerRef.current,
        style: BASEMAP_STYLE_URL,
        center: BANGKOK_DEFAULT_VIEW.center,
        zoom: BANGKOK_DEFAULT_VIEW.zoom,
        pitch: VIEW_3D.pitch,
        bearing: VIEW_3D.bearing,
        maxPitch: 85,
        attributionControl: { compact: false, customAttribution: ATTRIBUTION },
      });
    } catch (e) {
      // MapLibre throws synchronously when WebGL is unavailable (disabled, blocklisted GPU, headless).
      // The sidebar keeps working; only the map is replaced by this message.
      queueMicrotask(() =>
        setFatal(
          `The 3D map needs WebGL, which this browser could not start (${(e as Error).message}). Enable hardware acceleration or try another browser. The rules and figures in the side panels still work.`,
        ),
      );
      return;
    }
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), "top-right");
    map.addControl(new maplibregl.ScaleControl({ unit: "metric" }), "bottom-right");

    const loadTimer = setTimeout(() => {
      if (!map.isStyleLoaded()) setFatal("The base map is taking too long to load. Check your connection and reload.");
    }, 20_000);
    map.on("webglcontextlost", () => setFatal("The graphics context was lost (WebGL). Reload the page to restore the map."));
    map.on("error", (e) => {
      // Before the style loads, any error is fatal; afterwards (a missing tile) it is not, but it is reported.
      if (!map.isStyleLoaded()) setFatal(`The base map could not be loaded: ${e.error?.message ?? "unknown error"}`);
      else setTileError(true);
    });

    let rafId = 0;
    map.once("load", () => {
      clearTimeout(loadTimer);
      const beforeSymbols = map.getStyle().layers.find((l) => l.type === "symbol")?.id;
      basemapLayerIdsRef.current = map.getStyle().layers.map((l) => l.id);
      applyRealisticBasemap(map);
      addSatelliteLayer(map);

      // Zoning: fill under labels, outline, and Latin zone codes (basemap fonts lack Thai glyphs).
      map.addSource("zoning", { type: "geojson", data: EMPTY });
      map.addLayer({ id: "zoning-fill", type: "fill", source: "zoning", paint: { "fill-color": zoneColourExpression, "fill-opacity": ["case", ["get", "supported"], 0.22, 0.1] } }, beforeSymbols);
      map.addLayer({ id: "zoning-line", type: "line", source: "zoning", paint: { "line-color": zoneColourExpression, "line-width": ["case", ["get", "supported"], 2, 0.8], "line-opacity": 0.8 } }, beforeSymbols);
      map.addLayer({
        id: "zoning-label",
        type: "symbol",
        source: "zoning",
        minzoom: 13,
        layout: { "text-field": ["get", "label"], "text-font": ["Noto Sans Bold"], "text-size": 12 },
        paint: { "text-color": "#3f3f46", "text-halo-color": "#ffffff", "text-halo-width": 1.5 },
      });

      addFallbackBuildings(map, beforeSymbols);
      map.addSource("context", { type: "geojson", data: EMPTY });
      map.addSource("context-trees", { type: "geojson", data: EMPTY });
      map.addLayer(
        {
          id: "context-trees",
          type: "circle",
          source: "context-trees",
          minzoom: 14,
          paint: {
            "circle-color": TREE_COLOUR,
            "circle-radius": treeRadius,
            "circle-opacity": 0.85,
            "circle-blur": 0.15,
            "circle-stroke-color": "#3f6b2c",
            "circle-stroke-width": 0.6,
            "circle-pitch-alignment": "map",
            "circle-pitch-scale": "map",
          },
        },
        beforeSymbols,
      );
      // Buildings with a height from OSM (recorded, or from floors) are solid; those with none are see-through.
      map.addLayer({
        id: CONTEXT_LAYER_ID,
        type: "fill-extrusion",
        source: "context",
        filter: ["!=", ["get", "heightSource"], "default"],
        paint: {
          "fill-extrusion-color": contextBuildingColour,
          "fill-extrusion-height": ["get", "heightM"],
          "fill-extrusion-base": ["get", "minHeightM"],
          ...BUILDING_EXTRUSION_PAINT,
        },
      });
      map.addLayer({
        id: CONTEXT_UNKNOWN_LAYER_ID,
        type: "fill-extrusion",
        source: "context",
        filter: ["==", ["get", "heightSource"], "default"],
        paint: {
          "fill-extrusion-color": contextBuildingColour,
          "fill-extrusion-height": ["get", "heightM"],
          "fill-extrusion-base": ["get", "minHeightM"],
          ...BUILDING_EXTRUSION_PAINT,
          "fill-extrusion-opacity": UNKNOWN_HEIGHT_OPACITY,
        },
      });

      map.addSource("context-onplot", { type: "geojson", data: EMPTY });
      map.addLayer({
        id: "context-onplot-line",
        type: "line",
        source: "context-onplot",
        paint: { "line-color": "#64748b", "line-width": 1.5, "line-dasharray": [1.5, 1.5] },
      });
      map.addSource("exclusions", { type: "geojson", data: EMPTY });
      map.addLayer({
        id: "exclusions-fill",
        type: "fill",
        source: "exclusions",
        paint: { "fill-color": ["match", ["get", "ruleId"], ...Object.entries(EXCLUSION_COLOURS).flat(), "#71717a"] as unknown as maplibregl.ExpressionSpecification, "fill-opacity": 0.35 },
      });
      // Collision check: mapped restrictions on the plot. Red = kept clear; slate dashed = marked for demolition;
      // amber dashed = advisory (boundary slivers, ponds).
      map.addSource("collision", { type: "geojson", data: EMPTY });
      map.addLayer({
        id: "collision-fill",
        type: "fill",
        source: "collision",
        filter: ["==", ["get", "treatment"], "keep-out"],
        paint: { "fill-color": COLLISION_COLOURS["keep-out"], "fill-opacity": 0.5 },
      });
      map.addLayer({
        id: "collision-line",
        type: "line",
        source: "collision",
        paint: {
          "line-color": ["match", ["get", "treatment"], "keep-out", COLLISION_COLOURS["keep-out"], "demolish", COLLISION_COLOURS.demolish, COLLISION_COLOURS.advisory],
          "line-width": ["match", ["get", "treatment"], "keep-out", 2.5, 2],
          "line-dasharray": [2, 1.5],
        },
      });
      // Road-overlap check: estimated right-of-way lines (dashed) and the part of the plot they cover.
      map.addSource("road-overlap", { type: "geojson", data: EMPTY });
      map.addLayer({
        id: "road-overlap-fill",
        type: "fill",
        source: "road-overlap",
        paint: {
          "fill-color": ["match", ["get", "kind"], "verified", ROAD_ROW_COLOURS.verified, ROAD_ROW_COLOURS.possible],
          "fill-opacity": ["match", ["get", "kind"], "verified", 0.45, 0.3],
        },
      });
      map.addSource("road-row", { type: "geojson", data: EMPTY });
      map.addLayer({
        id: "road-row-line",
        type: "line",
        source: "road-row",
        minzoom: 15,
        paint: {
          "line-color": ["match", ["get", "width"], "entered", ROAD_ROW_COLOURS.entered, ROAD_ROW_COLOURS.estimated],
          "line-width": 1.5,
          "line-dasharray": [3, 2],
          "line-opacity": 0.9,
        },
      });
      map.addSource("footprint", { type: "geojson", data: EMPTY });
      map.addLayer({ id: "footprint-fill", type: "fill", source: "footprint", paint: { "fill-color": "#16a34a", "fill-opacity": 0.35 } });
      map.addLayer({ id: "footprint-line", type: "line", source: "footprint", paint: { "line-color": "#15803d", "line-width": 2, "line-dasharray": [2, 1] } });

      map.addSource("plot-outline", { type: "geojson", data: EMPTY });
      map.addLayer({ id: "plot-outline-line", type: "line", source: "plot-outline", paint: { "line-color": "#111827", "line-width": 2.5 } });
      map.addSource("edges", { type: "geojson", data: EMPTY });
      map.addLayer({
        id: "edges-line",
        type: "line",
        source: "edges",
        paint: {
          "line-color": ["case", ["get", "isRoad"], "#dc2626", "#18181b"],
          "line-width": ["case", ["get", "isRoad"], 6, 1.5],
          "line-opacity": ["case", ["get", "isRoad"], 0.9, 0.6],
        },
      });
      map.addLayer({
        id: "edges-label",
        type: "symbol",
        source: "edges",
        layout: { "symbol-placement": "line-center", "text-field": ["get", "label"], "text-font": ["Noto Sans Regular"], "text-size": 11, "text-offset": [0, -0.9] },
        paint: { "text-color": "#18181b", "text-halo-color": "#ffffff", "text-halo-width": 1.5 },
      });

      map.addSource("stations", { type: "geojson", data: EMPTY });
      map.addLayer({ id: "stations-dot", type: "circle", source: "stations", minzoom: 12, paint: { "circle-radius": 5, "circle-color": "#0ea5e9", "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 } });
      map.addLayer({
        id: "stations-label",
        type: "symbol",
        source: "stations",
        minzoom: 14,
        layout: { "text-field": ["coalesce", ["get", "name"], ""], "text-font": ["Noto Sans Regular"], "text-size": 11, "text-offset": [0, 1.2] },
        paint: { "text-color": "#0369a1", "text-halo-color": "#fff", "text-halo-width": 1.2 },
      });

      // Proposed massing (Three.js) shares the depth buffer with the extruded context buildings.
      const massingScene = new MassingScene();
      const three = new ThreeLayer("massing-3d", BANGKOK_DEFAULT_VIEW.center, setThreeError);
      const designScene = new DesignScene();
      three.scene.add(massingScene.root);
      three.scene.add(designScene.root);
      map.addLayer(three);
      threeRef.current = three;
      massingRef.current = massingScene;
      designRef.current = designScene;

      // Terra Draw last, so its handles sit above every overlay.
      const draw = new TerraDraw({
        adapter: new TerraDrawMapLibreGLAdapter({ map }),
        modes: [
          new TerraDrawPolygonMode({
            validation: (feature) => ValidateNotSelfIntersecting(feature),
            styles: { fillColor: "#fde68a", fillOpacity: 0.15, outlineColor: "#b45309", outlineWidth: 2, closingPointColor: "#b45309" },
          }),
          new TerraDrawSelectMode({
            flags: {
              polygon: {
                feature: {
                  draggable: true,
                  coordinates: { midpoints: true, draggable: true, deletable: true },
                },
              },
            },
            validation: (feature) => ValidateNotSelfIntersecting(feature),
          }),
        ],
      });
      draw.start();
      drawRef.current = draw;

      const push = () => {
        const f = draw.getSnapshot().find((x) => x.geometry.type === "Polygon");
        setPlot(f ? (f.geometry.coordinates[0] as LngLatRing) : null);
      };
      // Throttle store updates to one per frame while a vertex is dragged.
      const schedule = () => {
        if (rafId) return;
        rafId = requestAnimationFrame(() => {
          rafId = 0;
          push();
        });
      };
      draw.on("finish", (id) => {
        const stale = draw.getSnapshot().filter((f) => f.id !== id).map((f) => f.id!);
        if (stale.length) draw.removeFeatures(stale);
        draw.setMode("select");
        draw.selectFeature(id);
        setDrawing(false);
        push();
      });
      draw.on("change", (_ids, type) => {
        if (type === "update" || type === "delete") schedule();
      });

      setReady(true);
    });

    return () => {
      clearTimeout(loadTimer);
      cancelAnimationFrame(rafId);
      abortRef.current?.abort();
      drawRef.current?.stop();
      drawRef.current = null;
      massingRef.current?.dispose();
      massingRef.current = null;
      designRef.current?.dispose();
      designRef.current = null;
      threeRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // ── Context buildings: refetch when the view or plot moves far enough ────
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const maybeFetch = (center: LngLat) => {
      if (map.getZoom() < 15) return;
      const last = lastFetchRef.current;
      if (last) {
        const p = createLocalProjection(last).toLocal(center);
        if (Math.hypot(p.x, p.y) < REFETCH_DISTANCE_M) return;
      }
      lastFetchRef.current = center;
      abortRef.current?.abort();
      const ctrl = new AbortController();
      abortRef.current = ctrl;
      setContextStatus({ state: "loading" });
      // Until OSM buildings arrive, show the basemap's own buildings rather than an empty city.
      if (!contextLoadedRef.current) setVisible(map, [FALLBACK_BUILDINGS_LAYER_ID], true);
      loadContextBuildings(center, CONTEXT_RADIUS_M, ctrl.signal).then(
        ({ buildings: fc, trees, source }) => {
          setContextFc(fc);
          setContextTrees(trees);
          contextLoadedRef.current = true;
          useRestrictionStore.getState().setBuildings({
            status: "ready",
            items: buildingRestrictions(fc),
            origin: source.kind === "snapshot" ? "OpenStreetMap (bundled snapshot)" : "OpenStreetMap (Overpass, live)",
            center,
            radiusM: CONTEXT_RADIUS_M,
          });
          const counts = { recorded: 0, levels: 0, default: 0 };
          for (const f of fc.features) counts[f.properties.heightSource]++;
          setContextStatus({ state: "ready", counts, source, trees: trees.features.length, parts: fc.features.filter((f) => f.properties.part).length });
          setVisible(map, [FALLBACK_BUILDINGS_LAYER_ID], false);
        },
        (err: Error) => {
          if (ctrl.signal.aborted) return;
          lastFetchRef.current = null; // retry on next move
          contextLoadedRef.current = false;
          setContextStatus({ state: "error", message: err.message });
          // The basemap's building outlines are used for the collision check instead (see the tile collection below).
          useRestrictionStore.getState().setBuildings({ status: "unavailable", items: [], origin: "", center: null, radiusM: 0 });
          // Fall back to the basemap's building heights, labelled as unverified.
          setVisible(map, [FALLBACK_BUILDINGS_LAYER_ID], true);
        },
      );
    };
    const onMoveEnd = () => {
      const c = map.getCenter();
      maybeFetch([c.lng, c.lat]);
    };
    map.on("moveend", onMoveEnd);
    onMoveEnd();
    return () => {
      map.off("moveend", onMoveEnd);
    };
  }, [ready]);

  // ── Existing buildings standing on the plot are drawn flat, so the proposal reads clearly ──
  const plotForContext = usePlannerStore((s) => s.plot);
  const demolition = usePlannerStore((s) => s.demolition);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !contextFc) return;
    // Debounced: surrounding buildings are not re-split on every drag frame.
    const t = setTimeout(
      () => {
        const ring = plotForContext ?? [];
        const onPlot: ContextBuildings["features"] = [];
        const around: ContextBuildings["features"] = [];
        for (const f of contextFc.features) {
          const pts = f.geometry.coordinates[0];
          const c: LngLat = [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
          // Only buildings marked for demolition / redevelopment are flattened; the others stay standing (and kept clear).
          const marked = demolition.all || demolition.ids.includes(`osm:${f.properties.osmId}`);
          (marked && ring.length > 3 && insideRing(c, ring) ? onPlot : around).push(f);
        }
        setData(map, "context", { type: "FeatureCollection", features: around } as unknown as FeatureCollection);
        setData(map, "context-onplot", { type: "FeatureCollection", features: onPlot } as unknown as FeatureCollection);
      },
      plotForContext ? 250 : 0,
    );
    return () => clearTimeout(t);
  }, [ready, contextFc, plotForContext, demolition]);

  // ── Mapped public roads near the plot, for the road-overlap check ──────────
  // Read from the basemap's own vector tiles (OSM centrelines), once tiles around the plot are loaded.
  const setMappedRoads = useRoadStore((s) => s.setRoads);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    let sig = "";
    let tileSig = "";
    let buildingSig = "";
    const collect = () => {
      const ring = plotForContext;
      if (!ring || ring.length < 3) {
        sig = "";
        setMappedRoads(null);
        return;
      }
      const lngs = ring.map((p) => p[0]);
      const lats = ring.map((p) => p[1]);
      const pad = 0.0008; // ~90 m: a wide road's half-width plus a margin
      const bbox: [number, number, number, number] = [Math.min(...lngs) - pad, Math.min(...lats) - pad, Math.max(...lngs) + pad, Math.max(...lats) + pad];
      // Only trust tiles that cover the whole plot: otherwise the result is unknown, not "no roads".
      const view = map.getBounds();
      if (!view.contains([bbox[0], bbox[1]]) || !view.contains([bbox[2], bbox[3]]) || map.getZoom() < 14) return;
      const source = Object.entries(map.getStyle().sources).find(([, src]) => src.type === "vector")?.[0];
      if (!source) return;
      const q = (sourceLayer: string) => map.querySourceFeatures(source, { sourceLayer }) as unknown as TileLineFeature[];
      const roads = collectRoads(q("transportation"), q("transportation_name"), bbox);
      const next = roadsSignature(roads);
      if (next !== sig) {
        sig = next;
        setMappedRoads(roads);
      }
      // Water, rail and restricted land for the collision check, from the same tiles.
      const store = useRestrictionStore.getState();
      const tiles = collectTileRestrictions(q, bbox);
      const tsig = restrictionsSignature(tiles);
      if (tsig !== tileSig || store.tiles.status !== "ready") {
        tileSig = tsig;
        store.setTiles({ status: "ready", items: tiles });
      }
      // No OSM building data: fall back to the basemap's building outlines (also OSM, via OpenMapTiles).
      if (store.buildings.status === "unavailable" || store.buildings.origin.startsWith("Basemap")) {
        const items = q("building").flatMap((f, i) => {
          const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates as LngLat[][]] : f.geometry.type === "MultiPolygon" ? (f.geometry.coordinates as LngLat[][][]) : [];
          return polys.flatMap((rings, k) => {
            const r = rings[0]?.[0];
            const inside = r && r[0] >= bbox[0] && r[0] <= bbox[2] && r[1] >= bbox[1] && r[1] <= bbox[3];
            const item = inside ? polygonRestriction(`tile:${r[0].toFixed(6)},${r[1].toFixed(6)}:${i}.${k}`, "building", "Building (basemap outline)", rings) : null;
            return item ? [item] : [];
          });
        });
        const bsig = restrictionsSignature(items);
        if (bsig !== buildingSig) {
          buildingSig = bsig;
          store.setBuildings({ status: "ready", items, origin: "Basemap building outlines (OpenMapTiles)", center: null, radiusM: 0 });
        }
      }
    };
    // The previous roads stay until the new ones are read: a dragged plot keeps its neighbours, with no flicker.
    const t = setTimeout(collect, 300);
    map.on("idle", collect);
    return () => {
      clearTimeout(t);
      map.off("idle", collect);
    };
  }, [ready, plotForContext, setMappedRoads]);

  // ── Mapped trees (OSM natural=tree) ─────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    setData(map, "context-trees", (contextTrees ?? { type: "FeatureCollection", features: [] }) as unknown as FeatureCollection);
  }, [ready, contextTrees]);

  // ── Zoning + stations data ───────────────────────────────────────────────
  const siteData = planner.data.status === "ready" ? planner.data.data : null;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !siteData) return;
    setData(map, "zoning", {
      type: "FeatureCollection",
      features: siteData.zones.features.map((f) => ({
        ...f,
        properties: { ...f.properties, label: zoneLatinLabel(f.properties.zone), supported: f.properties.zone === "ย.9" },
      })),
    } as FeatureCollection);
    setData(map, "stations", {
      type: "FeatureCollection",
      features: siteData.stations.map((s) => ({
        type: "Feature",
        properties: { name: s.name },
        geometry: { type: "Point", coordinates: s.position },
      })),
    });
  }, [ready, siteData]);

  // ── Plot-derived overlays ────────────────────────────────────────────────
  const { measurements, envelopes, evaluation } = planner;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    if (!measurements) {
      for (const id of ["edges", "exclusions", "footprint", "plot-outline"]) setData(map, id, EMPTY);
      return;
    }
    const { local, projection } = measurements;
    const toLL = projection.toLngLat;
    setData(map, "plot-outline", {
      type: "FeatureCollection",
      features: polysToFeatures([{ outer: local, holes: [] }], toLL, {}),
    });
    setData(map, "edges", {
      type: "FeatureCollection",
      features: measurements.edges.map((e, i) => ({
        type: "Feature",
        properties: { index: i, isRoad: i === roadEdgeIndex, label: `${e.lengthM.toFixed(1)} m` },
        geometry: { type: "LineString", coordinates: [toLL(local[i]), toLL(local[(i + 1) % local.length])] },
      })),
    });
    const env = envelopes[scenarioId];
    const scenario = evaluation?.scenarios.find((s) => s.id === scenarioId);
    if (!env || !scenario?.available) {
      setData(map, "exclusions", EMPTY);
      setData(map, "footprint", EMPTY);
      return;
    }
    // Draw rules from widest to narrowest so narrower bands stay visible on top.
    const ordered = [...env.byRule].sort((a, b) => b.areaM2 - a.areaM2);
    setData(map, "exclusions", {
      type: "FeatureCollection",
      features: ordered.flatMap((r) => polysToFeatures(r.polygons, toLL, { ruleId: r.ruleId })),
    });
    setData(map, "footprint", { type: "FeatureCollection", features: polysToFeatures(env.footprints, toLL, {}) });
  }, [ready, measurements, envelopes, evaluation, roadEdgeIndex, scenarioId]);

  // ── Road-overlap check on the map ─────────────────────────────────────────
  const roadAnalysis = planner.roads;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    if (!measurements || !roadAnalysis) {
      setData(map, "road-row", EMPTY);
      setData(map, "road-overlap", EMPTY);
      return;
    }
    const toLL = measurements.projection.toLngLat;
    // Right-of-way boundaries: the outline of each corridor (centreline ± half the width).
    const row = roadAnalysis.roads.flatMap(({ road, corridor }) =>
      corridor.flatMap((p) =>
        [p.outer, ...p.holes].map((r) => ({
          type: "Feature" as const,
          properties: { width: road.widthSource, label: road.label },
          geometry: { type: "LineString" as const, coordinates: [...r, r[0]].map(toLL) },
        })),
      ),
    );
    setData(map, "road-row", { type: "FeatureCollection", features: row } as unknown as FeatureCollection);
    setData(map, "road-overlap", {
      type: "FeatureCollection",
      features: roadAnalysis.overlaps.flatMap((o) => polysToFeatures(o.polygons, toLL, { kind: o.kind })),
    } as unknown as FeatureCollection);
  }, [ready, measurements, roadAnalysis]);

  // ── Collision check on the map: mapped restrictions on the plot ───────────
  const collisions = planner.collisions;
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    setData(map, "collision", {
      type: "FeatureCollection",
      features: (collisions?.items ?? []).flatMap((i) =>
        i.overlap.map((coordinates) => ({
          type: "Feature" as const,
          properties: { treatment: i.treatment, kind: i.kind, label: i.label },
          geometry: { type: "Polygon" as const, coordinates },
        })),
      ),
    } as unknown as FeatureCollection);
  }, [ready, collisions]);

  // ── Layer visibility ─────────────────────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    setVisible(map, ["zoning-fill", "zoning-line", "zoning-label"], layers.zoning);
    setVisible(map, ["edges-line", "edges-label", "road-row-line", "road-overlap-fill"], layers.roadEdge);
    setVisible(map, ["footprint-fill", "footprint-line"], layers.footprint);
    setVisible(map, ["stations-dot", "stations-label"], layers.stations);
    setVisible(map, [CONTEXT_LAYER_ID, CONTEXT_UNKNOWN_LAYER_ID, "context-onplot-line"], layers.context);
    setVisible(map, ["context-trees"], layers.trees);
    setSatellite(map, layers.satellite, basemapLayerIdsRef.current);
    setVisible(map, ["plot-outline-line"], layers.plot);
    // A rule selected in the sidebar is always shown and the others fade.
    const on = Object.entries(layers.rules).filter(([k, v]) => v || k === highlightRuleId).map(([k]) => k);
    map.setFilter("exclusions-fill", ["in", ["get", "ruleId"], ["literal", on]]);
    const hl = highlightRuleId && highlightRuleId in layers.rules ? highlightRuleId : null;
    map.setPaintProperty("exclusions-fill", "fill-opacity", hl ? ["case", ["==", ["get", "ruleId"], hl], 0.7, 0.08] : 0.35);
  }, [ready, layers, highlightRuleId]);

  // ── Proposed massing (Three.js): geometry only when the envelope changes ──
  const massing = planner.massing;
  useEffect(() => {
    const three = threeRef.current;
    const scene = massingRef.current;
    if (!ready || !three || !scene) return;
    if (!massing) {
      scene.setGeometry(null);
    } else {
      three.setOrigin(massing.origin);
      scene.setGeometry({ plot: massing.plot, model: massing.model, envelope: massing.envelope, floors: massing.floors });
    }
    three.invalidate();
  }, [ready, massing]);

  // A building option is on the map: its layer is on and the selected design has floors.
  const designShown =
    layers.design && !planner.designsPending && !!planner.designs?.designs.find((d) => d.id === designId)?.geometry.floors.length;
  const syncAutoEnvelopeOpacity = usePlannerStore((s) => s.syncAutoEnvelopeOpacity);
  useEffect(() => syncAutoEnvelopeOpacity(designShown), [designShown, syncAutoEnvelopeOpacity]);

  useEffect(() => {
    const scene = massingRef.current;
    if (!ready || !scene) return;
    scene.setStyle({
      envelope: layers.envelope,
      floors: layers.floors,
      maxHeight: layers.maxHeight,
      skyPlane: layers.skyPlane,
      opacity: envelopeOpacity,
      selectedFloor,
      highlight: highlightRuleId ? (SPATIAL_HIGHLIGHT[highlightRuleId] ?? null) : null,
      ghost: designShown,
    });
    if (containerRef.current) containerRef.current.dataset.envelopeOpacity = scene.envelopeOpacity.toFixed(2);
    threeRef.current?.invalidate();
  }, [ready, massing, layers, envelopeOpacity, selectedFloor, highlightRuleId, designShown]);

  // ── Selected building concept: rebuilt only when that design changes ────
  const design = planner.designsPending ? null : (planner.designs?.designs.find((d) => d.id === designId) ?? null);
  const designOrigin = planner.designs?.origin ?? null;
  const designPlot = planner.designs?.plot ?? null;
  useEffect(() => {
    const three = threeRef.current;
    const scene = designRef.current;
    if (!ready || !three || !scene) return;
    if (design && designOrigin && design.geometry.floors.length) {
      three.setOrigin(designOrigin);
      scene.setDesign(design.geometry, designPlot, design.id === "wide" ? "ribbon" : "curtain-wall");
    } else {
      scene.setDesign(null);
    }
    three.invalidate();
  }, [ready, design, designOrigin, designPlot]);

  useEffect(() => {
    if (!ready || !designRef.current) return;
    designRef.current.setStyle({ visible: layers.design, highlightFloors, tone: highlightTone });
    threeRef.current?.invalidate();
  }, [ready, design, layers.design, highlightFloors, highlightTone]);

  // ── 2D / 3D view ─────────────────────────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    // The plan view shows ground-level setbacks; the 3D massing would cover them.
    setVisible(map, ["massing-3d"], viewMode === "3d");
    if (viewMode === "2d") map.easeTo({ pitch: 0, bearing: 0, duration: 600 });
    else map.easeTo({ pitch: VIEW_3D.pitch, bearing: VIEW_3D.bearing, duration: 600 });
  }, [ready, viewMode]);

  // ── Commands from the sidebar ────────────────────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    const draw = drawRef.current;
    if (!ready || !map || !draw || !command) return;
    const { setPlot, setDrawing } = usePlannerStore.getState();
    switch (command.kind) {
      case "draw":
        draw.clear();
        setPlot(null);
        draw.setMode("polygon");
        setDrawing(true);
        break;
      case "clear":
        draw.clear();
        setPlot(null);
        draw.setMode("polygon");
        setDrawing(true);
        break;
      case "load-plot": {
        draw.clear();
        const id = crypto.randomUUID();
        draw.addFeatures([{ id, type: "Feature", properties: { mode: "polygon" }, geometry: { type: "Polygon", coordinates: [command.plot] } }]);
        draw.setMode("select");
        draw.selectFeature(id);
        setDrawing(false);
        setPlot(command.plot);
        map.fitBounds(plotBounds(command.plot), { padding: 160, maxZoom: 18.2, duration: 1200 });
        break;
      }
      case "fit-plot": {
        usePlannerStore.getState().setOrbiting(false);
        const plot = usePlannerStore.getState().plot;
        if (plot) map.fitBounds(plotBounds(plot), { padding: 160, maxZoom: 18.2, duration: 800 });
        break;
      }
      case "reset-camera": {
        usePlannerStore.getState().setOrbiting(false);
        const { plot, viewMode: mode } = usePlannerStore.getState();
        const cam = mode === "2d" ? { pitch: 0, bearing: 0 } : VIEW_3D;
        if (plot) map.fitBounds(plotBounds(plot), { padding: 160, maxZoom: 18.2, duration: 800, ...cam });
        else map.easeTo({ center: BANGKOK_DEFAULT_VIEW.center, zoom: BANGKOK_DEFAULT_VIEW.zoom, duration: 800, ...cam });
        break;
      }
      case "rotate":
        usePlannerStore.getState().setOrbiting(false);
      {
        // Quick repeated clicks add up from where the last turn is heading, not from a half-finished angle.
        const target = (rotateTargetRef.current ?? map.getBearing()) + command.deltaDeg;
        rotateTargetRef.current = target;
        map.easeTo({ bearing: target, duration: 500 });
        // Registered after easeTo: starting it ends the previous turn, which fires its own moveend.
        map.once("moveend", () => {
          if (rotateTargetRef.current === target) rotateTargetRef.current = null;
        });
      }
        break;
      case "reset-workspace":
        draw.clear();
        draw.setMode("select");
        map.easeTo({ center: BANGKOK_DEFAULT_VIEW.center, zoom: BANGKOK_DEFAULT_VIEW.zoom, duration: 800, ...VIEW_3D });
        break;
      case "fly-to":
        map.flyTo({ center: command.center, zoom: command.zoom ?? 17, duration: 1200 });
        break;
    }
  }, [ready, command]);

  // ── Orbit: circle the plot, 360°, until the user takes over ──────────────
  const orbiting = usePlannerStore((s) => s.orbiting);
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !orbiting) return;
    const { plot, setOrbiting, viewMode, setViewMode } = usePlannerStore.getState();
    if (viewMode === "2d") setViewMode("3d");
    let raf = 0;
    let last = 0;
    const step = (t: number) => {
      if (last) map.setBearing((map.getBearing() + (t - last) * 0.012) % 360); // 12° per second
      last = t;
      raf = requestAnimationFrame(step);
    };
    const start = () => {
      raf = requestAnimationFrame(step);
    };
    if (plot) {
      // Centre on the plot first, then turn around it.
      const lng = plot.slice(0, -1).reduce((a, p) => a + p[0], 0) / (plot.length - 1);
      const lat = plot.slice(0, -1).reduce((a, p) => a + p[1], 0) / (plot.length - 1);
      map.once("moveend", start);
      map.easeTo({ center: [lng, lat], pitch: Math.max(map.getPitch(), 50), duration: 700 });
    } else start();
    const stop = () => setOrbiting(false);
    const canvas = map.getCanvasContainer();
    canvas.addEventListener("pointerdown", stop);
    canvas.addEventListener("wheel", stop, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      map.off("moveend", start);
      canvas.removeEventListener("pointerdown", stop);
      canvas.removeEventListener("wheel", stop);
    };
  }, [ready, orbiting]);

  // ── Picking the road edge by clicking the map ────────────────────────────
  useEffect(() => {
    const map = mapRef.current;
    const draw = drawRef.current;
    if (!ready || !map || !draw || !picking || !measurements) return;
    const prevMode = draw.getMode();
    draw.setMode("static");
    map.getCanvas().style.cursor = "crosshair";
    const onClick = (e: maplibregl.MapMouseEvent) => {
      const p = measurements.projection.toLocal([e.lngLat.lng, e.lngLat.lat]);
      const { local } = measurements;
      let best = 0;
      let bestD = Infinity;
      for (let i = 0; i < local.length; i++) {
        const d = distanceToPolygon(p, [local[i], local[(i + 1) % local.length]]);
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      usePlannerStore.getState().setRoadEdgeIndex(best);
    };
    map.once("click", onClick);
    return () => {
      map.off("click", onClick);
      map.getCanvas().style.cursor = "";
      if (drawRef.current) drawRef.current.setMode(prevMode === "static" ? "select" : prevMode);
    };
  }, [ready, picking, measurements]);

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />
      {!ready && !fatal && (
        <div className="absolute inset-0 grid place-items-center bg-muted/60 text-sm text-muted-foreground">Loading map…</div>
      )}
      {fatal && (
        <div className="absolute inset-0 grid place-items-center bg-background/90 p-6 text-center text-sm">
          <div className="max-w-sm space-y-2">
            <p className="font-medium">Map unavailable</p>
            <p className="text-muted-foreground">{fatal}</p>
            <button type="button" onClick={() => window.location.reload()} className="rounded-md border px-3 py-1 text-xs hover:bg-muted">
              Retry
            </button>
          </div>
        </div>
      )}
      {picking && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 rounded-md bg-foreground px-3 py-1.5 text-xs text-background shadow">
          Click the plot edge that faces the road
        </div>
      )}
      {ready && (
        <div className="pointer-events-none absolute top-3 left-3 flex max-w-[calc(100%-4.5rem)] flex-col items-start gap-2 [&>*]:pointer-events-auto">
          <MapToolbar />
          <MetricsPanel />
        </div>
      )}
      {ready && tileError && !fatal && (
        <div role="status" className="absolute bottom-8 left-1/2 flex -translate-x-1/2 items-center gap-2 rounded-md border bg-background/95 px-3 py-1.5 text-xs shadow-sm">
          Some map tiles failed to load (network). Results are unaffected.
          <button type="button" className="underline" onClick={() => setTileError(false)}>
            Dismiss
          </button>
        </div>
      )}
      {ready && threeError && (
        <div role="alert" className="absolute right-3 bottom-16 max-w-xs rounded-md bg-rose-50 p-2 text-xs text-rose-700 shadow">{threeError} The 2D map, rules and figures still work.</div>
      )}
      {ready && <MapLegend context={contextStatus} />}
    </div>
  );
}
