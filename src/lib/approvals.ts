/**
 * Catalogue meals a person has never made a decision about: not in their
 * approved queue, and not swiped left. Order follows `catalogueIds`.
 *
 * Kept free of database imports so it can be tested on its own; the query
 * side is approveUnseenMeals in users.ts.
 */
export function unseenMealIds(catalogueIds: number[], approvedIds: number[], rejectedIds: number[]): number[] {
  const decided = new Set([...approvedIds, ...rejectedIds]);
  return [...new Set(catalogueIds)].filter((id) => !decided.has(id));
}
