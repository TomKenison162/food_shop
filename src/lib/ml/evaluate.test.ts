import { describe, expect, it } from "vitest";
import { macroF1, walkForwardEvaluate } from "./evaluate";

/** A trivial 1-feature vector so trainXGBoost has something to split on. */
const vec = (n: number): number[] => [n];

/**
 * The whole point of switching from accuracy to macro F1: a real user's
 * data lands around 80-90% negative (declines outnumber accepts, and the
 * offer mechanism manufactures 2 negatives per reply on top of that), so a
 * model that has learned nothing but "always say no" scores accuracy equal
 * to the majority-class rate — impossible to fail by that measure alone.
 * These tests exist to prove macro F1 doesn't have that blind spot.
 */
describe("macroF1", () => {
  it("scores a perfect classifier as 1", () => {
    const y = [1, 0, 1, 0, 1, 0];
    expect(macroF1(y, y)).toBeCloseTo(1, 10);
  });

  it("scores 'always predict the majority class' far below its own accuracy", () => {
    // 8 negative, 2 positive: accuracy of "always say no" is 80%, which
    // reads as a strong result in isolation. Macro F1 has to expose that
    // the model never once gets a positive right.
    const actual = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1];
    const alwaysNegative = new Array(10).fill(0);
    const accuracy = actual.filter((v, i) => v === alwaysNegative[i]).length / actual.length;
    const f1 = macroF1(actual, alwaysNegative);
    expect(accuracy).toBeCloseTo(0.8, 10);
    expect(f1).toBeLessThan(0.5);
    expect(f1).toBeLessThan(accuracy);
  });

  it("gives zero credit for a class with zero true positives, not NaN", () => {
    // tp=0 for the positive class here (nothing is ever predicted 1), which
    // would be a 0/0 precision without the explicit short-circuit.
    const actual = [1, 1, 0, 0];
    const predicted = [0, 0, 0, 0];
    expect(macroF1(actual, predicted)).not.toBeNaN();
    expect(macroF1(actual, predicted)).toBe(0.5 * 0 + 0.5 * (2 * (2 / 2) * (2 / 4)) / ((2 / 2) + (2 / 4)));
  });

  it("rewards a model that correctly identifies at least some of the minority class", () => {
    const actual = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1];
    const alwaysNegative = new Array(10).fill(0);
    const catchesOnePositive = [0, 0, 0, 0, 0, 0, 0, 0, 1, 0];
    expect(macroF1(actual, catchesOnePositive)).toBeGreaterThan(macroF1(actual, alwaysNegative));
  });

  it("treats both classes symmetrically", () => {
    // Relabelling which class is "positive" must not change the score.
    const actual = [1, 1, 0, 0, 0];
    const predicted = [1, 0, 0, 0, 1];
    const flipped = actual.map((v) => 1 - v);
    const flippedPredicted = predicted.map((v) => 1 - v);
    expect(macroF1(actual, predicted)).toBeCloseTo(macroF1(flipped, flippedPredicted), 10);
  });
});

describe("walkForwardEvaluate", () => {
  it("processes chronologically regardless of the input array's own order", async () => {
    // The whole point is "trained on the past only" — if that held by
    // accident of input order rather than by actually sorting on `dates`,
    // shuffling the arrays (keeping X/y/dates correspondence intact) would
    // change the result. It must not.
    const dates = ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05", "2026-01-06"];
    const y = [0, 1, 0, 1, 0, 1];
    const X = y.map((_, i) => vec(i));

    const sorted = await walkForwardEvaluate(X, y, dates);

    const shuffle = [3, 0, 5, 1, 4, 2];
    const shuffledResult = await walkForwardEvaluate(
      shuffle.map((i) => X[i]),
      shuffle.map((i) => y[i]),
      shuffle.map((i) => dates[i])
    );

    expect(shuffledResult.folds).toBe(sorted.folds);
    expect(shuffledResult.skippedEarly).toBe(sorted.skippedEarly);
    expect(shuffledResult.macroF1).toBeCloseTo(sorted.macroF1, 10);
  });

  it("skips evenings too early to have seen both classes yet, rather than guessing", async () => {
    // The first three rows are class 0, so days 1-3 have no positive in
    // their training history and must be skipped. Day 4 (the first actual
    // positive) is ALSO unevaluable: its training set is days 1-3, which is
    // still all class 0 — no classifier could plausibly have anticipated a
    // class it had never once seen. The first positive is never evaluable
    // by construction; only day 5, trained on days 1-4 (now both classes),
    // can be scored.
    const dates = ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04", "2026-01-05"];
    const y = [0, 0, 0, 1, 0];
    const X = y.map((_, i) => vec(i));

    const result = await walkForwardEvaluate(X, y, dates);
    expect(result.skippedEarly).toBe(4);
    expect(result.folds).toBe(1);
  });

  it("keeps a same-day offer group together across the train/test boundary", async () => {
    // Three rows share one date (an offer group: primary + two
    // alternatives). None of them may train on another row from that same
    // date — they must all land in the test block together, or all still be
    // in the future together. There is no way to observe the training set
    // directly from the return value, so this asserts the one externally
    // visible consequence: all same-date rows are evaluated in the same
    // pass, meaning the day either fully skips or fully counts, never a
    // partial 1-of-3 from a single date.
    const dates = ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-03", "2026-01-03"];
    const y = [0, 1, 1, 0, 0];
    const X = y.map((_, i) => vec(i));

    const result = await walkForwardEvaluate(X, y, dates);
    // Day 1 (index 0) can't be evaluated (no positive seen yet) -> skipped.
    // Day 2 (index 1) trains on day 1 only, one class -> skipped too.
    // Day 3 (all three same-date rows) trains on days 1+2, both classes present -> evaluated together.
    expect(result.skippedEarly).toBe(2);
    expect(result.folds).toBe(3);
  });
});
