import { describe, expect, it } from "vitest";
import { DEMO_MEALS } from "./demo-meals";
import { isKnownProtein } from "../src/lib/ml/features";
import { parseQuantityToGrams } from "../src/lib/pricing/quantity";

/**
 * The catalogue is hand-written and grows in large batches, so these checks
 * stand between a typo and a dish the app quietly mishandles: one the model
 * can't place, one the seed's upsert-by-name silently merges with another,
 * or one the shopping list prices at the wrong weight.
 */
describe("DEMO_MEALS", () => {
  it("has no two dishes with the same name, since the seed upserts by name", () => {
    const names = DEMO_MEALS.map((m) => m.name.toLowerCase());
    const dupes = names.filter((n, i) => names.indexOf(n) !== i);
    expect(dupes).toEqual([]);
  });

  it("gives every dish a protein the model has a deliberate bucket for", () => {
    // An unrecognised protein falls into "other" with turkey and duck, and
    // the model can no longer tell that dish apart from them.
    const unknown = DEMO_MEALS.filter((m) => !isKnownProtein(m.primaryProtein)).map(
      (m) => `${m.name} (${m.primaryProtein})`
    );
    expect(unknown).toEqual([]);
  });

  it("gives every dish a description, method and ingredients", () => {
    for (const m of DEMO_MEALS) {
      expect(m.description, m.name).not.toBe("");
      expect(m.instructions.length, m.name).toBeGreaterThan(0);
      expect(m.ingredients.length, m.name).toBeGreaterThan(0);
    }
  });

  it("lists each ingredient once per dish", () => {
    const repeated = DEMO_MEALS.filter((m) => {
      const names = m.ingredients.map((i) => i.name.toLowerCase());
      return new Set(names).size !== names.length;
    }).map((m) => m.name);
    expect(repeated).toEqual([]);
  });

  it("writes every quantity in a form the pricing code reads as a sensible weight", () => {
    // Catches the misparses that inflate a shopping list: "2 x 400g tins"
    // reads as 400g, and a bare count of something with no known piece
    // weight ("12 cannelloni tubes") reads as 12 x 120g.
    const bad: string[] = [];
    for (const m of DEMO_MEALS) {
      for (const i of m.ingredients) {
        const grams = parseQuantityToGrams(i.quantity, i.name).grams;
        if (grams === null || grams > 2000) bad.push(`${m.name}: ${i.name} "${i.quantity}" -> ${grams}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
