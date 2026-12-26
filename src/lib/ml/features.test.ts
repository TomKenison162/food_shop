import { describe, expect, it } from "vitest";
import { buildFeatureVector, FEATURE_NAMES, isKnownProtein, proteinBucket, sameFeatures } from "./features";
import type { MealRecord } from "../rotationDecision";

function meal(primaryProtein: string): MealRecord {
  return {
    id: 1,
    name: "Test",
    description: "",
    instructions: ["Cook for 20 minutes."],
    primaryProtein,
    costFirstShopOnePerson: null,
    costFirstShopTwoPerson: null,
    costMarginalOnePerson: null,
    costMarginalTwoPerson: null,
    tier: null,
    isClassic: false,
    createdAt: new Date(),
    deletedAt: null,
  };
}

const ctx = { dayOfWeek: 2, isWeekend: false, temperatureC: 12 };
const extras = { pantryOverlapGrams: 0, daysSinceLastServed: null, proteinDaysSinceLastServed: null, ingredientsCount: 6 };

function bucketColumn(primaryProtein: string): string {
  const v = buildFeatureVector(ctx, meal(primaryProtein), extras);
  const hot = FEATURE_NAMES.filter((n, i) => n.startsWith("protein_") && v[i] === 1);
  expect(hot).toHaveLength(1);
  return hot[0];
}

describe("protein buckets", () => {
  it("keeps the big five as their own columns", () => {
    for (const p of ["beef", "chicken", "pork", "lamb", "fish"]) {
      expect(bucketColumn(p)).toBe(`protein_${p}`);
    }
  });

  it("puts meat-free dishes in one veggie column rather than lumping them with duck", () => {
    for (const p of ["lentils", "tofu", "eggs", "Halloumi", "black beans", "cheese"]) {
      expect(bucketColumn(p)).toBe("protein_veggie");
    }
    expect(bucketColumn("duck")).toBe("protein_other");
  });

  it("treats shellfish as a fish night", () => {
    expect(proteinBucket("prawns")).toBe("fish");
    expect(proteinBucket("seafood")).toBe("fish");
  });

  it("falls back to other for anything unrecognised, and says so", () => {
    expect(proteinBucket("ostrich")).toBe("other");
    expect(isKnownProtein("ostrich")).toBe(false);
    expect(isKnownProtein("turkey")).toBe(true);
  });

  it("builds a vector exactly as long as the feature list", () => {
    expect(buildFeatureVector(ctx, meal("tofu"), extras)).toHaveLength(FEATURE_NAMES.length);
  });
});

describe("sameFeatures", () => {
  it("accepts a model trained on the current features", () => {
    expect(sameFeatures([...FEATURE_NAMES])).toBe(true);
  });

  it("rejects a model trained before a column was added, so it is never fed the wrong shape", () => {
    const before = FEATURE_NAMES.filter((n) => n !== "protein_veggie");
    expect(sameFeatures(before)).toBe(false);
  });

  it("rejects the same columns in a different order", () => {
    expect(sameFeatures([...FEATURE_NAMES].reverse())).toBe(false);
  });
});
