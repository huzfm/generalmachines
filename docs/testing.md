# Testing

How the tool is tested, what was found, and what is still open. Every result below was produced by running the commands listed; nothing
is estimated.

## Commands

```bash
pnpm typecheck        # TypeScript, no emit
pnpm lint             # ESLint (next config)
pnpm test             # Vitest: unit and integration tests (Node)
pnpm build            # production build
pnpm test:e2e         # Playwright against `next start` on port 3100 (run `pnpm build` first)
```

The end-to-end tests use the installed Google Chrome (`channel: "chrome"`) with software WebGL (SwiftShader), so no browser download is needed.
To use Playwright's own Chromium instead, run `pnpm exec playwright install chromium` and set `E2E_CHANNEL=chromium`.

## Results (4 Dec 2026, production build)

| Suite | Result |
|---|---|
| TypeScript | 0 errors |
| ESLint | 0 problems |
| Vitest | **182 passed** in 19 files |
| Playwright | **15 passed** |
| `pnpm build` | succeeds; `/` prerendered as static |
| `pnpm audit --prod` | no known vulnerabilities |

## Test layers

### Independent reference cases (`features/reference/reference.test.ts`, 26 tests)

The expected values come from the legal text worked by hand, or from an independent library, not from this project's own engine.

| Scenario | Expected (how it was derived) | Actual |
|---|---|---|
| Example plot and a 600 m × 400 m block: area and perimeter | Turf's geodesic measure, within 0.5 % (Turf uses a sphere, which overstates area by about 0.37 % at 13.8° N) | Within 0.37 % |
| 0.001° square at 13.78° N | WGS84 metres-per-degree series: edge lengths to 0.1 m, area to 1e-4 | Pass |
| 40 × 50 m plot, 8 m road: FAR cap | 7 × 2,000 = 14,000 m²; low-rise regime < 10,000 m² | Pass |
| Same plot: ground footprint | Road ข้อ 50 (1): 6 m from centreline − 4 m = 2 m; sides 2 m. (40 − 4) × (50 − 4) = 1,656 m² | 1,656 m² |
| Same plot: sky plane at the front building line | ข้อ 49: 2 × (8 + 2) = 20 m | 20 m |
| Same plot: open space at full FAR | max(4.5 % × 14,000, 30 % × 2,000) = 630 m²; planted ≥ 315 m² | Pass |
| Same plot: high-rise | Unavailable: MR 33 ข้อ 2 needs a 10 m right-of-way | Pass |
| Compliant reference building | No failing check | Pass |
| Road setback violated (1.5 m vs 2 m) | Only the road-setback check fails | Pass |
| Boundary setback violated (2.5 m vs 3 m) | Openings check fails on storeys 3–4 only | Pass |
| ข้อ 54 by storey (2.6 m floors, 3rd storey top at 7.8 m) | Needs 3 m: fails at 2.5 m | Pass (was a bug, see below) |
| Tolerance | Exactly 3 m passes; 2.97 m fails | Pass |
| Insufficient open space (344 m² vs 600 m²) | Open-space check fails | Pass |
| Height above the 20 m sky plane (22.4 m) | Sky-plane check fails | Pass |
| FAR exceeded (15,300 m² vs 14,000 m²) | FAR check fails | Pass |
| Plate on the plot edge | Envelope containment fails | Pass |
| Generated designs with 2.6 m floors | No openings-setback failure | Pass |
| Road width 0, −5, NaN, 500 m | Rules blocked, no envelope, no designs | Pass |
| Floor height 1,000 m | Designs blocked with the allowed range | Pass |
| NaN coordinates; 400 ha outline; duplicate vertex | Rejected with one clear message each | Pass |

### Existing unit and integration tests (110 tests)

- **Regulations** (`evaluate-site.test.ts`): FAR, OSR, road-width tiers, height thresholds, conditional setbacks, classification changes, missing station distance, unsupported building types.
- **Geometry** (`setbacks`, `compute-envelope`, `massing`, `extrude`, `alignment`, `local-projection`, `validate`): rectangular, triangular, L-shaped, concave, narrow, U-shaped (disconnected regions), tiny plots where setbacks remove everything, self-intersecting outlines, 3D alignment with MapLibre.
- **Compliance** (`check-design.test.ts`): whole-plot coverage, FAR, sky plane, high-rise access, falsified floor area, self-intersecting plate, floor outside the plot, ข้อ 55 at 15 m, plot outside ย.9.
- **Designs** (`generate.test.ts`): six plot shapes × three road widths, determinism, floor-height regeneration, split envelope, tiny plot, narrow road, outside zone, hotel. Every design is checked for floor areas summing to GFA, floors inside the envelope, metrics matching geometry and bounded adjustment.
- **Pipeline** (`pipeline.test.ts`, `derive.test.ts`): the shipped zoning and station data place both plots in ย.9. The example (Ekkamai, 4,504 m², 20 m road) allows a high-rise; its compact concept is over 80 m and its wide concept under 23 m, with no failing check. The small Soi Ari plot (8 m soi) is kept as a fixture for the low-rise case.

