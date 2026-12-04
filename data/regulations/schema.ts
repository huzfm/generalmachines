import { z } from "zod";

/**
 * Legal data schema. Everything in /data/regulations is *data*: what a
 * document says, where it says it, and how sure we are. No calculation logic
 * lives here; the engine in features/regulations interprets these records.
 */

/**
 * - verified:    value read in the full legal text (clause + page recorded).
 * - assumed:     an interpretation we had to make where the text is silent or
 *                ambiguous; the assumption is stated in `interpretation`.
 * - unsupported: a rule we know applies but the tool does not model.
 * - unknown:     a rule that may apply but we could not establish whether or how.
 */
export const verificationStatusSchema = z.enum(["verified", "assumed", "unsupported", "unknown"]);
export type VerificationStatus = z.infer<typeof verificationStatusSchema>;

export const sourceDocumentSchema = z.object({
  id: z.string(),
  titleTh: z.string(),
  titleEn: z.string(),
  layer: z.enum(["zoning", "building-control", "secondary"]),
  instrument: z.string(),
  gazette: z.string().optional(),
  /** Official publication URL, where one exists (may block automated access). */
  officialUrl: z.url().optional(),
  /** The copy that was actually read for this project. */
  inspectedUrl: z.url(),
  inspectedCopy: z.enum(["gazette-facsimile", "consolidated-text", "official-dataset", "secondary-summary"]),
  inspectedOn: z.iso.date(),
  effectiveFrom: z.iso.date().optional(),
  inForce: z.enum(["in-force", "in-force-pending-replacement", "unknown"]),
  inForceNote: z.string(),
});
export type SourceDocument = z.infer<typeof sourceDocumentSchema>;

export const sourceRefSchema = z.object({
  documentId: z.string(),
  clause: z.string(),
  /** Page in the inspected copy (gazette page for facsimiles, PDF page for compilations). */
  page: z.string(),
  textTh: z.string().optional(),
  translationEn: z.string(),
});
export type SourceRef = z.infer<typeof sourceRefSchema>;

export const buildingTypeSchema = z.enum(["condo", "office", "hotel", "townhouse"]);
export type BuildingType = z.infer<typeof buildingTypeSchema>;

/** How a road width is measured. The plan uses "ขนาดเขตทาง" (right-of-way width). */
const roadCondition = z.object({ kind: z.literal("road-row-min"), metres: z.number() });
const stationCondition = z.object({ kind: z.literal("within-station"), metres: z.number() });
export const exceptionConditionSchema = z.discriminatedUnion("kind", [roadCondition, stationCondition]);
export type ExceptionCondition = z.infer<typeof exceptionConditionSchema>;

