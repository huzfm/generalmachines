import type { Rule, Zone } from "../schema";
import { BUILDING_CONTROL_RULES } from "./building-control";
import { SOURCES, getSource } from "./sources";
import { ZONE_Y9 } from "./zones/y9";

/** Zones the tool supports. Only ย.9 is modelled; every other zone is reported as unsupported. */
export const SUPPORTED_ZONES: readonly Zone[] = [ZONE_Y9];

export function getZone(code: string): Zone | undefined {
  return SUPPORTED_ZONES.find((z) => z.code === code);
}

/** All rules that apply in a zone: its zoning rules plus Bangkok-wide building control. */
export function rulesForZone(zone: Zone): readonly Rule[] {
  return [...zone.rules, ...BUILDING_CONTROL_RULES];
}

export { BUILDING_CONTROL_RULES, SOURCES, getSource };
