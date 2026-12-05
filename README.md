# Bangkok Plot Feasibility

A browser tool for Bangkok zone **ย.9** (high-density residential). You draw a plot of any shape on a real map, pick the edge that faces the road,
enter the road's right-of-way and choose a building type. The tool then shows:
- the rules that apply, with legal sources;
- the building space they allow;
- two generated building concepts in 3D among the real surrounding buildings, each with an independent pass/fail checklist.

Everything updates as you edit. Press **Load example site** for a large plot on Ekkamai Road in ย.9, where a high-rise is
allowed. Right-drag (or Ctrl + drag) turns the 3D view through 360°; the ↺ / ↻ buttons turn it 45° and **Orbit** circles the plot.

**Supported:**
- any simple plot outline in ย.9;
- condominiums (offices and hotels in part);
- FAR, OSR, permeable area, road and boundary setbacks, the sky plane, building classes and high-rise access.

**Not supported** (listed in the app as "not modelled"):
- parking and EIA;
- FAR bonuses;
- area-specific height ordinances and aviation limits;
- corner plots with two road frontages;
- more than one building per plot.

- **Research and sources:** [docs/regulations.md](docs/regulations.md)
- **Assumptions, conflicts and open questions:** [docs/assumptions.md](docs/assumptions.md)
- **Architecture (3D, coordinates, envelope, floors):** [docs/architecture.md](docs/architecture.md)
- **Building concepts and compliance (generation, checks, adjustment):** [docs/designs.md](docs/designs.md)
- **Testing, issues found and performance measurements:** [docs/testing.md](docs/testing.md)
- **Assignment requirements and their status:** [docs/assignment-checklist.md](docs/assignment-checklist.md)

## Run

```bash
pnpm install
pnpm dev          # http://localhost:3000
pnpm test         # unit, integration and reference tests (Vitest)
pnpm typecheck && pnpm lint && pnpm build
pnpm test:e2e     # Playwright on the production build (after `pnpm build`; uses installed Chrome)
pnpm start        # serve the production build
```

Requires Node 20+ and pnpm. No accounts, API keys or environment variables are needed.

**External services** (all public and free, called from the browser):
- OpenFreeMap: basemap tiles.
- Esri World Imagery: aerial photos, only when **Satellite imagery** is switched on under Map layers.
- Overpass: surrounding buildings, only for views outside ย.9. Inside it they come from an OSM snapshot stored with the app
  (`public/data/osm-buildings/`), because the public Overpass servers are often down.
- Nominatim: search, only when the user submits a search.

If one of them fails, the app says so and carries on. It never substitutes invented data.

## Structure

```
app/                         Next.js app router entry
components/layout/           Header, three-column shell, help dialog, error boundary
components/planner/          Input, rule, concept and envelope panels; glossary tooltips
components/ui/               shadcn/ui primitives
data/regulations/            Zod schema and typed Bangkok rules (sources, building control, zones/y9)
features/regulations/engine/ Deterministic rule engine (no React): evaluateSite
features/envelope/           Per-edge setbacks, stepped 3D envelope, floor slicing (Clipper2, local metres)
features/designs/            Procedural building concepts (compact tower, low-rise wide) and the adjuster
features/compliance/         Independent compliance checker for a finished building
features/viewer/             Three.js custom layer, envelope and design scenes
features/plot/               Measurements, validation, example site
features/zoning/             Zone index and plot-to-zone matching
features/site-context/       Stations, OSM context buildings, geocoding
features/map/                MapLibre + Terra Draw map
features/planner/            Derivation pipeline shared through React context; input limits
features/reference/          Hand-computed and independently referenced test cases
e2e/                         Playwright end-to-end tests
store/                       Zustand store (raw inputs only)
scripts/data/                Reproducible fetchers for the zoning and station snapshots
public/data/                 Zoning (2013 plan) and station snapshots
```

## Data refresh

```bash
node scripts/data/fetch-zoning.mjs     # official BMA service, else the pinned extraction
node scripts/data/fetch-stations.mjs   # OSM rail stations via Overpass
node scripts/data/fetch-context-buildings.mjs   # OSM buildings around ย.9 (resumable; tiles of 0.01°)
```

## Limits

This is a feasibility aid, not legal advice or a permit. Only ย.9 is evaluated. FAR bonuses, parking, EIA, area-specific ordinances and
aviation zones are listed but not computed, so a concept can at best reach "no failures, but cannot confirm". See the docs above.