### End-to-end (`e2e/workflow.spec.ts`, 16 tests, production build)

| Test | What it does | Result |
|---|---|---|
| Complete workflow | Open; load the example (ย.9, both concepts, checklist); draw an irregular 5-corner plot on the map; pick the road edge; change the road width twice (results change); change the building type; open a rule and see its Thai source; open the envelope tab in 3D; switch concepts from the map toolbar; expand a compliance row; reset. Asserts no page reload, no console errors, no failed same-origin requests. | Pass |
| Invalid inputs | Road width 0, −5, 1,000,000, empty; floor height 50 m. Each shows an explanation and hides the concepts (no stale results). | Pass |
| Rapid switching | 15 rapid 2D/3D and concept toggles, six rapid road-width edits (final value wins), four clear/load cycles. No errors. | Pass |
| Layout 1280×720, 1366×768, 1440×900, 1920×1080 | Columns do not overlap; the map is at least 40 % of the width; the page does not scroll (each column scrolls); the toolbar stays inside the map. | Pass (4) |
| Collapsible panels | Hide both side panels: they shrink to rails, and the map and its canvas widen by more than 500 px. Reopen both: the inputs and results come back. | Pass |
| 360° view | Eight 45° turns return to the starting bearing (read from the compass); Orbit turns the view; clicking the map stops it. | Pass |
| Envelope opacity | With a building option shown, the envelope starts at 0.06; slider values 0.6, 0.3, 1 and 0.2 are each read back from the 3D material, and the choice survives switching concepts. | Pass |
| Overpass outage | Every Overpass request is answered 502. Load the example: the legend shows "OSM snapshot stored with the app" with more than 100 buildings counted by height source, no "unavailable" message, no Overpass request at all, and no errors. | Pass |
| Satellite imagery | 3D opens on Esri imagery (tiles requested, "Esri" in the attribution); 2D falls back to the drawn map; once the user picks Map or Satellite in the toolbar the choice holds across view changes and matches the Map layers switch; no errors. | Pass |
| Collisions | The example loads with its 6 OSM buildings marked for redevelopment. Unmarking them shows the area removed and the "not legally verified" note, the concepts regenerate, and the checklist has the collision check. Marking them again restores the original concept. | Pass |
| Road overlap | The example: the road check reports the mapped soi through the plot, its estimated width and the area removed; both concepts carry the "No floor on a mapped public road" check; no errors. | Pass |
| Narrow screen (820 px) | The map stacks above the panels. | Pass |
| Keyboard | The help dialog opens with Enter and closes with Escape. | Pass |

Third-party services (OpenFreeMap tiles, Overpass, Nominatim) are reported but do not fail the run, because their availability is outside
this app. The app handles their failure: fallback buildings with a label, a tile-error notice, a search message.

## Issues found in this phase

