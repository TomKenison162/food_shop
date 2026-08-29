import { trainXGBoost, scoreWithXGBoost } from "./xgboostModel";

export interface Evaluation {
  /** Leave-one-out accuracy of the model. Kept for display — see macroF1 for what actually gates. */
  accuracy: number;
  /** Accuracy of always predicting the majority class. */
  baselineAccuracy: number;
  /** Leave-one-out macro F1 — the average of F1 on each class, unweighted by how common it is. */
  macroF1: number;
  /** Macro F1 of always predicting the majority class — the real bar to beat. */
  baselineMacroF1: number;
  /** True when the model is meaningfully better than the baseline, by macro F1. */
  beatsBaseline: boolean;
  folds: number;
}

/** Must beat the majority-class baseline by this much to be worth using. */
const REQUIRED_MARGIN = 0.05;

/**
 * F1 for one class, averaged unweighted across both classes (macro, not
 * weighted-by-support). tp===0 short-circuits to 0 rather than computing
 * 0/0 — a class the model never once identifies correctly scores zero
 * regardless of how that zero arose.
 */
export function macroF1(actual: number[], predicted: number[]): number {
  const f1For = (positiveClass: number): number => {
    let tp = 0, fp = 0, fn = 0;
    for (let i = 0; i < actual.length; i++) {
      const isActual = actual[i] === positiveClass;
      const isPredicted = predicted[i] === positiveClass;
      if (isActual && isPredicted) tp++;
      else if (!isActual && isPredicted) fp++;
      else if (isActual && !isPredicted) fn++;
    }
    if (tp === 0) return 0;
    const precision = tp / (tp + fp);
    const recall = tp / (tp + fn);
    return (2 * precision * recall) / (precision + recall);
  };
  return (f1For(1) + f1For(0)) / 2;
}

/**
 * Leave-one-out cross-validation, gated on macro F1 rather than accuracy.
 *
 * With a personal dataset this small, a single train/test split would be
 * dominated by which handful of days landed in the test set, so every
 * example gets to be the test set exactly once. It's affordable precisely
 * because the data is tiny.
 *
 * Accuracy alone is the wrong test here: the offer mechanism manufactures 2
 * negatives for every 1 positive on top of genuine declines outnumbering
 * accepts, so a real user's data lands around 80-90% negative. A model that
 * has simply learned to always predict "decline" scores *exactly* baseline
 * accuracy — impossible to fail — while never once correctly identifying an
 * accepted meal. Macro F1 catches that: a class the model never gets right
 * scores zero on that class's F1 regardless of how good the other class
 * looks, so "always predict majority" scores far below its own accuracy
 * (its recall on the minority class is 0), and any model that actually
 * beats it has demonstrably learned something about the minority class,
 * not just echoed the base rate.
 */
export async function leaveOneOutEvaluate(X: number[][], y: number[]): Promise<Evaluation> {
  const n = X.length;
  const positives = y.filter((v) => v === 1).length;
  const baselineAccuracy = Math.max(positives, n - positives) / n;
  const majorityClass = positives >= n - positives ? 1 : 0;

  let correct = 0;
  const predictions: number[] = [];
  for (let i = 0; i < n; i++) {
    const trainX = X.filter((_, j) => j !== i);
    const trainY = y.filter((_, j) => j !== i);

    // A fold with only one class can't train a useful classifier; fall back
    // to predicting that class, which is what the model would learn anyway.
    if (new Set(trainY).size < 2) {
      const predicted = trainY[0];
      predictions.push(predicted);
      if (predicted === y[i]) correct++;
      continue;
    }

    const model = await trainXGBoost(trainX, trainY);
    const [p] = await scoreWithXGBoost(model, [X[i]]);
    const predicted = p >= 0.5 ? 1 : 0;
    predictions.push(predicted);
    if (predicted === y[i]) correct++;
  }

  const accuracy = correct / n;
  const modelF1 = macroF1(y, predictions);
  const baselineF1 = macroF1(y, new Array(n).fill(majorityClass));

  return {
    accuracy,
    baselineAccuracy,
    macroF1: modelF1,
    baselineMacroF1: baselineF1,
    beatsBaseline: modelF1 >= baselineF1 + REQUIRED_MARGIN,
    folds: n,
  };
}

