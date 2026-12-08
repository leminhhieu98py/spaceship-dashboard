export type ModelMethod = "naive" | "movingAverage" | "linear" | "exponential" | "holt";
export type ModelScore = {
  method: ModelMethod;
  window: number | null;
  alpha: number | null;
  beta: number | null;
  mae: number;
  rmse: number;
  folds: number;
  comparisons: number;
};
export function fitSeries(values: number[], horizon: number): {
  best: ModelScore;
  scores: ModelScore[];
  projected: number[];
};
