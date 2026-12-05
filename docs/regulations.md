# Regulation research: Bangkok zone ย.9

This document records what the tool implements and where each value comes from. The typed data that the app uses
is in `data/regulations/bangkok/`. Each rule there has the same clause, page, Thai excerpt and translation
shown below. Assumptions and conflicts are in [assumptions.md](./assumptions.md).

**Status key** (shown on every card in the app):
- **Verified**: read in the full legal text, with the clause and page recorded.
- **Assumed**: our interpretation.
- **Not modelled**: known to apply but out of scope.
- **Unresolved**: may apply; not established.

## 1. Zone choice

**ย.9: high-density residential (ที่ดินประเภทที่อยู่อาศัยหนาแน่นมาก), brown on the plan.**

- It is the densest residential zone. Condominiums are not prohibited, unlike ย.5, which restricts condos over
  10,000 m² (clause 12 (11)).
- FAR 7 : 1 and OSR 4.5% make high-rise condos worth studying. They are also the typical product around Ari, Sanam Pao and
  Ratchathewi, where most of the 30 ย.9 areas lie along the inner-city mass-transit lines.
- The plan text and a boundary dataset are both available, and the dataset's zone counts match the gazette exactly.

Example site: an illustrative 4,504 m² plot on Soi Sukhumvit 63 (Ekkamai, Watthana), which lies wholly inside ย.9 among
tall residential buildings. With an assumed 20 m right-of-way it allows a high-rise, so the two concepts differ in kind
(a 45-storey tower and a 5-storey block). OSM maps a public soi (Soi Ekkamai 17) through this illustrative outline: the app flags it and keeps
the soi and its road setback clear, which is why the concepts sit on the two pieces either side of it. A smaller plot on Soi Ari 4 (Phaya Thai, 8 m soi) is kept as a test
fixture for the low-rise-only case.

## 2. Sources

| ID | Document | Layer | Copy inspected | Status |
|----|----------|-------|----------------|--------|
| `bkk-cp-2556` | กฎกระทรวงให้ใช้บังคับผังเมืองรวมกรุงเทพมหานคร พ.ศ. 2556 (Bangkok Comprehensive Plan 2013). Royal Gazette vol. 130, part 41 Kor, 16 May 2013. | Zoning | BMA City Planning Dept facsimile of the gazette, hosted by the ASA. The official gazette URL (ratchakitcha.soc.go.th) is linked, but it blocks automated access. | In force, pending replacement (A-01) |
| `bma-bc-2544` | ข้อบัญญัติกรุงเทพมหานคร เรื่อง ควบคุมอาคาร พ.ศ. 2544 (BMA Building Control Ordinance 2001) | Building control | ASA consolidated text, PDF dated 8 Jan 2024 | In force (A-02) |
| `mr-33-2535` | กฎกระทรวง ฉบับที่ 33 (พ.ศ. 2535), as amended by MR 50 (2540) and MR 69 (2564): high-rise and extra-large buildings | Building control | ASA consolidated text | In force |
| `bkk-zoning-map-2556` | Zone boundaries annexed to the 2013 plan (BMA ArcGIS service `LupDolWms/MapServer/1`) | Zoning | Third-party extraction of the official service, pinned to a commit; 498 areas | See assumptions: conflicts |
| `lorenz-nl221` | Lorenz & Partners NL221, *Basic Conditions for Building Construction in Thailand* (2019) | Secondary | Publisher's PDF | Used only to cross-check translations, never as the source of a value |

Zoning (what may be built, and how much) and building control (where on the plot, and how high) are separate laws.
They are kept separate in the data (`layer`) and in the app.

## 3. Rules implemented

### Zoning: plan clause 16 (ย.9), pages 33–35

| Rule | Value | Conditions | Clause / page | Status |
|------|-------|------------|---------------|--------|
| FAR | ≤ 7 : 1 | Floor area ÷ plot area (definition in clause 4, p. 2) | ข้อ 16 วรรคท้าย (1), p. 35 | Verified |
| OSR | ≥ 4.5% of **total floor area** | But never below the building-control minimum (ordinance ข้อ 52). The larger of the two governs. | ข้อ 16 วรรคท้าย (2), p. 35; definition ข้อ 4, p. 2 | Verified |
| Permeable planting | ≥ 50% of the required open space | — | ข้อ 16 วรรคท้าย (2), p. 35 | Verified |
| Condominium | Permitted | Not in the clause 16 prohibited list | ข้อ 16 (1)–(29), pp. 33–35 | Verified |
| Hotel | Prohibited if > 80 rooms | Unless the road right-of-way is ≥ 12 m, or the plot is within 500 m of a mass-transit station | ข้อ 16 (8), p. 33 | Verified (distance method: A-07) |
| Office | Prohibited if > 10,000 m² | Unless the right-of-way is ≥ 16 m, or the plot is within 500 m of a station | ข้อ 16 (10), p. 33 | Verified (area basis: A-06) |
| FAR bonuses | Up to +20% in total | Each bonus has its own conditions | ข้อ 51–57, pp. 77–79 | Not modelled |
| Townhouse | — | — | — | Not modelled |

