export type ModelMethod = "naive" | "movingAverage" | "linear";
export type ModelScore = {
  method: ModelMethod;
  window: number | null;
  mae: number;
  folds: number;
  comparisons: number;
};
export function fitSeries(values: number[], horizon: number): {
  best: ModelScore;
  scores: ModelScore[];
  projected: number[];
};