| # | Issue | Severity | Status |
|---|---|---|---|
| 1 | **ข้อ 54 applied by height only.** The text says 3 m for "ชั้น 3 ขึ้นไปหรือสูงเกิน 9 เมตร" (the 3rd storey and above, or above 9 m). With floor heights of 3.0 m or less, the 3rd storey was allowed at 2 m. | Critical (wrong pass) | Fixed in the rule data, checker and generator (A-17). Reference test added. |
| 2 | Road width 0 or negative still produced designs and an envelope, computed for a road that does not exist. A width of 1,000,000 m gave a 300 m tower. | Critical (results shown as valid) | Fixed: widths outside 1–120 m block the rules with a message. |
| 3 | A NaN road width reaching the generator threw inside Clipper. | High (crash) | Fixed by the width check, and all derivations now run inside a guard that hides results and shows the error instead of crashing. |
| 4 | Out-of-range floor heights (e.g. 0.01 m while typing) could slice tens of thousands of floors. | High (freeze) | Fixed: floor heights outside 2.6–6 m slice nothing and block the designs. |
| 5 | WebGL unavailable: the MapLibre constructor threw and took the page down. | High | Fixed: the map shows a message; the panels keep working. Error boundaries now wrap the map and each results tab. |
| 6 | Invalid coordinates (NaN, outside ±90/±180) were reported as "not closed"; an outline across the antimeridian measured 221 km². | Medium | Fixed: "invalid coordinates" error; outlines over 100 ha are rejected. |
| 7 | A duplicate vertex was also reported as self-intersecting. | Low | Fixed. |
| 8 | Checklist rows stayed open, and floor highlights pointed at old floor numbers, after the designs regenerated. | Medium (stale state) | Fixed: per-design state resets on regeneration. |
| 9 | Example detection used array identity, which the map replaces, so the "assumed 8 m road" note disappeared after loading the example. | Medium (missing disclosure) | Fixed: compared by coordinates. |
| 10 | Screen-reader-only labels escaped the scroll container and made the page scroll. Found by the layout test. | Low | Fixed. |
| 11 | The metrics panel showed the previous envelope's height for about 120 ms after a change. | Low | Fixed: figures blank while the massing recalculates. |
| 12 | The checklist relied on colour plus icon only. | Low (accessibility) | Text status (Pass / Fail / Unknown / N/A) added. |
| 13 | `@turf/turf` was a production dependency but unused by the app. | Low | Moved to devDependencies (used only by a reference test). |
| 17 | The envelope opacity slider did nothing while a building option was shown: the faint mode capped opacity at 0.05 (the slider's minimum), and it was on whenever designs existed because it tested a design id that is never empty. | Medium (control without effect) | Fixed: the slider always sets the drawn opacity; the faint mode only sets a low starting value and a paler colour; "shown" now means the selected design has floors and its layer is on. E2E reads the material's opacity. |
| 16 | When Overpass accepted the request but never answered, the legend stayed at "Loading…" and no surrounding buildings were drawn at all. An empty Overpass result also hid the fallback buildings. | Medium (missing context) | Fixed: basemap buildings show until OSM buildings arrive; each Overpass server gets 12 s; an empty result counts as a failure and the next server is tried. Unit tests with a mocked `fetch`. |
| 15 | Even without the stacked caps, a solid indigo envelope around a tall concept hid the building. | Medium (visual) | Fixed: while a concept is shown, the envelope is drawn as a faint outline (faces at 5 % opacity, pale colour); the opacity slider applies in full when the concept layer is off. |
| 18 | overpass-api.de answered 502 and overpass.kumi.systems answered 200 with an HTML database error, so the 3D surroundings never loaded and the legend said "unavailable (… responded 200)". | High (real site missing) | Fixed: a stored OSM snapshot serves every view in and around ย.9 with no Overpass request; live Overpass (three instances, adaptive order, 12 s each) only outside it; the error text names an error page as such. Unit tests for decoding, tile selection, fallbacks and endpoint order; an E2E test with every Overpass request answered 502. |
| 19 | Headless Chrome on the test machine stalled on HTTP/2 tile requests to tiles.openfreemap.org (requests started, never finished; "base map is taking too long"), while curl over HTTP/2 and Chrome over HTTP/1.1 loaded the same tiles in seconds. | High for the test runs (6 tests timed out) | Tests run Chrome with HTTP/2 and QUIC off (`playwright.config.ts`). Not reproduced in a normal browser. |
| 20 | The example plot, drawn by hand, straddles a mapped public soi (Soi Ekkamai 17). | Medium (accuracy) | Found by the new road-overlap check; the soi and its setback are now kept clear. |
| 21 | E2E runs timed out waiting for the map: Playwright reused (`reuseExistingServer`) a `next start` on port 3100 started before a rebuild, whose pages asked for chunks that no longer existed. | High for the test runs | Restart the test server after each build. |
| 22 | "The view turns through 360°" is still intermittent (about 1 run in 4 ends a few degrees short). | Low (test only) | Open. |
| 14 | The 3D allowed space drew a translucent cap on each of its ~100 one-metre sky-plane slices; on a tall envelope they stacked into an opaque haze that hid the building. | Medium (visual) | Fixed: only the walls and the top cap are drawn. |

## Performance (measured)

Production build, headless Chrome with **software** WebGL (SwiftShader), 1440 × 900, Apple Silicon laptop. A real GPU renders faster; the
JavaScript figures are representative.

| Measure | Result |
|---|---|
| HTML: time to first byte / DOMContentLoaded / load | 33 / 59 / 145 ms |
| Shell visible | 213 ms |
| Map ready (style and first tiles from the network) | 4.8 s |
| JavaScript transferred (all chunks, incl. map, Three.js) | 2.06 MB; the map chunk (1.8 MB raw, 476 kB gzipped) loads lazily after the shell |
| Load example → both concepts shown | 1.3 s (includes the camera flight) |
| Rule evaluation (`planner:Rule evaluation`, 25 runs) | median 1.0 ms, max 6.8 ms |
| 3D envelope (53 runs) | median 0.6 ms, max 2.9 ms |
| Both designs with checks (23 runs) | median 18 ms, p95 26 ms, max 31 ms |
| Rebuilding the selected design's 3D geometry | 2–10 ms per switch |
| Long tasks (> 50 ms) during 10 concept switches | none |
| Idle frame interval | 17 ms (60 fps) |
| JS heap after GC: blank / example loaded / after 20 edits, 30 switches, 10 view toggles | 24.8 / 40.9 / 47.1 MB |

The numbers did not justify a web worker or caching per-design geometry.

## Remaining known problems

- Map readiness depends on the public tile service; on a slow network the map takes several seconds, while the panels are usable at once.
- Outside the ย.9 snapshot, surrounding buildings depend on the public Overpass servers, which are often unreachable; the fallback basemap buildings have no recorded height source.
- Most buildings in OSM around the example have no height or levels tag, so they are drawn at the nominal 6 m (labelled in the legend).
- The displayed envelope steps at 9 m only; the ข้อ 54 storey rule is applied by the generator and the checker (A-17).
- Mobile phones get a stacked layout but are not a target.
- Drawing a plot uses the map; there is no keyboard-only way to draw (coordinates can be searched, and the example loads by keyboard).
