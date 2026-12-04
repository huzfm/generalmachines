# Assumptions, conflicts and open questions

Every interpretation the tool makes where the law is silent, ambiguous or could not be checked.
Rules that rely on an item here are labelled in the app (status badge plus the card's explanation).
IDs are stable, and the code refers to them.

## Assumptions

| ID | Assumption | Why | Effect if wrong |
|----|------------|-----|-----------------|
| A-01 | The Bangkok Comprehensive Plan 2556 (2013) is still the plan in force. | Clause 1 limits it to 5 years, but Bangkok has kept applying it while the 4th revision goes through. The BMA approved the revision on 9 Apr 2026, and its 90-day public notice ran 10 Aug – 9 Nov 2026. It is expected to take effect in 2027. | When the revision is gazetted, every zoning value (FAR, OSR, uses, boundaries) must be re-checked. |
| A-02 | The BMA Building Control Ordinance 2544, as compiled by the ASA (PDF dated 8 Jan 2024), is current for the clauses used (ข้อ 49, 50, 52–55). | No later amendment to these clauses was found. A full check of the Royal Gazette was not possible because the site blocks automated access. | A later amendment to setbacks or open space would change the envelope. |
| A-03 | Every facade has windows or openings. | No design exists yet. This is the conservative choice, because ข้อ 54 applies only to walls with openings. | A blank party wall could sit closer to the boundary than shown. |
| A-04 | Every edge except the chosen road edge borders private land. | The tool has one road input. | A corner plot or a plot backing onto a canal would get different setbacks. |
| A-05 | The plot's road edge is the road boundary, and "road width" means the full public right-of-way. | This is how ข้อ 50 and MR 33 ข้อ 2 are phrased. OpenStreetMap has no right-of-way widths, so the user must enter the width. | A wrong width changes the road setback, the sky-plane height and access eligibility. |
| A-06 | An office's "operating area" (พื้นที่ประกอบการ) is approximated by gross floor area. | The plan does not define operating area separately for this use. | An office slightly over 10,000 m² GFA might qualify if its operating area is below the threshold. |
| A-07 | Station distance is measured from the nearest point of the plot to the station point in OSM, in a straight line. | The plan says "within 500 m of a station" without defining the measurement. Stations opened after 2013 are counted. | Borderline plots (480–520 m) may be assessed differently by the BMA. |
| A-08 | Hotels are non-residential for ข้อ 52 (10% open space of plot). | Hotels are not in the ordinance's residential definition (ข้อ 5 (112)). | — |
| A-09 | The low-rise regime assumes the building exceeds 15 m and 2 storeys, so ข้อ 50 road setbacks apply. | A condo worth studying on a 1,000+ m² plot in ย.9 will exceed this. Very small houses are exempt but outside the tool's purpose. | Townhouses or small houses would see setbacks that do not apply to them (that type is marked unsupported). |
| A-10 | Open space is ground not covered by the building. FAR and open space are shown as budgets: maximum floor area, required open space, and allowed ground coverage at full floor area. They are not cut out of the 3D envelope. | The zoning plan says open space is "free of cover". MR 33 also counts uncovered structures up to 1.2 m high. Neither law defines where on the plot open space must be. | Podium decks and pools are not credited, which is conservative. |
| A-11 | Surrounding buildings without a recorded height are drawn at `building:levels` × 3 m, or at 6 m if there is no data. Existing buildings whose centre lies inside the plot are drawn as outlines only. | OSM has almost no recorded heights around Ari. The legend colours each source differently and shows counts. Buildings on the plot are assumed to be replaced. | Context only: no rule uses neighbouring heights. |
| A-12 | The default floor-to-floor height is 3.2 m (adjustable from 2.6 to 6 m). | A typical Bangkok condominium storey. Building control does not set a floor-to-floor height. | Floor count and theoretical capacity scale with it. The envelope does not change. |
| A-13 | For the sky plane (ข้อ 49), the far side of the road runs parallel to the plot's road edge at the entered right-of-way width. Distance is measured perpendicular to that line. | No road geometry with widths is available. | A curved or tapering road changes the plane locally. |
| A-14 | The sky plane is drawn as 1 m steps, each using the plane's height at the top of the step. | Needed to build prisms from it. Conservative by construction. | The envelope under-fills the sloping limit by at most 1 m of height per step. |
| A-15 | Plot geometry uses true ground metres on the WGS84 ellipsoid, linearised at the plot centre. | Rule distances are ground distances. A spherical Earth would overstate north–south lengths by about 0.6% at 13.8° N. | Under 0.01% error over a few hundred metres. |
| A-16 | Ordinance ข้อ 55 (1 m of open space around buildings up to 15 m, 2 m above) is applied at the 2 m value at every height. | ข้อ 55 depends on the building's total height, not on height bands. Both regimes assume buildings over 15 m (A-09). | A building of 15 m or less could sit 1 m closer to the boundary. |
| A-17 | Ordinance ข้อ 54's conditions overlap ("storey 2 or below, or up to 9 m" → 2 m; "storey 3 or above, or above 9 m" → 3 m). The stricter reading is used: 2 m only for storeys 1–2 whose top is at most 9 m. | A 3rd storey under 9 m meets both conditions; the stricter one is the safe choice. | With floor heights of 3 m or less, a 3rd storey could in fact be allowed at 2 m. The checker and generator apply this per storey; the displayed envelope steps at 9 m only. |
| A-18 | Road right-of-way is accepted between 1 and 120 m. Plot outlines over 100 ha are rejected. | Bangkok's widest roads are under 120 m; a larger outline is not a building plot. Outside these ranges nothing is calculated rather than producing figures for an impossible site. | A genuine site outside these ranges cannot be evaluated. |
| D-01 | Floor-plate pieces under 25 m² are dropped. | They cannot hold a usable room. | Can drop small corners of an irregular plot. |
| D-02 | Parts of a floor plate narrower than 6 m are removed (morphological opening). | A room plus a wall needs about 6 m. Without this, a tower on a narrow plot is a 2 m sliver. | A real design might use a narrower wing. |
| D-03 | One building per plot, on the largest part of the envelope. | Rules on spacing between buildings on the same plot are not modelled. | A split plot could hold a second building. |
| D-04 | Design B shrinks its plates to add floors only when full-width plates use less than 85% of the floor-area allowance. | Keeps B low and wide unless that wastes much of the allowance. | The threshold is a design choice, not a rule. |

## Conflicts between sources

- **Extra-large building threshold.** The Thai text of MR 33 ข้อ 1 and ordinance ข้อ 5 (102) says *ตั้งแต่ 10,000 m²*, meaning 10,000 m² **or more**. The Lorenz & Partners newsletter (NL221, 2019) says "more than 10,000". The tool follows the Thai text: exactly 10,000 m² counts as extra-large.
- **Open space definition.** See A-10.
- **MR 55 vs the BMA ordinance.** Ministerial Regulation 55 sets setbacks nationally, but within Bangkok the BMA ordinance applies to the same matters. The tool uses the ordinance. Lorenz mentions a 0.5 m allowance for solid walls under MR 55 ข้อ 50. It is not applied, because A-03 assumes openings.
- **Zoning boundaries.** The official BMA GIS service could not be reached (connection reset). The layer comes from a third-party extraction of that service, pinned to a commit. Its 498 areas match the zone counts in the gazette text exactly (ย.9 = 30, ย.8 = 26, …). Its licence is not stated.

## Unresolved (shown as "Unresolved" or "Not modelled")

- **Area-specific ordinances and aviation height zones.** Some Bangkok areas have extra height limits (for example the Rattanakosin conservation area, river frontages, and airport approach zones). Whether one covers a given plot was not determined. The app shows this as **Unresolved** on every plot.
- **FAR bonuses** (plan clauses 51–57: up to +20% in total for affordable housing, public space, water retention and green buildings). Not applied. Shown as a ceiling only.
- **The 80 m road exception** in some use clauses. Not modelled.
- **Parking** (MR 7 / MR 41) and **EIA thresholds** (80+ condo units, or 4,000+ m² for some uses). Not modelled; listed as such.
- **Fire access road** (MR 33 ข้อ 3: 6 m clear road around a high-rise). It needs a site layout, so the concept checklist shows it as unknown.
- **Floor-area counting rules** (whether parking and plant rooms count toward FAR). Not modelled. GFA is taken as stated.