/** Discriminated rule parameters; each kind has exactly one interpreter in the engine. */
export const ruleParamsSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("far-max"), ratio: z.number().positive() }),
  z.object({
    kind: z.literal("osr-min-of-gfa"),
    percent: z.number().positive(),
    /** The zoning OSR may not fall below this building-control open-space rule. */
    floorRuleId: z.string(),
  }),
  z.object({ kind: z.literal("permeable-min-of-open-space"), percent: z.number().positive() }),
  z.object({
    kind: z.literal("open-space-min-of-plot"),
    residentialPercent: z.number(),
    nonResidentialPercent: z.number(),
  }),
  z.object({
    kind: z.literal("use"),
    buildingType: buildingTypeSchema,
    permission: z.enum(["permitted", "prohibited", "conditional"]),
    /** For conditional uses: prohibited above `threshold` unless any exception holds. */
    threshold: z.object({ metric: z.enum(["rooms", "gfa-m2"]), above: z.number() }).optional(),
    exceptions: z.array(exceptionConditionSchema).default([]),
  }),
  z.object({
    kind: z.literal("road-setback-tiers"),
    /** Building thresholds above which the tiered rule applies (otherwise the base rule only). */
    appliesAboveHeightM: z.number(),
    appliesAboveStoreys: z.number(),
    exemptResidential: z.object({ maxStoreys: z.number(), maxHeightM: z.number(), maxAreaM2: z.number() }),
    baseRule: z.object({ roadWidthBelowM: z.number(), fromCentrelineM: z.number() }),
    tiers: z.array(
      z.object({
        /** Inclusive lower bound and exclusive/inclusive upper bound as written in the clause. */
        minWidthM: z.number(),
        maxWidthM: z.number().nullable(),
        maxInclusive: z.boolean(),
        measureFrom: z.enum(["centreline", "road-boundary"]),
        distance: z.discriminatedUnion("kind", [
          z.object({ kind: z.literal("fixed"), metres: z.number() }),
          z.object({ kind: z.literal("fraction-of-width"), fraction: z.number() }),
        ]),
      }),
    ),
  }),
  z.object({ kind: z.literal("height-road-ratio"), ratio: z.number().positive() }),
  z.object({
    kind: z.literal("opening-boundary-setback"),
    lowerBandMaxHeightM: z.number(),
    /** Storeys counted from the ground: storey ≤ this AND height ≤ lowerBandMaxHeightM gets lowerBandM. */
    lowerBandMaxStoreys: z.number().int(),
    lowerBandM: z.number(),
    upperBandM: z.number(),
  }),
  z.object({
    kind: z.literal("open-space-around"),
    thresholdHeightM: z.number(),
    belowOrEqualM: z.number(),
    aboveM: z.number(),
  }),
  z.object({ kind: z.literal("highrise-boundary-setback"), metres: z.number() }),
  z.object({
    kind: z.literal("highrise-road-access"),
    minFrontageM: z.number(),
    tiers: z.array(z.object({ maxGfaM2: z.number().nullable(), minRowM: z.number() })),
  }),
  z.object({ kind: z.literal("fire-access-road"), surfaceWidthM: z.number() }),
  z.object({
    kind: z.literal("building-classes"),
    highRiseMinHeightM: z.number(),
    extraLargeMinGfaM2: z.number(),
    largeMinGfaM2: z.number(),
    largeAltMinHeightM: z.number(),
    largeAltMinGfaM2: z.number(),
  }),
  z.object({ kind: z.literal("far-bonus"), maxTotalPercent: z.number() }),
  z.object({ kind: z.literal("note") }),
]);
export type RuleParams = z.infer<typeof ruleParamsSchema>;

export const ruleSchema = z.object({
  id: z.string(),
  name: z.string(),
  layer: z.enum(["zoning", "building-control"]),
  category: z.enum(["use", "intensity", "open-space", "setback", "height", "access", "classification", "other"]),
  status: verificationStatusSchema,
  /** Building types this rule applies to; empty = all. */
  appliesTo: z.array(buildingTypeSchema).default([]),
  /** True when the rule depends on the proposed building (height, GFA, storeys, facade). */
  dependsOnBuilding: z.boolean().default(false),
  params: ruleParamsSchema,
  sources: z.array(sourceRefSchema),
  interpretation: z.string(),
  effectiveFrom: z.iso.date().optional(),
});
export type Rule = z.infer<typeof ruleSchema>;
/** Authoring shape (fields with defaults may be omitted). */
export type RuleInput = z.input<typeof ruleSchema>;

export const zoneSchema = z.object({
  code: z.string(),
  nameTh: z.string(),
  nameEn: z.string(),
  colour: z.string(),
  purposeEn: z.string(),
  /** How this zone is found in the boundary dataset. */
  geography: z.object({
    dataset: z.string(),
    property: z.string(),
    value: z.string(),
    areaCount: z.number().int(),
    status: verificationStatusSchema,
    note: z.string(),
  }),
  supportedBuildingTypes: z.array(buildingTypeSchema),
  partiallySupportedBuildingTypes: z.array(buildingTypeSchema),
  rules: z.array(ruleSchema),
});
export type Zone = z.infer<typeof zoneSchema>;
export type ZoneInput = z.input<typeof zoneSchema>;