OSR is a share of floor area, not of plot area. The open space it requires therefore grows with the GFA built, and the app
works it out at full FAR.

### Building control

| Rule | Value | Conditions | Clause / page | Status |
|------|-------|------------|---------------|--------|
| Classification | High-rise: ≥ 23 m. Extra-large: ≥ 10,000 m² in total or on any single floor. Large: > 2,000 m², or ≥ 15 m and > 1,000 m². | Inclusive thresholds (ตั้งแต่) | MR 33 ข้อ 1, p. 1; ordinance ข้อ 5 (101), (102), (110) | Verified |
| Road setback | Road < 10 m: 6 m from the centreline. 10–20 m: 1/10 of the width from the road boundary. > 20 m: 2 m from the boundary. Base rule: road < 6 m → 3 m from the centreline. | Applies to buildings > 2 storeys or > 8 m, and to large buildings. Exempt: residential ≤ 3 storeys, ≤ 10 m and ≤ 1,000 m². | Ordinance ข้อ 50, p. 15 | Verified |
| Sky plane | Height ≤ 2 × the horizontal distance to the far side of the road | Measured from the point in question | Ordinance ข้อ 49, p. 14 | Verified |
| Open space on the plot | ≥ 30% of the plot (residential), ≥ 10% (other uses) | — | Ordinance ข้อ 52 (1)–(2), p. 15; MR 33 ข้อ 6 | Verified |
| Windows to the boundary | ≥ 2 m up to 9 m high, ≥ 3 m above 9 m | Walls with openings (A-03) | Ordinance ข้อ 54, p. 16 | Verified |
| Open space around the building | ≥ 1 m up to 15 m high, ≥ 2 m above 15 m | — | Ordinance ข้อ 55, p. 16 | Verified |
| High-rise / extra-large clearance | ≥ 6 m from every boundary and road | — | MR 33 ข้อ 4, p. 2 | Verified |
| High-rise / extra-large access | Frontage ≥ 12 m on a public road with right-of-way ≥ 10 m (≥ 18 m above 30,000 m²), continuing to a road of the same width | — | MR 33 ข้อ 2, pp. 1–2 | Verified |
| Fire road | 6 m wide road around the building | Needs a site plan | MR 33 ข้อ 3, p. 2 | Verified; checked as unknown until designs exist |
| High-rise FAR cap | ≤ 10 : 1 | Zoning's 7 : 1 is stricter in ย.9 | MR 33 ข้อ 5, p. 2 | Verified |
| Area ordinances, aviation zones | — | — | — | Unresolved |
| Parking, EIA, fire systems | — | — | — | Not modelled |

## 4. How the rules are applied

- **Conditional laws stay conditional.** Which setbacks apply depends on the building's height and area, so the engine
  computes two regimes:
  - **Low-rise**: under 23 m and under 10,000 m².
  - **High-rise / extra-large**: adds the MR 33 6 m clearance, the access test and the fire road.

  Each regime has its own envelope. If the road is too narrow for the high-rise regime, that regime is reported as unavailable with the reason.
- **Setbacks are per edge and per height band.** Each edge's setback is the largest of the rules that apply to it at
  that height. Windows need 2 m from the boundary up to 9 m and 3 m above, so the envelope steps in at 9 m. The 2D
  footprint on the map is the ground-level one. The road edge takes the road
  setback; the other edges take the window and around-building distances. A point is buildable only if its distance from every edge is at
  least that edge's setback. The buildable area is computed as plot − ⋃ round-capped buffers of the edges (Clipper2, in local metres). This is exact for
  concave plots. The result may split into several pieces or disappear entirely, and the app reports both cases.
- **FAR and OSR are not drawn as setbacks.** They limit total floor area and ground coverage, and are shown as numbers.
- **Sky plane.** Reported as the maximum height at the front building line, and applied in 3D as a stepped cut that rises
  2 m for every metre back from the far side of the road (see architecture.md).
- **Zone check.** The plot is intersected with every zone polygon in metres. The result is one of:
  - **inside**: one zone covers the plot;
  - **mixed**: two or more zones, each covering more than 0.5 m² or 0.1%. The plot is flagged, and no rules are applied;
  - **unmapped**: a gap in the map, such as military land;
  - **outside**: beyond the plan area.

  Only ย.9 is supported. Other zones are named but not evaluated.

## 5. Map and data

