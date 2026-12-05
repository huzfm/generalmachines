# Assignment checklist

Each requirement of the assignment (a browser tool for Bangkok zone ย.9), where it is implemented, and how it was verified.
"E2E" means `e2e/workflow.spec.ts` on the production build; test results are in [testing.md](./testing.md).

**Status key:**
- **Done:** implemented and verified by a test or a browser run.
- **Partial:** works, with a stated limit.

## Inputs

| Requirement | Implementation | Verification | Status |
|---|---|---|---|
| Draw an irregular plot on a real map | MapLibre + Terra Draw: draw, drag corners, add or delete corners, move the plot (`features/map/components/site-map.tsx`). Validation rejects self-crossing, zero-area, duplicate-corner, invalid-coordinate and over-100 ha outlines (`features/plot/lib/validate.ts`). | E2E draws a 5-corner plot. Validation unit tests and reference tests. | Done |
| Zone | The plot is matched against the 2013 plan's zoning map (498 areas); only a plot wholly inside ย.9 is evaluated. Crossing or outside plots are blocked with the zone shares shown. | `pipeline.test.ts` (example in ย.9), `evaluate-site.test.ts` (mixed, outside, unmapped). | Done |
| Road edge and road width | Edge chosen from a list or by clicking it on the map; right-of-way entered in metres (1–120 m, otherwise blocked with a message). | E2E selects an edge and enters widths, including invalid ones. | Done |
| Building type | Condominium (full), office and hotel (partial, disclosed), townhouse (not supported, explained). | `evaluate-site.test.ts`; E2E changes the type. | Done |

## Outputs

