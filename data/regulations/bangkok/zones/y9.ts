import { zoneSchema, type Zone, type ZoneInput } from "../../schema";

const CP = "bkk-cp-2556";

/**
 * ย.9 — high-density residential, inner city within mass-transit service.
 * Bangkok Comprehensive Plan 2013, clause 7(3)(b) and clause 16.
 */
const zone: ZoneInput = {
  code: "ย.9",
  nameTh: "ที่ดินประเภทที่อยู่อาศัยหนาแน่นมาก (ย.9)",
  nameEn: "High-density residential (Y.9)",
  colour: "#8B5A2B",
  purposeEn:
    "Residential use in the inner city within the service area of the mass-transit system (clause 16). Shown brown on the plan.",
  geography: {
    dataset: "bkk-zoning-2556",
    property: "zone",
    value: "ย.9",
    areaCount: 30,
    status: "verified",
    note: "Clause 7(3)(b) lists 30 areas, ย.9-1 to ย.9-30. The boundary dataset has exactly 30 ย.9 features. The dataset came from the official BMA service via a third-party extraction (see sources).",
  },
  supportedBuildingTypes: ["condo"],
  partiallySupportedBuildingTypes: ["office", "hotel"],
  rules: [
    {
      id: "y9.far",
      name: "Floor area ratio (FAR)",
      layer: "zoning",
      category: "intensity",
      status: "verified",
      appliesTo: [],
      dependsOnBuilding: false,
      params: { kind: "far-max", ratio: 7 },
      sources: [
        {
          documentId: CP,
          clause: "ข้อ 16 วรรคท้าย (1)",
          page: "35",
          textTh: "มีอัตราส่วนพื้นที่อาคารรวมต่อพื้นที่ดินไม่เกิน ๗ : ๑",
          translationEn: "Floor area ratio not more than 7:1. Plots split after use must still total no more than 7:1.",
        },
        {
          documentId: CP,
          clause: "ข้อ 4",
          page: "2",
          textTh: "“อัตราส่วนพื้นที่อาคารรวมต่อพื้นที่ดิน” หมายความว่า อัตราส่วนพื้นที่อาคารรวมทุกชั้นของอาคารทุกหลังต่อพื้นที่ดินที่ใช้เป็นที่ตั้งอาคาร",
          translationEn: "FAR: total floor area of all floors of all buildings ÷ area of the land used for the buildings.",
        },
      ],
      interpretation:
        "Max gross floor area = 7 × plot area. The plan does not say which floor areas count (e.g. parking); the tool counts all floor area entered for a concept.",
    },
    {
      id: "y9.far-bonus",
      name: "FAR bonuses (affordable housing, public space, water retention, green building)",
      layer: "zoning",
      category: "intensity",
      status: "unsupported",
      params: { kind: "far-bonus", maxTotalPercent: 20 },
      sources: [
        {
          documentId: CP,
          clause: "ข้อ 51–57",
          page: "77–79",
          translationEn:
            "FAR may be increased for affordable or replacement housing (≤ 20%), public open space (≤ 20%; public buildings in ย.8–ย.10), public parking near stations (≤ 20%), water retention (5–20%) and certified energy-efficient buildings (5–20%). All bonuses together may not exceed 20% (ข้อ 57).",
        },
      ],
      interpretation:
        "Bonuses depend on project commitments, so they are not applied. The base FAR is shown; with every bonus the ceiling would be 7 × 1.2 = 8.4.",
    },
    {
      id: "y9.osr",
      name: "Open space ratio (OSR)",
      layer: "zoning",
      category: "open-space",
      status: "verified",
      params: { kind: "osr-min-of-gfa", percent: 4.5, floorRuleId: "bc.open-space" },
      sources: [
        {
          documentId: CP,
          clause: "ข้อ 16 วรรคท้าย (2)",
          page: "35",
          textTh:
            "มีอัตราส่วนของที่ว่างต่อพื้นที่อาคารรวมไม่น้อยกว่าร้อยละสี่จุดห้า แต่อัตราส่วนของที่ว่างต้องไม่ต่ำกว่าเกณฑ์ขั้นต่ำของที่ว่างอันปราศจากสิ่งปกคลุมตามกฎหมายว่าด้วยการควบคุมอาคาร",
          translationEn:
            "Open space ratio not less than 4.5%, but the open space may not be less than the minimum uncovered open space required by building-control law.",
        },
        {
          documentId: CP,
          clause: "ข้อ 4",
          page: "2",
          textTh: "“อัตราส่วนของที่ว่างต่อพื้นที่อาคารรวม” หมายความว่า อัตราส่วนของที่ว่างอันปราศจากสิ่งปกคลุมของพื้นที่ดินที่ใช้เป็นที่ตั้งอาคารต่อพื้นที่อาคารรวมทุกชั้นของอาคารทุกหลัง",
          translationEn: "OSR: uncovered open space on the plot ÷ total floor area of all floors of all buildings.",
        },
      ],
      interpretation:
        "OSR is a share of total floor area, not of plot area. Required open space = max(4.5% × GFA, 30% × plot area for residential). It limits ground coverage (plot area − open space) and grows with GFA, so it is not drawn as a setback.",
    },
    {
      id: "y9.permeable",
      name: "Permeable planted area",
      layer: "zoning",
      category: "open-space",
      status: "verified",
      dependsOnBuilding: true,
      params: { kind: "permeable-min-of-open-space", percent: 50 },
      sources: [
        {
          documentId: CP,
          clause: "ข้อ 16 วรรคท้าย (2)",
          page: "35",
          textTh: "และให้มีพื้นที่น้ำซึมผ่านได้เพื่อปลูกต้นไม้ไม่น้อยกว่าร้อยละห้าสิบของพื้นที่ว่าง",
          translationEn: "At least 50% of the open space must be permeable ground for planting.",
        },
      ],
      interpretation: "A landscape requirement inside the open space. Reported as an area target, not drawn.",
    },
    {
      id: "y9.use.condo",
      name: "Use: condominium / apartment building (อาคารอยู่อาศัยรวม)",
      layer: "zoning",
      category: "use",
      status: "verified",
      appliesTo: ["condo"],
      params: { kind: "use", buildingType: "condo", permission: "permitted", exceptions: [] },
      sources: [
        {
          documentId: CP,
          clause: "ข้อ 16 (1)–(29)",
          page: "33–35",
          translationEn:
            "Clause 16 lists the 29 prohibited uses in ย.9. Residential buildings, including apartment buildings, are not among them. ย.5–ย.7, by contrast, restrict apartment buildings over 10,000 m² (e.g. ข้อ 12 (11)).",
        },
      ],
      interpretation: "Permitted at any size by zoning. Size-related limits come from building control (high-rise access).",
    },
    {
      id: "y9.use.hotel",
      name: "Use: hotel",
      layer: "zoning",
      category: "use",
      status: "verified",
      appliesTo: ["hotel"],
      params: {
        kind: "use",
        buildingType: "hotel",
        permission: "conditional",
        threshold: { metric: "rooms", above: 80 },
        exceptions: [
          { kind: "road-row-min", metres: 12 },
          { kind: "within-station", metres: 500 },
        ],
      },
      sources: [
        {
          documentId: CP,
          clause: "ข้อ 16 (8)",
          page: "33",
          textTh:
            "โรงแรมตามกฎหมายว่าด้วยโรงแรมที่มีจำนวนห้องพักเกิน ๘๐ ห้อง เว้นแต่ที่ตั้งอยู่ริมถนนสาธารณะที่มีขนาดเขตทางไม่น้อยกว่า ๑๒ เมตร หรือตั้งอยู่ภายในระยะ ๕๐๐ เมตร จากบริเวณโดยรอบสถานีรถไฟฟ้าขนส่งมวลชน",
          translationEn:
            "Prohibited: hotels of more than 80 rooms, unless on a public road with a right of way of at least 12 m or within 500 m of a mass-transit station.",
        },
      ],
      interpretation:
        "80 rooms exactly is allowed (“เกิน” = more than). Distance to a station is measured from the nearest point of the plot to the station point in OpenStreetMap (an assumption, see A-07).",
    },
    {
      id: "y9.use.office",
      name: "Use: office",
      layer: "zoning",
      category: "use",
      status: "verified",
      appliesTo: ["office"],
      params: {
        kind: "use",
        buildingType: "office",
        permission: "conditional",
        threshold: { metric: "gfa-m2", above: 10_000 },
        exceptions: [
          { kind: "road-row-min", metres: 16 },
          { kind: "within-station", metres: 500 },
        ],
      },
      sources: [
        {
          documentId: CP,
          clause: "ข้อ 16 (10)",
          page: "33",
          textTh:
            "สำนักงานที่มีพื้นที่ประกอบการเกิน ๑๐,๐๐๐ ตารางเมตร เว้นแต่ที่ตั้งอยู่ริมถนนสาธารณะที่มีขนาดเขตทางไม่น้อยกว่า ๑๖ เมตร หรือตั้งอยู่ภายในระยะ ๕๐๐ เมตร จากบริเวณโดยรอบสถานีรถไฟฟ้าขนส่งมวลชน",
          translationEn:
            "Prohibited: offices with an operating area over 10,000 m², unless on a public road with a right of way of at least 16 m or within 500 m of a mass-transit station.",
        },
      ],
      interpretation:
        "“Operating area” (พื้นที่ประกอบการ) is approximated by gross floor area, an assumption that may be conservative.",
    },
    {
      id: "y9.use.townhouse",
      name: "Use: townhouse / row house",
      layer: "zoning",
      category: "use",
      status: "unsupported",
      appliesTo: ["townhouse"],
      params: { kind: "use", buildingType: "townhouse", permission: "permitted", exceptions: [] },
      sources: [],
      interpretation:
        "Not prohibited in ย.9, but row houses have their own building-control rules (ข้อ 47–48, 52 (3)–(5)) that the tool does not model.",
    },
  ],
};

export const ZONE_Y9: Zone = zoneSchema.parse(zone);
