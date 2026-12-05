# Architecture

How a plot drawn on the map becomes rules, a legal 3D envelope and floor figures. Regulation sources are in
[regulations.md](./regulations.md), and the assumptions behind the geometry are in [assumptions.md](./assumptions.md).

## Data flow

```
Zustand store (raw inputs only)
  plot · road edge · road width · building type · regime · floor height · view state
        │
        ▼  features/planner/derive.ts — pure functions, no React
measure → validate → zone match (debounced 150 ms) → evaluateSite (rules)
        → computeEnvelope (2D, per regime) → MassingModel.envelope (3D) → sliceFloors
        │
        ▼  features/planner/planner-context.tsx — runs the pipeline once and shares it
Sidebar panels · metrics panel · map overlays (MapLibre) · massing (Three.js)
```

- The store keeps only what the user chose. Everything else is derived, so any input change updates every output, and
  this is covered by tests (`features/planner/derive.test.ts`).
- Measurements, rule cards and the 2D footprint update on every edit, at most once per animation frame while dragging.
  The 3D envelope and the floors are debounced (120 ms), and the metrics panel shows a spinner while they catch up.
- Nothing in the pipeline moves the camera. Only explicit actions do: Example, Fit plot, Reset, 2D/3D.
- The map is created once. Data changes go through `setData`, `setFilter`, `setPaintProperty` and Three.js scene updates.

## Coordinates

- **Local frame.** Each plot gets a tangent-plane frame centred on the mean of its vertices, in **true ground metres**: x = east,
  y = north. Degrees are converted with the WGS84 radii of curvature at the plot's latitude (`metresPerDegree`). A sphere
  would overstate north–south distances by about 0.6% at Bangkok's latitude. All rule geometry (setbacks, areas, floor
  areas) is computed in this frame.
- **Into the map.** `localToMercatorMatrix` maps the frame linearly onto MapLibre's Mercator space, metres → degrees →
  Mercator at the origin. Heights use MapLibre's own altitude scale, the same one its extruded buildings use, so proposed
  and existing heights compare 1 : 1. A test checks that every vertex of the example plot lands within 1 mm of its
  geographic position, that east and north keep their directions, and that 23 m of height is 23 m of map altitude
  (`features/viewer/lib/alignment.test.ts`).

## 3D rendering

- **One WebGL context.** Three.js runs inside a MapLibre custom layer (`ThreeLayer`), not a separate scene. Each frame
  it uses MapLibre's projection matrix (`defaultProjectionData.mainMatrix`). Zoom, pan, rotation and pitch therefore stay
  in sync, and proposed geometry shares the depth buffer with the extruded neighbours.
- **No render loop of its own.** The layer draws only when MapLibre repaints, and scene changes call `triggerRepaint`.
- **Geometry management.** `MassingScene` builds meshes only when the envelope changes. Opacity, visibility, the
  selected floor and rule highlights change materials only. Materials are created once, and replaced geometries are
  disposed.
- **Failure handling.** A failure to create the WebGL renderer shows a message over the map, and the 2D tool keeps
  working. A lost WebGL context shows a reload prompt.
- **2D view.** Pitch and bearing go to 0, and the 3D massing is hidden so the ground-level setback plan is readable.

## Surrounding buildings and roads

- **Footprints.** OpenStreetMap buildings within 350 m of the view centre. They are reloaded only after the view moves
  150 m, never on a plot edit. Footprints are drawn as mapped (vertices to 1e-6°, about 0.1 m), and nothing is invented.
- **Where they come from.** The public Overpass servers are often down (502 from overpass-api.de; 200 with an HTML
  database error from some workers behind overpass.kumi.systems and overpass.private.coffee), so the app does not
  depend on them in the supported zone:
  1. **Stored snapshot** (`public/data/osm-buildings/`, built by `scripts/data/fetch-context-buildings.mjs`): every OSM
     building in 0.01° tiles within ~550 m of any ย.9 area, with the raw `height`, `building:levels`, `min_height` and
     `name` tags. The app loads only the 1–4 tiles a 350 m circle touches (gzipped, tens of kB each), removes
     duplicates across tile edges, and parses them with the same code as a live answer. The legend says "OSM snapshot
     stored with the app" and its OSM date.
  2. **Live Overpass**, only where the snapshot does not reach (a view outside ย.9): three instances with 12 s each;
     the last one that worked is tried first and one that failed goes last; an HTML error page, an empty result or a
     remark counts as a failure. The legend names the instance that answered.
  3. **Basemap buildings** (below) if both fail.