| Requirement | Implementation | Verification | Status |
|---|---|---|---|
| Rules that apply, with sources | Rule cards with value, result, verification status (verified / assumed / not modelled / unresolved), Thai source text, English translation, clause, page and links (`components/planner/regulation-list.tsx`, `data/regulations/`). | Values re-checked against the Thai texts in this phase ([regulations.md](./regulations.md#audit-december-2026)). E2E opens a rule and sees ข้อ 16. | Done |
| Allowed building space | 2D setback exclusions per rule, and a stepped 3D envelope cut by the 2 : 1 sky plane and the regime height cap (`features/envelope/`). | Envelope unit tests; a hand-computed 1,656 m² footprint and 20 m sky plane in reference tests. | Done |
| Individual rules visibly change the space | Each setback rule is a separately coloured, toggleable layer; selecting a rule highlights its zone or the sky plane. | Browser runs (phases 3–5). | Done |
| At least two meaningfully different concepts | A compact tower and a low-rise wide building (`features/designs/lib/generate.ts`). On narrow plots both can be the same building, and the comparison says so. | `generate.test.ts`. Example (Ekkamai, 4,504 m², 20 m road; a mapped soi crosses it and is kept clear, see Road overlap): A 45 storeys / 144 m / 31,325 m², B 5 storeys / 16 m / 9,958 m² on the two pieces either side of the soi. On an uncut large plate B is a courtyard block (rounded corners, courtyard over the podium, set-back top storey; `form.test.ts`). | Done |
| Independent pass/fail checklist per concept | `features/compliance/check-design.ts` re-classifies the building from its own height and GFA and checks every floor against geometry it rebuilds; statuses are pass / fail / unknown / not applicable, with required, actual, method and source. | Check-design and reference tests (intentionally invalid buildings for each violation). E2E expands a checklist row. | Done |
| Individual floor areas add up | GFA is the sum of the floor polygons' areas; the checker fails a design whose stated total differs by more than 0.01 m². | `check-design.test.ts` (falsified area), `generate.test.ts` (every generated design). | Done |
| 3D among real surrounding buildings | Three.js custom layer sharing MapLibre's depth buffer; buildings drawn with slab edges, mullioned glazing, a darker lobby, roof and parapet line, and the open ground in green; the view turns through 360° (drag, ↺/↻ 45° buttons, Orbit); surroundings restyled to read as a city: buildings in solid plaster-to-glass tones by height (still distinguishing recorded, estimated and unknown heights), roads drawn to scale as asphalt with kerbs, green parks, blue water, directional sunlight and a hazy sky at the horizon; the allowed space fades to an outline while a concept is shown; OSM buildings with labelled height sources, from a snapshot stored with the app for everything in and around ย.9 (live Overpass only outside it), including building parts, multipolygon buildings and mapped trees; buildings with no height in OSM drawn see-through; optional Esri satellite imagery under the map; basemap buildings as a labelled last fallback. | `alignment.test.ts`, `building-snapshot.test.ts`; E2E with every Overpass request answered 502; screenshots in browser runs. | Done. Most OSM buildings near the example carry no height tag and are drawn at a labelled 6 m. |
| Road overlap | Mapped public roads (OSM centrelines from the basemap tiles) are checked against the plot (`features/roads/`). A road running through the plot is verified: it and its ข้อ 50 road setback are removed from the buildable space, the envelope, the massing and the designs, and the checker has an independent "No floor on a mapped public road" check. A road whose estimated right-of-way only reaches into the plot is warned about and drawn dashed, not removed. Widths: the entered right-of-way for the road faced, otherwise estimated from road class (A-19). | `roads.test.ts` (10 tests); E2E on the example, which a mapped soi crosses. | Done |
| Collision detection | Turf.js checks the plot against mapped existing buildings, water, railways and restricted land (`features/collisions/`). Overlaps are drawn red, warned about in step 1, removed from the buildable space, and checked independently in the compliance checklist; a fully covered plot blocks generation. Existing buildings on the plot are allowed only when marked for demolition / redevelopment (per building or all). Labelled as mapped, not legally verified (A-20). | `collisions.test.ts` (14 tests); E2E on the example (6 OSM buildings; unmarking them regenerates the concepts around them). | Done |
| Live updates without reload | One derivation pipeline from raw inputs; debounced 120–150 ms during edits; stale designs are hidden while recalculating. | `derive.test.ts`; E2E asserts no page reload across the whole workflow. | Done |
| Client-ready finish | Header with project, help and reset; map-first three-column layout with collapsible side panels; plain-language summary ("What the rules allow on this plot"); concepts described in sentences; checklist grouped into "breaks the rule / to confirm elsewhere / meets the rule / does not apply"; empty states; glossary tooltips; legend; disclaimers. | Layout and collapse E2E at 1280×720 to 1920×1080. | Done |

## Phase 5 audit items

| Item | Status |
|---|---|
| Real Bangkok regulations applied | Done. FAR 7, OSR 4.5 %, permeable 50 %, ข้อ 49/50/54/55, MR 33 ข้อ 1/2/4/5 re-checked against the texts. One fix: the ข้อ 54 storey condition. |
| No mock regulation values in production | Done. All values come from `data/regulations` with citations; unknowns are labelled, never filled in. |
| Building envelope follows the actual plot geometry | Done. Per-edge offsets of the real polygon, with no bounding boxes (L-shaped, U-shaped and concave tests). |
| No floor outside its envelope | Done. Checked per floor by the checker and in `generate.test.ts`. |
| Runs smoothly on a normal laptop | Done. Designs take 18 ms (median), no long tasks while switching, and the heap is stable at about 41–47 MB. |
| Clear disclosure of unsupported rules | Done. Banner on the rules tab, "cannot confirm" overall status, and "Not modelled" badges. |
| No authentication; no private credentials | Done. Public OpenStreetMap services only; no environment variables or API keys. |
| Testing: Vitest + Playwright | Done. 182 + 16 tests. |
| Documentation | Done: [testing.md](./testing.md), [regulations.md](./regulations.md), [assumptions.md](./assumptions.md), [designs.md](./designs.md), [architecture.md](./architecture.md). |

## Known gaps

- One building per plot; podium-and-tower forms beyond the stepped envelope are not generated.
- Parking, EIA, FAR bonuses, GFA exclusions, landscaping layouts, room counts, area-specific height ordinances and aviation limits are not modelled. Concepts therefore end at "cannot confirm", never at an unconditional pass.
- A second road frontage (corner plot) cannot be entered.
- Plot outlines are drawn by the user; title-deed parcels are not available.
