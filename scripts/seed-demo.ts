import "dotenv/config";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "../src/lib/db/client";
import { meals, mealIngredients } from "../src/lib/db/schema";
import { activeUsers, approveUnseenMeals } from "../src/lib/users";
import { DEMO_MEALS } from "./demo-meals";

/**
 * Loads the hand-authored catalogue (scripts/demo-meals.ts) into the
 * database in DATABASE_URL, then puts every dish each active user hasn't
 * swiped on yet into their approved queue.
 *
 *   npm run db:seed                                  # local dev database
 *   DATABASE_URL="<supabase url>" npm run db:seed    # production
 *   npm run db:seed -- --no-approve                  # catalogue only
 *
 * Meals are inserted unpriced: real prices only ever come from
 * priceApprovedMeals() (src/lib/pricing/priceApproved.ts), which the daily
 * run calls a few meals at a time, or all at once via
 * `npm run pipeline:price`.
 *
 * The approval step is what gets new dishes in front of people. The daily
 * email only ever chooses from a person's approved queue, so a dish nobody
 * has swiped on is never offered to anyone, and a dish that is never
 * offered can never be learned about. Approving it means it turns up in the
 * emails, and every reply to it (cooked it, picked something else, "don't
 * fancy it", a rating) becomes a training example for that person's model.
 * Meals someone already swiped left on are left out.
 */
async function seed() {
  const approve = !process.argv.includes("--no-approve");
  let insertedCount = 0;
  let updatedIngredientsCount = 0;
  let skippedPricedCount = 0;

  for (const m of DEMO_MEALS) {
    // Upsert by name — safe to re-run after editing DEMO_MEALS (e.g.
    // expanding ingredient lists) without disturbing a user's swipe
    // progress (approved_queue, meal_history, etc. are keyed by meal id,
    // which is preserved). Meals already priced via the real pricing
    // adapter (signalled by a priced ingredient row, not meals.tier —
    // seeded meals never get a placeholder tier, only real pricing sets
    // one) are left completely alone — never overwrite real SKU/price data.
    const existing = await db.query.meals.findFirst({ where: eq(meals.name, m.name) });

    if (existing) {
      const pricedIngredient = await db.query.mealIngredients.findFirst({
        where: and(eq(mealIngredients.mealId, existing.id), isNotNull(mealIngredients.skuPrice)),
      });
      if (pricedIngredient) {
        skippedPricedCount++;
        continue;
      }
      await db.delete(mealIngredients).where(eq(mealIngredients.mealId, existing.id));
      await db.insert(mealIngredients).values(
        m.ingredients.map((i) => ({
          mealId: existing.id,
          genericName: i.name,
          quantity: i.quantity,
        }))
      );
      updatedIngredientsCount++;
      continue;
    }

    // Deliberately no cost/tier here — meals start unpriced (NULL) and only
    // get a real cost/tier from priceApprovedMeals() (real pricing data).
    const [inserted] = await db
      .insert(meals)
      .values({
        name: m.name,
        description: m.description,
        instructions: m.instructions,
        primaryProtein: m.primaryProtein,
        isClassic: m.isClassic,
      })
      .returning({ id: meals.id });

    await db.insert(mealIngredients).values(
      m.ingredients.map((i) => ({
        mealId: inserted.id,
        genericName: i.name,
        quantity: i.quantity,
      }))
    );
    insertedCount++;
  }
  console.log(
    `Seeded ${insertedCount} new meals, refreshed ingredients on ${updatedIngredientsCount} existing meals, ` +
      `left ${skippedPricedCount} already-priced meals untouched.`
  );

  if (approve) {
    for (const user of await activeUsers()) {
      const added = await approveUnseenMeals(user.id);
      console.log(`Added ${added} meals ${user.name} hadn't swiped on to their queue (user ${user.id}).`);
    }
  } else {
    console.log("Skipped adding meals to anyone's queue (--no-approve).");
  }
  process.exit(0);
}

seed().catch((err) => {
  console.error(err);
  process.exit(1);
});
