import type { MealRecord } from "../rotationDecision";
import { CARB_BASES, type DishFeatures } from "./dishFeatures";

const PROTEIN_BUCKETS = ["beef", "chicken", "pork", "lamb", "fish", "veggie", "other"] as const;
export type ProteinBucket = (typeof PROTEIN_BUCKETS)[number];

/**
 * Proteins that aren't a bucket name themselves, and the bucket the model
 * sees them as.
 *
 * Without this everything outside the big five landed in "other", so a
 * chickpea curry, a duck breast and a prawn stir fry all looked the same to
 * the model, and "doesn't fancy meat-free nights" could never be learned
 * even though dozens of dishes are meat-free. Shellfish joins fish (it's a
 * fish night either way, and Prawn Pad Thai was already labelled "fish"),
 * and every meat-free protein shares one "veggie" column. One column for
 * the lot rather than one per protein, because each person has only tens of
 * labelled rows and a column per protein would be fitting noise.
 *
 * Turkey, duck and venison stay in "other" on purpose: a handful of dishes
 * each is too few to learn about separately.
 *
 * Every primaryProtein in scripts/demo-meals.ts must be a bucket name or
 * appear here; demo-meals.test.ts enforces it, so a new dish can't quietly
 * fall into "other".
 */
const PROTEIN_ALIASES: Record<string, ProteinBucket> = {
  prawns: "fish",
  seafood: "fish",

  eggs: "veggie",
  cheese: "veggie",
  "goats cheese": "veggie",
  feta: "veggie",
  halloumi: "veggie",
  paneer: "veggie",
  tofu: "veggie",
  tempeh: "veggie",
  lentils: "veggie",
  chickpeas: "veggie",
  "black beans": "veggie",
  "cannellini beans": "veggie",
  "kidney beans": "veggie",
  mushroom: "veggie",
  jackfruit: "veggie",
  aubergine: "veggie",
  cauliflower: "veggie",
  "butternut squash": "veggie",
  "sweet potato": "veggie",

  turkey: "other",
  duck: "other",
  venison: "other",
};

export function proteinBucket(primaryProtein: string): ProteinBucket {
  const p = primaryProtein.toLowerCase().trim();
  if ((PROTEIN_BUCKETS as readonly string[]).includes(p)) return p as ProteinBucket;
  return PROTEIN_ALIASES[p] ?? "other";
}

/** True when this protein has a deliberate bucket, rather than falling into "other" by default. */
export function isKnownProtein(primaryProtein: string): boolean {
  const p = primaryProtein.toLowerCase().trim();
  return (PROTEIN_BUCKETS as readonly string[]).includes(p) || p in PROTEIN_ALIASES;
}

export interface FeatureContext {
  dayOfWeek: number; // 0=Sunday .. 6=Saturday
  isWeekend: boolean;
  temperatureC: number | null;
  /**
   * "Feels like" temperature. Falls back to temperatureC for rows recorded
   * before this was captured, so historical examples stay usable.
   */
  apparentTemperatureC?: number | null;
  /** Precipitation, mm. Null means unknown, which is not the same as dry. */
  precipitationMm?: number | null;
}

export interface MealFeatureExtras {
  pantryOverlapGrams: number;
  /** Recency of this exact meal. null = never served before. */
  daysSinceLastServed: number | null;
  /** Recency of *any* meal sharing this protein — broader than daysSinceLastServed, supports protein-variety reasoning beyond the hard yesterday-exclusion rule. null = never served. */
  proteinDaysSinceLastServed: number | null;
  ingredientsCount: number;
  /** Recipe-level character; see src/lib/ml/dishFeatures.ts. Omitted when ingredients aren't to hand. */
  dish?: DishFeatures;
}

export const FEATURE_NAMES: string[] = [
  "dayOfWeekSin",
  "dayOfWeekCos",
  "isWeekend",
  "feelsLike",
  "temperatureMissing",
  "isWet",
  "costTwoPerson",
  "tier",
  ...PROTEIN_BUCKETS.map((p) => `protein_${p}`),
  "pantryOverlap",
  "daysSinceLastServed",
  "proteinDaysSinceLastServed",
  "instructionsCount",
  "ingredientsCount",
  "isClassic",
  "effortMinutes",
  "richness",
  ...CARB_BASES.map((c) => `carb_${c}`),
];

/** True when a stored model was trained on exactly the current feature list, in the same order. */
export function sameFeatures(stored: readonly string[], current: readonly string[] = FEATURE_NAMES): boolean {
  return stored.length === current.length && stored.every((name, i) => name === current[i]);
}

function tierOrdinal(tier: string | null): number {
  if (tier === "budget") return 0;
  if (tier === "standard") return 0.5;
  if (tier === "gourmet") return 1;
  return 0.5; // unpriced: assume mid
}

export function buildFeatureVector(
  ctx: FeatureContext,
  meal: MealRecord,
  extras: MealFeatureExtras
): number[] {
  const angle = (ctx.dayOfWeek / 7) * 2 * Math.PI;
  const bucket = proteinBucket(meal.primaryProtein);

  // Prefer the feels-like reading, falling back to air temperature so rows
  // snapshotted before apparent temperature was captured still contribute.
  const feels = ctx.apparentTemperatureC ?? ctx.temperatureC;
  const dish = extras.dish;

  return [
    Math.sin(angle),
    Math.cos(angle),
    ctx.isWeekend ? 1 : 0,
    feels !== null && feels !== undefined ? feels / 20 : 0,
    feels === null || feels === undefined ? 1 : 0,
    // Unknown precipitation is encoded as 0 alongside genuinely dry, because
    // a third state would cost another column for very little: rain is only
    // missing when the whole weather call failed, which also nulls the
    // temperature and is already flagged by temperatureMissing.
    ctx.precipitationMm !== null && ctx.precipitationMm !== undefined && ctx.precipitationMm > 0 ? 1 : 0,
    meal.costMarginalTwoPerson !== null ? Number(meal.costMarginalTwoPerson) / 10 : 0.5,
    tierOrdinal(meal.tier),
    ...PROTEIN_BUCKETS.map((p) => (p === bucket ? 1 : 0)),
    Math.min(extras.pantryOverlapGrams / 500, 1),
    extras.daysSinceLastServed === null ? 1 : Math.min(extras.daysSinceLastServed / 60, 1),
    extras.proteinDaysSinceLastServed === null
      ? 1
      : Math.min(extras.proteinDaysSinceLastServed / 14, 1),
    Math.min(meal.instructions.length / 10, 1),
    Math.min(extras.ingredientsCount / 10, 1),
    meal.isClassic ? 1 : 0,
    // Scaled by 3 hours: a stir-fry sits near 0, a long braise near 1.
    dish ? Math.min(dish.effortMinutes / 180, 1) : 0.3,
    dish ? dish.richness : 0.5,
    ...CARB_BASES.map((c) => (dish?.carbBase === c ? 1 : 0)),
  ];
}
