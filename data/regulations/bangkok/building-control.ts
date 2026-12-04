import { ruleSchema, type Rule, type RuleInput } from "../schema";

/**
 * Building-control rules that apply across Bangkok regardless of zone.
 * Distinct from zoning: these come from the Building Control Act's
 * ministerial regulations and the BMA's own building ordinance.
 */
const rules: RuleInput[] = [
  {
    id: "bc.classes",
    name: "Building classification (high-rise / large / extra-large)",
    layer: "building-control",
    category: "classification",
    status: "verified",
    appliesTo: [],
    dependsOnBuilding: true,
    params: {
      kind: "building-classes",
      highRiseMinHeightM: 23,
      extraLargeMinGfaM2: 10_000,
      largeMinGfaM2: 2_000,
      largeAltMinHeightM: 15,
      largeAltMinGfaM2: 1_000,
    },
    sources: [
      {
        documentId: "mr-33-2535",
        clause: "ข้อ 1",
        page: "1",
        textTh: "“อาคารสูง” หมายความว่า อาคารที่บุคคลอาจเข้าอยู่หรือเข้าใช้สอยได้โดยมีความสูงตั้งแต่ 23.00 เมตรขึ้นไป … “อาคารขนาดใหญ่พิเศษ” … มีพื้นที่รวมกันทุกชั้นหรือชั้นหนึ่งชั้นใดในหลังเดียวกันตั้งแต่ 10,000 ตารางเมตรขึ้นไป",
        translationEn:
          "High-rise: a building people may occupy with a height of 23.00 m or more, measured from ground level to the roof deck. Extra-large: total floor area of all floors, or of any one floor, of 10,000 m² or more.",
      },
      {
        documentId: "bma-bc-2544",
        clause: "ข้อ 5 (101)",
        page: "6",
        translationEn:
          "Large building: total floor area in one building over 2,000 m², or height of 15 m or more with total floor area over 1,000 m².",
      },
    ],
    interpretation:
      "Thresholds are inclusive where the Thai says “ตั้งแต่” (from … upward): exactly 23.00 m is high-rise and exactly 10,000 m² is extra-large. A secondary English summary (Lorenz & Partners NL221) says “more than 10,000 m²”, which conflicts with the Thai text; the Thai text governs. Extra-large also triggers on any single floor ≥ 10,000 m²; the engine checks total floor area only.",
  },
  {
    id: "bc.road-setback",
    name: "Setback from public road",
    layer: "building-control",
    category: "setback",
    status: "verified",
    dependsOnBuilding: true,
    params: {
      kind: "road-setback-tiers",
      appliesAboveHeightM: 8,
      appliesAboveStoreys: 2,
      exemptResidential: { maxStoreys: 3, maxHeightM: 10, maxAreaM2: 1_000 },
      baseRule: { roadWidthBelowM: 6, fromCentrelineM: 3 },
      tiers: [
        { minWidthM: 0, maxWidthM: 10, maxInclusive: false, measureFrom: "centreline", distance: { kind: "fixed", metres: 6 } },
        { minWidthM: 10, maxWidthM: 20, maxInclusive: true, measureFrom: "road-boundary", distance: { kind: "fraction-of-width", fraction: 0.1 } },
        { minWidthM: 20, maxWidthM: null, maxInclusive: false, measureFrom: "road-boundary", distance: { kind: "fixed", metres: 2 } },
      ],
    },
    sources: [
      {
        documentId: "bma-bc-2544",
        clause: "ข้อ 50",
        page: "15",
        textTh:
          "อาคารที่สูงเกิน 2 ชั้นหรือเกิน 8 เมตร อาคารขนาดใหญ่ … ต้องมีระยะร่นดังต่อไปนี้ (1) ถ้าถนนสาธารณะนั้นมีความกว้างน้อยกว่า 10 เมตร ให้ร่นแนวอาคารห่างจากกึ่งกลางถนนสาธารณะอย่างน้อย 6 เมตร (2) ถ้า … ตั้งแต่ 10 เมตรขึ้นไป แต่ไม่เกิน 20 เมตร ให้ร่นแนวอาคารห่างจากเขตถนนสาธารณะอย่างน้อย 1 ใน 10 ของความกว้างของถนนสาธารณะ (3) ถ้า … เกิน 20 เมตรขึ้นไป ให้ร่นแนวอาคารห่างจากเขตถนนสาธารณะอย่างน้อย 2 เมตร",
        translationEn:
          "Buildings over 2 storeys or 8 m, and large buildings (except houses of ≤ 3 storeys/≤ 10 m and ≤ 1,000 m²), must set back from a public road: (1) road narrower than 10 m: at least 6 m from the road centreline; (2) road 10–20 m wide: at least 1/10 of the road width from the road boundary; (3) road wider than 20 m: at least 2 m from the road boundary. Any building on a road narrower than 6 m: at least 3 m from the centreline.",
      },
    ],
    interpretation:
      "“Road width” is taken as the right-of-way width, and the plot's road-facing edge is assumed to coincide with the road boundary, so the centreline is half the width away. Distance from the plot edge = rule distance − width/2 for centreline-based tiers (never negative).",
  },
  {
    id: "bc.height-road",
    name: "Height limited by road width (2:1 sky plane)",
    layer: "building-control",
    category: "height",
    status: "verified",
    dependsOnBuilding: true,
    params: { kind: "height-road-ratio", ratio: 2 },
    sources: [
      {
        documentId: "bma-bc-2544",
        clause: "ข้อ 49",
        page: "14",
        textTh:
          "ความสูงของอาคารไม่ว่าจากจุดหนึ่งจุดใด ต้องไม่เกิน 2 เท่าของระยะราบ วัดจากจุดนั้นไปตั้งฉากกับแนวถนนด้านตรงข้ามของถนนสาธารณะที่อยู่ใกล้อาคารนั้นที่สุด",
        translationEn:
          "The height of a building at any point may not exceed twice the horizontal distance measured from that point, perpendicular, to the far side of the nearest public road.",
      },
    ],
    interpretation:
      "Modelled as a sloping plane: height ≤ 2 × (road width + distance from the plot's road edge). The exception for roads ≥ 80 m wide is not modelled. Building height is measured from road level (ข้อ 5 (7)).",
  },
  {
    id: "bc.open-space",
    name: "Minimum open space on the plot",
    layer: "building-control",
    category: "open-space",
    status: "verified",
    dependsOnBuilding: false,
    params: { kind: "open-space-min-of-plot", residentialPercent: 30, nonResidentialPercent: 10 },
    sources: [
      {
        documentId: "bma-bc-2544",
        clause: "ข้อ 52 (1)–(2)",
        page: "15",
        textTh: "(1) อาคารอยู่อาศัย ต้องมีที่ว่างไม่น้อยกว่า 30 ใน 100 ส่วนของพื้นที่ที่ดิน (2) … อาคารอื่นซึ่งไม่ได้ใช้เป็นที่อยู่อาศัย ต้องมีที่ว่างไม่น้อยกว่า 10 ใน 100 ส่วนของพื้นที่ที่ดิน แต่ถ้าอาคารนั้นใช้เป็นที่อยู่อาศัยด้วยต้องมีที่ว่างตาม (1)",
        translationEn:
          "Residential buildings: open space of at least 30% of the plot area. Non-residential buildings: at least 10%, but 30% if any part is residential.",
      },
      {
        documentId: "mr-33-2535",
        clause: "ข้อ 6",
        page: "2",
        translationEn: "High-rise and extra-large residential buildings: open space of at least 30% of the plot; non-residential 10%.",
      },
    ],
    interpretation:
      "This is the building-control minimum that the zoning OSR may not fall below. It is a share of plot area, unlike the zoning OSR which is a share of floor area. Hotels are treated as non-residential (10%), an assumption: a hotel is a public building, not an อาคารอยู่อาศัย.",
  },
  {
    id: "bc.openings",
    name: "Windows / balconies distance from neighbouring land",
    layer: "building-control",
    category: "setback",
    status: "verified",
    dependsOnBuilding: true,
    params: { kind: "opening-boundary-setback", lowerBandMaxHeightM: 9, lowerBandMaxStoreys: 2, lowerBandM: 2, upperBandM: 3 },
    sources: [
      {
        documentId: "bma-bc-2544",
        clause: "ข้อ 54",
        page: "16",
        textTh:
          "อาคารด้านชิดที่ดินเอกชน ช่องเปิด ประตู หน้าต่าง ช่องระบายอากาศ หรือริมระเบียงสำหรับชั้น 2 ลงมา หรือสูงไม่เกิน 9 เมตร ต้องอยู่ห่างเขตที่ดินไม่น้อยกว่า 2 เมตร และสำหรับชั้น 3 ขึ้นไปหรือสูงเกิน 9 เมตร ต้องห่างไม่น้อยกว่า 3 เมตร",
        translationEn:
          "On sides facing private land, openings (doors, windows, vents, balcony edges) up to the 2nd floor or 9 m must be at least 2 m from the boundary, and at least 3 m from the 3rd floor or above 9 m.",
      },
      {
        documentId: "lorenz-nl221",
        clause: "§4.3",
        page: "7",
        translationEn: "Secondary English summary agreeing with ข้อ 54 (cross-check only).",
      },
    ],
    interpretation:
      "Applies only to sides facing private land, and only to walls with openings. For a condo the tool assumes every facade has openings (worst case), so 3 m applies to the whole height of a building over 9 m. Blank walls could come closer, down to the 2 m all-round minimum of ข้อ 55. The storey and height conditions overlap (a 3rd storey can be under 9 m); read conservatively, 2 m applies only to storeys 1–2 whose top is at most 9 m, and 3 m to the 3rd storey and above. The design checker and generator apply this per storey; the displayed envelope steps at 9 m only, so with floor heights of 3 m or less the 3rd storey of a design sits further back than the envelope shows.",
  },
  {
    id: "bc.around",
    name: "Open space around the building",
    layer: "building-control",
    category: "setback",
    status: "verified",
    dependsOnBuilding: true,
    params: { kind: "open-space-around", thresholdHeightM: 15, belowOrEqualM: 1, aboveM: 2 },
    sources: [
      {
        documentId: "bma-bc-2544",
        clause: "ข้อ 55",
        page: "16",
        textTh: "อาคารที่มีความสูงไม่เกิน 15 เมตร ต้องมีที่ว่างโดยรอบอาคารไม่น้อยกว่า 1 เมตร … อาคารที่มีความสูงเกิน 15 เมตร ต้องมีที่ว่างโดยรอบอาคารไม่น้อยกว่า 2 เมตร",
        translationEn: "Buildings up to 15 m: open space of at least 1 m all around. Over 15 m: at least 2 m all around.",
      },
    ],
    interpretation: "Applied to every plot edge, including the road edge.",
  },
  {
    id: "bc.highrise-setback",
    name: "High-rise / extra-large: distance from boundaries and road",
    layer: "building-control",
    category: "setback",
    status: "verified",
    dependsOnBuilding: true,
    params: { kind: "highrise-boundary-setback", metres: 6 },
    sources: [
      {
        documentId: "mr-33-2535",
        clause: "ข้อ 4",
        page: "2",
        textTh:
          "ส่วนที่เป็นขอบเขตนอกสุดของอาคารสูงหรืออาคารขนาดใหญ่พิเศษไม่ว่าจะอยู่ในระดับเหนือพื้นดินหรือต่ำกว่าระดับพื้นดินต้องห่างจากเขตที่ดินของผู้อื่นหรือถนนสาธารณะไม่น้อยกว่า 6.00 เมตร ทั้งนี้ ไม่รวมถึงส่วนที่เป็นฐานรากของอาคาร",
        translationEn:
          "The outermost edge of a high-rise or extra-large building, above or below ground, must be at least 6.00 m from other people's land and from public roads, excluding foundations.",
      },
    ],
    interpretation:
      "Applies to the whole building once it is high-rise or extra-large, including any podium below 23 m. Applied to every plot edge.",
  },
  {
    id: "bc.highrise-access",
    name: "High-rise / extra-large: road access",
    layer: "building-control",
    category: "access",
    status: "verified",
    dependsOnBuilding: true,
    params: {
      kind: "highrise-road-access",
      minFrontageM: 12,
      tiers: [
        { maxGfaM2: 30_000, minRowM: 10 },
        { maxGfaM2: null, minRowM: 18 },
      ],
    },
    sources: [
      {
        documentId: "mr-33-2535",
        clause: "ข้อ 2",
        page: "1–2",
        textTh:
          "ที่ดินที่ใช้เป็นที่ตั้งของอาคารสูงหรืออาคารขนาดใหญ่พิเศษที่มีพื้นที่อาคารรวมกันทุกชั้นไม่เกิน 30,000 ตารางเมตร ต้องมีด้านหนึ่งด้านใดของที่ดินนั้นยาวไม่น้อยกว่า 12.00 เมตร ติดถนนสาธารณะที่มีเขตทางกว้างไม่น้อยกว่า 10.00 เมตร … มากกว่า 30,000 ตารางเมตร … เขตทางกว้างไม่น้อยกว่า 18.00 เมตร",
        translationEn:
          "The plot of a high-rise or extra-large building of up to 30,000 m² must have one side at least 12.00 m long on a public road with a right of way of at least 10.00 m, continuing to another public road of at least 10.00 m. Above 30,000 m²: right of way of at least 18.00 m. The frontage strip must be at least 12.00 m wide all the way to the building and kept clear for fire engines.",
      },
    ],
    interpretation:
      "The tool checks the selected road edge length and the entered right-of-way width. Whether the road continues at that width to another qualifying road cannot be checked from the map and is reported as unresolved.",
  },
  {
    id: "bc.fire-road",
    name: "High-rise / extra-large: fire-engine road around the building",
    layer: "building-control",
    category: "access",
    status: "verified",
    dependsOnBuilding: true,
    params: { kind: "fire-access-road", surfaceWidthM: 6 },
    sources: [
      {
        documentId: "mr-33-2535",
        clause: "ข้อ 3",
        page: "2",
        translationEn:
          "High-rise and extra-large buildings must have an uncovered road with a traffic surface at least 6.00 m wide around the building for fire engines.",
      },
    ],
    interpretation:
      "Not drawn as a separate setback: it can lie inside the 6 m clearance of ข้อ 4. Whether the layout really fits a continuous 6 m road is design-dependent and is flagged for each concept.",
  },
  {
    id: "bc.highrise-far",
    name: "High-rise / extra-large: FAR cap",
    layer: "building-control",
    category: "intensity",
    status: "verified",
    dependsOnBuilding: true,
    params: { kind: "far-max", ratio: 10 },
    sources: [
      { documentId: "mr-33-2535", clause: "ข้อ 5", page: "2", translationEn: "FAR of all buildings on the plot of a high-rise or extra-large building may not exceed 10:1." },
    ],
    interpretation: "Always looser than the zoning FAR in ย.9 (7:1), so the zoning FAR governs.",
  },
  {
    id: "bc.area-restrictions",
    name: "Area-specific building restrictions and aviation safety zones",
    layer: "building-control",
    category: "other",
    status: "unknown",
    params: { kind: "note" },
    sources: [],
    interpretation:
      "Bangkok has area-specific ordinances that ban or cap some buildings in named areas (ข้อบัญญัติ … กำหนดบริเวณห้ามก่อสร้าง ดัดแปลง ใช้หรือเปลี่ยนการใช้อาคารบางชนิดหรือบางประเภท), and aviation safety zones near airports and navigation aids. We could not establish whether any applies to a given plot. Check with the district office before relying on the height results.",
  },
  {
    id: "bc.other-unsupported",
    name: "Parking, EIA, fire systems, unit sizes",
    layer: "building-control",
    category: "other",
    status: "unsupported",
    params: { kind: "note" },
    sources: [
      {
        documentId: "lorenz-nl221",
        clause: "§4.2, §5",
        page: "6–10",
        translationEn: "Secondary summary listing unit-size, parking and EIA requirements (pointer only).",
      },
    ],
    interpretation:
      "Parking requirements, environmental impact assessment thresholds, fire-safety systems and minimum unit sizes affect a real scheme but do not change the allowed building space, so they are not modelled.",
  },
];

export const BUILDING_CONTROL_RULES: readonly Rule[] = rules.map((r) => ruleSchema.parse(r));
