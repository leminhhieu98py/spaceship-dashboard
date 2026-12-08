const average = (values) => values.reduce((total, value) => total + value, 0) / values.length;
const grid = (step) => Array.from({ length: Math.round(0.8 / step) + 1 }, (_, i) => Math.round((0.1 + i * step) * 100) / 100);

function smooth(values, alpha, beta) {
  let level = values[0];
  let trend = beta === null || values.length < 2 ? 0 : values[1] - values[0];
  for (let i = 1; i < values.length; i++) {
    const previous = level;
    level = alpha * values[i] + (1 - alpha) * (level + trend);
    if (beta !== null) trend = beta * (level - previous) + (1 - beta) * trend;
  }
  return { level, trend };
}

function predict(values, { method, window, alpha, beta }, step) {
  if (method === "naive") return values.at(-1);
  if (method === "movingAverage") return average(values.slice(-window));
  if (method === "exponential") return smooth(values, alpha, null).level;
  if (method === "holt") {
    const { level, trend } = smooth(values, alpha, beta);
    return Math.max(0, level + step * trend);
  }
  const yMean = average(values);
  const xMean = (values.length - 1) / 2;
  let covariance = 0;
  let variance = 0;
  for (const [i, value] of values.entries()) {
    covariance += (i - xMean) * (value - yMean);
    variance += (i - xMean) ** 2;
  }
  return Math.max(0, yMean + (variance ? covariance / variance : 0) * (values.length - 1 + step - xMean));
}

/** Rolling-origin backtest: fit on months before `index`, score the next `horizon` months only. */
function backtest(values, horizon, candidate) {
  const errors = [];
  let folds = 0;
  for (let index = Math.max(6, values.length - 12); index < values.length; index++) {
    const training = values.slice(0, index);
    folds++;
    for (let step = 1; step <= Math.min(horizon, values.length - index); step++) {
      errors.push(values[index + step - 1] - predict(training, candidate, step));
    }
  }
  return {
    ...candidate,
    mae: average(errors.map(Math.abs)),
    rmse: Math.sqrt(average(errors.map((error) => error * error))),
    folds,
    comparisons: errors.length,
  };
}

const best = (scores) => scores.reduce((winner, score) => score.mae < winner.mae ? score : winner);

export function fitSeries(values, horizon) {
  const base = { window: null, alpha: null, beta: null };
  // Smoothing parameters are chosen by the same backtest, so the selection never sees held-out months.
  const exponential = best(grid(0.1).map((alpha) => backtest(values, horizon, { ...base, method: "exponential", alpha })));
  const holt = best(grid(0.2).flatMap((alpha) => grid(0.2).map((beta) => backtest(values, horizon, { ...base, method: "holt", alpha, beta }))));
  const scores = [
    backtest(values, horizon, { ...base, method: "naive", window: 1 }),
    backtest(values, horizon, { ...base, method: "movingAverage", window: 3 }),
    backtest(values, horizon, { ...base, method: "movingAverage", window: 6 }),
    backtest(values, horizon, { ...base, method: "linear" }),
    exponential,
    holt,
  ].sort((left, right) => left.mae - right.mae);
  const winner = scores[0];
  return {
    best: winner,
    scores,
    projected: Array.from({ length: horizon }, (_, i) => Math.round(predict(values, winner, i + 1) * 100) / 100),
  };
}
