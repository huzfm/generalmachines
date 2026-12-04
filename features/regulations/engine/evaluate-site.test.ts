import { describe, expect, it } from "vitest";
import { rulesForZone } from "@/data/regulations/bangkok";
import { ZONE_Y9 } from "@/data/regulations/bangkok/zones/y9";
import { evaluateSite } from "./evaluate-site";
import { classifyBuilding, requireRule, roadSetbackFromBoundary } from "./rules";
import type { SiteInput } from "./types";

// Test fixture: a plot wholly inside ย.9. Not production data.
const input = (over: Partial<SiteInput> = {}): SiteInput => ({
  plotAreaM2: 2000,
  edgeCount: 4,
  roadEdgeIndex: 0,
  roadFrontageM: 40,
  roadWidthM: 12,
  buildingType: "condo",
  zoneMatch: { status: "inside", parts: [{ zone: "ย.9", areaM2: 2000, share: 1 }], unmappedM2: 0 },
  nearestStationM: 1200,
  ...over,
});

const rules = rulesForZone(ZONE_Y9);
const roadRule = requireRule(rules, "bc.road-setback", "road-setback-tiers").params;
const classes = requireRule(rules, "bc.classes", "building-classes").params;

describe("FAR", () => {
  it("max GFA = 7 × plot area in ย.9", () => {
    expect(evaluateSite(input()).intensity?.maxGfaM2).toBeCloseTo(14_000);
    expect(evaluateSite(input({ plotAreaM2: 1234.5 })).intensity?.maxGfaM2).toBeCloseTo(8641.5);
  });

  it("reports the 20% bonus ceiling without applying it", () => {
    const ev = evaluateSite(input());
    expect(ev.intensity?.bonusCeilingGfaM2).toBeCloseTo(16_800);
    expect(ev.cards.find((c) => c.ruleId === "y9.far-bonus")?.status).toBe("unsupported");
  });
});

describe("open space", () => {
  it("OSR is a share of floor area and governs at full FAR for condos", () => {
    const os = evaluateSite(input({ plotAreaM2: 1000 })).openSpace!;
    // 4.5% × 7,000 = 315 m² > 30% × 1,000 = 300 m²
    expect(os.requiredAtMaxGfaM2).toBeCloseTo(315);
    expect(os.governingAtMaxGfa).toBe("zoning-osr");
    expect(os.maxCoverageAtMaxGfaM2).toBeCloseTo(685);
    expect(os.permeableMinAtMaxGfaM2).toBeCloseTo(157.5);
  });

  it("uses the 10% non-residential building-control floor for offices", () => {
    const os = evaluateSite(input({ buildingType: "office", roadWidthM: 16 })).openSpace!;
    expect(os.buildingControlMinM2).toBeCloseTo(200);
    expect(os.requiredAtMaxGfaM2).toBeCloseTo(0.045 * 14_000);
  });
});

describe("conditional use rules", () => {
  it("hotel > 80 rooms allowed on a 12 m right-of-way (inclusive threshold)", () => {
    expect(evaluateSite(input({ buildingType: "hotel", roadWidthM: 12 })).use?.permission).toBe("permitted");
    expect(evaluateSite(input({ buildingType: "hotel", roadWidthM: 11.99 })).use?.permission).toBe("conditional");
  });

  it("hotel station exception at exactly 500 m", () => {
    expect(evaluateSite(input({ buildingType: "hotel", roadWidthM: 8, nearestStationM: 500 })).use?.permission).toBe("permitted");
    expect(evaluateSite(input({ buildingType: "hotel", roadWidthM: 8, nearestStationM: 500.01 })).use?.permission).toBe("conditional");
  });

  it("unknown station distance stays conditional with a warning", () => {
    const ev = evaluateSite(input({ buildingType: "hotel", roadWidthM: 8, nearestStationM: null }));
    expect(ev.use?.permission).toBe("conditional");
    expect(ev.warnings.some((w) => w.includes("station"))).toBe(true);
  });

  it("office above 10,000 m² needs 16 m road; otherwise GFA is capped", () => {
    const capped = evaluateSite(input({ buildingType: "office", roadWidthM: 15.9, nearestStationM: 800 }));
    expect(capped.use?.permission).toBe("conditional");
    expect(capped.intensity?.maxGfaM2).toBe(10_000);
    const open = evaluateSite(input({ buildingType: "office", roadWidthM: 16, nearestStationM: 800 }));
    expect(open.intensity?.maxGfaM2).toBeCloseTo(14_000);
  });

  it("condo is permitted regardless of road width", () => {
    expect(evaluateSite(input({ roadWidthM: 4 })).use?.permission).toBe("permitted");
  });
});

describe("road-width setback tiers (ordinance ข้อ 50)", () => {
  const at = (w: number) => roadSetbackFromBoundary(roadRule, w, true).metres;
  it("under 10 m: 6 m from centreline", () => {
    expect(at(4)).toBeCloseTo(4);
    expect(at(9.99)).toBeCloseTo(1.005);
  });
  it("10–20 m inclusive: 1/10 of width from the boundary", () => {
    expect(at(10)).toBeCloseTo(1);
    expect(at(16)).toBeCloseTo(1.6);
    expect(at(20)).toBeCloseTo(2);
  });
  it("over 20 m: 2 m from the boundary", () => {
    expect(at(20.01)).toBeCloseTo(2);
    expect(at(40)).toBeCloseTo(2);
  });
  it("small buildings: only the narrow-road rule", () => {
    expect(roadSetbackFromBoundary(roadRule, 4, false).metres).toBeCloseTo(1);
    expect(roadSetbackFromBoundary(roadRule, 6, false).metres).toBe(0);
  });
});