export interface WalkForwardEvaluation extends Evaluation {
  /** Evenings too early to have both classes in their training history yet, skipped rather than guessed at. */
  skippedEarly: number;
}

/**
 * Evaluates in calendar order: each evening is predicted using only a model
 * trained on evenings strictly before it, never after — the same
 * information the live model actually has when it runs for real.
 *
 * Leave-one-out doesn't have this property. It trains each fold on every
 * *other* example regardless of date, so a fold for an early evening gets to
 * train on replies from weeks later. That's not how retraining ever works in
 * production (today's email only ever sees the past), and it's generous in
 * a specific way: taste can drift, and LOO would credit a model with
 * "predicting" an early evening using a pattern that only existed later.
 * Walk-forward can't do that, so it's the more honest simulation of the
 * real thing, at the cost of every early evening being predicted from a
 * much smaller training set than it will eventually have.
 *
 * Rows sharing a servedDate move together as one block, train and test:
 * splitting a single evening's offer group across the boundary would let a
 * sibling row from the exact same context leak into training for another
 * row from that same night, which isn't a temporal violation but is still
 * training on part of the answer.
 */
export async function walkForwardEvaluate(
  X: number[][],
  y: number[],
  dates: string[]
): Promise<WalkForwardEvaluation> {
  const order = X.map((_, i) => i).sort((a, b) => (dates[a] < dates[b] ? -1 : dates[a] > dates[b] ? 1 : 0));

  const actuals: number[] = [];
  const predictions: number[] = [];
  const baselinePredictions: number[] = [];
  let skippedEarly = 0;
  let i = 0;

  while (i < order.length) {
    // Every row sharing today's date is tested together, as one block.
    let j = i;
    while (j < order.length && dates[order[j]] === dates[order[i]]) j++;
    const testIdxs = order.slice(i, j);

    const trainIdxs = order.slice(0, i);
    const trainY = trainIdxs.map((idx) => y[idx]);

    if (new Set(trainY).size < 2) {
      // Not enough history yet to have seen both classes at all — too early
      // in the timeline to evaluate honestly, so this block is skipped
      // rather than credited to either the model or the baseline.
      skippedEarly += testIdxs.length;
      i = j;
      continue;
    }

    const trainX = trainIdxs.map((idx) => X[idx]);
    const model = await trainXGBoost(trainX, trainY);
    const probs = await scoreWithXGBoost(model, testIdxs.map((idx) => X[idx]));

    // Causal baseline: the majority class among training data seen so far,
    // not the dataset's eventual global majority — the live app could never
    // have known the global majority in advance either.
    const positivesSoFar = trainY.filter((v) => v === 1).length;
    const baselineClass = positivesSoFar >= trainY.length - positivesSoFar ? 1 : 0;

    for (let k = 0; k < testIdxs.length; k++) {
      actuals.push(y[testIdxs[k]]);
      predictions.push(probs[k] >= 0.5 ? 1 : 0);
      baselinePredictions.push(baselineClass);
    }
    i = j;
  }

  const modelF1 = macroF1(actuals, predictions);
  const baselineF1 = macroF1(actuals, baselinePredictions);
  const correct = predictions.filter((p, idx) => p === actuals[idx]).length;
  const baselineCorrect = baselinePredictions.filter((p, idx) => p === actuals[idx]).length;

  return {
    accuracy: actuals.length > 0 ? correct / actuals.length : 0,
    baselineAccuracy: actuals.length > 0 ? baselineCorrect / actuals.length : 0,
    macroF1: modelF1,
    baselineMacroF1: baselineF1,
    beatsBaseline: modelF1 >= baselineF1 + REQUIRED_MARGIN,
    folds: actuals.length,
    skippedEarly,
  };
}