- **Basemap**: OpenFreeMap Positron vector tiles (OpenMapTiles schema, © OpenStreetMap contributors). Attribution is shown on the map.
- **Surrounding buildings**: OpenStreetMap buildings, building parts, multipolygon buildings and mapped trees within 350 m (ODbL), from a snapshot stored with the app for every area within ~550 m of
  ย.9 (`public/data/osm-buildings/`, produced by `scripts/data/fetch-context-buildings.mjs`), and live from Overpass elsewhere. Each building
  is coloured by height source: recorded `height`, estimated from `building:levels` × 3 m, or no data (6 m). If neither source is available,
  the basemap's extrusions are shown and labelled as unverified.
- **Stations**: OSM `railway=station` within Bangkok (214 points; ODbL). Snapshot in `public/data/bkk-rail-stations.geojson`,
  produced by `scripts/data/fetch-stations.mjs`.
- **Zoning**: `public/data/bkk-zoning-2556.geojson`, produced by `scripts/data/fetch-zoning.mjs`. It tries the official service first, then
  the pinned extraction. Thai digits are normalised and coordinates rounded to 6 decimal places.
- **Search**: Nominatim, limited to the Bangkok bounding box and called on submit only. Typed coordinates are also accepted.

## 6. Audit (December 2026)

Every numeric value used by the engine was searched for in the source texts kept from the research phase (the plan gazette, the ASA
consolidated ordinance and MR 33). Digits were normalised (Thai numerals, and spaced digits in the PDF extraction) before searching.

| Value | Source text found | Result |
|---|---|---|
| ย.9 FAR ≤ 7 : 1 | Plan ข้อ 16 (1): "ไม่เกิน 7 : 1" | Matches |
| OSR ≥ 4.5 % of total floor area, not below the building-control minimum | Plan ข้อ 16 (2): "ไม่น้อยกว่าร้อยละสี่จุดห้า … ต้องไม่ต่ำกว่าเกณฑ์ขั้นต่ำ…ตามกฎหมายว่าด้วยการควบคุมอาคาร" | Matches (OSR is open space ÷ floor area, the plan's own definition) |
| Permeable planted ≥ 50 % of open space | Plan ข้อ 16 (2): "ไม่น้อยกว่าร้อยละห้าสิบของพื้นที่ว่าง" | Matches |
| Sky plane: height ≤ 2 × horizontal distance to the far side of the road | Ordinance ข้อ 49 | Matches. The 80 m road exception is not modelled (disclosed). |
| Road setback tiers: < 6 m road 3 m from centreline; > 2 storeys or > 8 m: < 10 m road 6 m from centreline, 10–20 m 1/10 of width, > 20 m 2 m; residential ≤ 3 storeys / ≤ 10 m and ≤ 1,000 m² exempt | Ordinance ข้อ 50 | Matches |
| Openings: 2 m for storeys ≤ 2 or ≤ 9 m; 3 m for storey 3+ or > 9 m | Ordinance ข้อ 54 | **Partly wrong; fixed.** The storey condition was not applied (see A-17). |
| Open space around: 1 m up to 15 m, 2 m above | Ordinance ข้อ 55 | Matches |
| High-rise ≥ 23.00 m; extra-large ≥ 10,000 m² | MR 33 ข้อ 1 | Matches (inclusive) |
| High-rise / extra-large access: frontage ≥ 12 m on a ≥ 10 m right-of-way up to 30,000 m², ≥ 18 m above | MR 33 ข้อ 2 | Matches. Continuation to another such road is "unknown" in the checklist. |
| 6 m clear around high-rise / extra-large | MR 33 ข้อ 4 | Matches |
| FAR ≤ 10 : 1 for high-rise / extra-large | MR 33 ข้อ 5 | Matches |

**Effective dates.** The 2013 plan was gazetted on 16 May 2013. It is still applied while its revision is pending (A-01), and the app says
so on the zone source. The ordinance and MR 33 are cited in their consolidated versions (A-02).

**Translations.** The English text on each rule is a working translation for the interface. The Thai text is shown next to it, and the
Thai text governs.

**No mock values.** Every value displayed comes from `data/regulations`, which is validated by Zod at load and cites a clause and page.
Items that could not be established (area ordinances, aviation limits, parking, EIA, FAR bonuses) are labelled "Unresolved" or "Not
modelled" and are never filled with a guess.

## 7. Status

**Done:**
- ย.9 rules and the building-control rules above, as typed data with statuses.
- A deterministic engine, independent of React.
- Plot drawing and editing (Terra Draw) with validation.
- Zone matching.
- Per-edge envelopes by height band, and a stepped 3D envelope with the sky plane.
- Floor slicing.
- 3D among real OSM buildings, with rule highlighting.
- Two procedurally generated concepts (compact tower, low-rise wide), each checked by an independent compliance engine, with automatic adjustment, a comparison and a checklist.
- Unit, geometry, alignment, reference (hand-computed) and Playwright end-to-end tests: see [testing.md](./testing.md).

See [architecture.md](./architecture.md) and [designs.md](./designs.md).

**Remaining:**
- FAR bonuses, parking and EIA.
- Re-checking all values when the plan's 4th revision is gazetted.