describe("height rules", () => {
  it("building class thresholds are inclusive at 23 m and 10,000 m²", () => {
    expect(classifyBuilding(classes, 22.99, 9_999).highRise).toBe(false);
    expect(classifyBuilding(classes, 23, 9_999).highRise).toBe(true);
    expect(classifyBuilding(classes, 10, 9_999.99).extraLarge).toBe(false);
    expect(classifyBuilding(classes, 10, 10_000).extraLarge).toBe(true);
  });

  it("sky plane: 2 × (road width + setback) at the building line", () => {
    const ev = evaluateSite(input({ roadWidthM: 10 }));
    const low = ev.scenarios.find((s) => s.id === "low-rise")!;
    const high = ev.scenarios.find((s) => s.id === "high-rise")!;
    // low: road edge = max(1 m tier, 2 m all-round) = 2 → 2 × 12
    expect(low.edgeSetbacks[0].metres).toBe(2);
    expect(low.heightAtFrontLineM).toBeCloseTo(24);
    // high: MR 33 6 m governs → 2 × 16
    expect(high.edgeSetbacks[0].metres).toBe(6);
    expect(high.edgeSetbacks[0].governingRuleId).toBe("bc.highrise-setback");
    expect(high.heightAtFrontLineM).toBeCloseTo(32);
  });

  it("neighbour edges step from 2 m to 3 m above 9 m below 23 m; 6 m throughout for high-rise", () => {
    const ev = evaluateSite(input());
    const [low, high] = ev.scenarios;
    expect(low.bands.map((b) => [b.fromM, b.toM])).toEqual([[0, 9], [9, null]]);
    expect(low.edgeSetbacks.slice(1).map((e) => e.metres)).toEqual([2, 2, 2]);
    expect(low.bands[1].edgeSetbacks.slice(1).map((e) => e.metres)).toEqual([3, 3, 3]);
    expect(low.bands[1].edgeSetbacks[1].governingRuleId).toBe("bc.openings");
    expect(high.bands.flatMap((b) => b.edgeSetbacks.slice(1).map((e) => e.metres))).toEqual([6, 6, 6, 6, 6, 6]);
    expect(low.maxHeightM).toBe(23);
    expect(low.maxHeightExclusive).toBe(true);
    expect(high.maxHeightM).toBeNull();
  });

  it("low-rise regime caps GFA below the extra-large threshold", () => {
    const ev = evaluateSite(input({ plotAreaM2: 2000 }));
    expect(ev.scenarios[0].maxGfaM2).toBe(10_000);
    expect(ev.scenarios[0].maxGfaExclusive).toBe(true);
  });
});

describe("high-rise road access (MR 33 ข้อ 2)", () => {
  const high = (over: Partial<SiteInput>) => evaluateSite(input(over)).scenarios.find((s) => s.id === "high-rise")!;
  it("needs ≥ 12 m frontage", () => {
    expect(high({ roadFrontageM: 11.99 }).available).toBe(false);
    expect(high({ roadFrontageM: 12 }).available).toBe(true);
  });
  it("needs right-of-way ≥ 10 m", () => {
    expect(high({ roadWidthM: 9.99 }).available).toBe(false);
    expect(high({ roadWidthM: 10 }).available).toBe(true);
  });
  it("over 30,000 m² needs 18 m; otherwise GFA is capped at 30,000", () => {
    const big = { plotAreaM2: 6000 }; // 42,000 m² at FAR 7
    expect(high({ ...big, roadWidthM: 12 }).maxGfaM2).toBe(30_000);
    expect(high({ ...big, roadWidthM: 12 }).access.outcome).toBe("conditional");
    expect(high({ ...big, roadWidthM: 18 }).maxGfaM2).toBeCloseTo(42_000);
    expect(high({ plotAreaM2: 4285 }).access.outcome).toBe("pass"); // 29,995 m²
  });
});

describe("zone and type support", () => {
  it("blocks plots outside the supported zone", () => {
    const ev = evaluateSite(input({ zoneMatch: { status: "inside", parts: [{ zone: "ย.10", areaM2: 2000, share: 1 }], unmappedM2: 0 } }));
    expect(ev.blocking[0]).toMatch(/ย\.10/);
    expect(ev.cards).toHaveLength(0);
  });
  it("blocks mixed-zone plots", () => {
    const ev = evaluateSite(
      input({
        zoneMatch: {
          status: "mixed",
          parts: [
            { zone: "ย.9", areaM2: 1500, share: 0.75 },
            { zone: "พ.3", areaM2: 500, share: 0.25 },
          ],
          unmappedM2: 0,
        },
      }),
    );
    expect(ev.blocking[0]).toMatch(/more than one zone/);
  });
  it("blocks plots with no zone", () => {
    expect(evaluateSite(input({ zoneMatch: { status: "outside", parts: [], unmappedM2: 0 } })).blocking).toHaveLength(1);
  });
  it("blocks unsupported building types but still explains the use rule", () => {
    const ev = evaluateSite(input({ buildingType: "townhouse" }));
    expect(ev.blocking[0]).toMatch(/not supported/);
    expect(ev.cards[0].status).toBe("unsupported");
  });
  it("never marks unverified rules as verified", () => {
    const ev = evaluateSite(input());
    const unknown = ev.cards.find((c) => c.ruleId === "bc.area-restrictions")!;
    expect(unknown.status).toBe("unknown");
    expect(unknown.outcome).toBe("unknown");
  });
});