- **Heights,** in order of preference, each shown in its own neutral grey with counts in the legend:
  1. a recorded `height` tag;
  2. `building:levels` × 3 m (estimated);
  3. 6 m when nothing is recorded, so the footprint stays visible.
- **Buildings on the plot.** Existing buildings whose centre lies inside the plot are drawn as dashed outlines, not
  volumes, so the proposal reads clearly. They are not removed from the data.
- **Fallback.** If neither the snapshot nor Overpass can serve the view, the basemap's own building extrusions are shown. Their heights mix recorded and
  estimated values, and the legend says so.
- **Roads** come from the basemap (OpenFreeMap / OpenMapTiles). Attribution: OpenFreeMap, OpenMapTiles and OpenStreetMap
  (from the basemap), plus the zoning plan and OSM (ours).

## Envelope algorithm (`features/envelope/lib/massing.ts`)

1. **Height bands from the engine.** Every regime lists its per-edge setbacks by height. For example, ordinance ข้อ 54
   gives windows 2 m up to 9 m and 3 m above, so the low-rise envelope steps in at 9 m. Setbacks never shrink with
   height, so higher footprints nest inside lower ones.
2. **Band footprint.** Plot minus a round-capped buffer of each edge, at that edge's distance (Clipper2, mm precision).
   This is exact for "every point at least d_i from edge i" on any simple polygon, convex or concave. The result may be
   several pieces, contain holes, or be empty.
3. **Sky plane** (ordinance ข้อ 49): height at a point ≤ 2 × its distance to the far side of the road. Each footprint is
   clipped by the half-plane d ≥ z / 2 − W, measured from the road edge's line. The slope is approximated by 1 m steps,
   each using the plane's height at the top of the step, so the stepped solid always lies inside the legal one.
4. **Stack and merge.** Sections are cut at the band boundaries and the sky-plane steps. Consecutive sections with
   identical footprints are merged.
5. **Stop.** Construction stops at one of:
   - the regime's cap (under 23 m for the low-rise regime);
   - the height where the footprint vanishes under the sky plane;
   - a 400 m computation stop, which is not a legal value.

   If there is no space at ground level, no geometry is produced and the UI explains why.

FAR and open space are **not** shapes. They are reported as budgets: maximum floor area, required open space and
allowed ground coverage at full floor area. Nothing is cut out of the envelope to represent them.

## Floors (`sliceFloors`)

- The envelope is cut at a configurable floor-to-floor height (default 3.2 m, range 2.6–6 m).
- Each floor takes the footprint of the envelope section containing its top. Because footprints nest, that is the
  smallest footprint over the floor's height, so no floor leaves the envelope.
- A floor whose top would reach an exclusive cap is excluded: under 23 m, 7 × 3.2 m = 22.4 m fits and 25.6 m does not.
- Floor areas are computed from the real polygons, including holes and multiple pieces, never from bounding boxes.
- **Theoretical floor capacity** (the sum of floor areas) is always shown next to the **permitted floor area**. When
  capacity exceeds the permitted area, the UI says a design can use only part of the envelope. No floor configuration is
  called compliant.

## Rule highlighting

Selecting a rule card in the sidebar highlights its effect:
- **Setback rules:** their exclusion zone is emphasised and the others fade.
- **Sky plane, height classes:** shown in 3D.
- **FAR, OSR, open space:** the matching budget row in the metrics panel is emphasised.

## Performance

Measured in Node on the example plot:
- rules and 2D envelopes: 2–25 ms;
- 3D massing: 1–3 ms;
- Three.js geometry for an 80-step, 114 m envelope: about 5 ms.

So no Web Worker is used. Other measures:
- zone lookup and massing are debounced;
- the store is updated at most once per frame while dragging;
- surrounding buildings are fetched by view and split from the plot with a 250 ms debounce;
- sky-plane steps get no edge outlines.

## Known limitations

- The sky plane is approximated by 1 m steps (conservative). The exact plane can be shown as a translucent surface.
- One road edge per plot. Corner plots and plots on two roads are not modelled (A-04).
- Building heights for most neighbours around Ari are estimated or unknown in OSM.
- The 3D envelope covers the selected regime only. Switching regime recomputes it.
- Area-specific ordinances, aviation height limits, parking and EIA are not modelled. FAR bonuses are not applied.
  Results are feasibility estimates, not a compliance determination.
- The snapshot is as current as its OSM date; re-run the script to refresh it. Live Overpass is checked by unit tests
  with a mocked `fetch`; an E2E test answers every Overpass request with 502 and checks the snapshot buildings load.

## Building concepts

Generation, compliance checking, adjustment and the checklist are documented in [designs.md](./designs.md).
