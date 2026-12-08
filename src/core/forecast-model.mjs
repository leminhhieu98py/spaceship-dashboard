const average = (values) => values.reduce((total, value) => total + value, 0) / values.length;

function predict(values, method, window, step) {
  if (method === "naive") return values.at(-1);
  if (method === "movingAverage") return average(values.slice(-window));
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

export function fitSeries(values, horizon) {
  const candidates = [
    { method: "naive", window: 1 },
    { method: "movingAverage", window: 3 },
    { method: "movingAverage", window: 6 },
    { method: "linear", window: null },
  ];
  const scores = candidates.map(({ method, window }) => {
    const errors = [];
    let folds = 0;
    for (let index = Math.max(6, values.length - 12); index < values.length; index++) {
      const training = values.slice(0, index);
      folds++;
      for (let step = 1; step <= Math.min(horizon, values.length - index); step++) {
        errors.push(Math.abs(values[index + step - 1] - predict(training, method, window, step)));
      }
    }
    return { method, window, mae: average(errors), folds, comparisons: errors.length };
  }).sort((left, right) => left.mae - right.mae);
  const best = scores[0];
  return {
    best,
    scores,
    projected: Array.from({ length: horizon }, (_, i) => Math.round(predict(values, best.method, best.window, i + 1) * 100) / 100),
  };
}
