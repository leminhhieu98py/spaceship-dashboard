import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { checkHistory, summarizeForecast, type ForecastSelection, type MonthValue } from "../core/forecast";
import { type fitSeries } from "../core/forecast-model.mjs";

export async function fitInWorker(history: MonthValue[], selection: ForecastSelection, signal?: AbortSignal) {
  signal?.throwIfAborted();
  const insufficient = checkHistory(history, selection);
  if (insufficient) return insufficient;
  const file = join(process.cwd(), "src/server/forecast-worker.mjs");
  const worker = new Worker(file, {
    env: {},
    resourceLimits: { maxOldGenerationSizeMb: 32, maxYoungGenerationSizeMb: 8, stackSizeMb: 2 },
  });
  const deadline = AbortSignal.timeout(3_000);
  const execution = signal ? AbortSignal.any([signal, deadline]) : deadline;
  let aborted: (() => void) | undefined;
  try {
    const model = await new Promise<ReturnType<typeof fitSeries>>((resolve, reject) => {
      aborted = () => reject(execution.reason);
      execution.addEventListener("abort", aborted, { once: true });
      execution.throwIfAborted();
      worker.once("message", resolve);
      worker.once("error", reject);
      worker.once("exit", () => reject(new Error("The forecasting worker ended without a result.")));
      worker.postMessage({ values: history.map(({ units }) => units), horizon: selection.horizon });
    });
    return summarizeForecast(history, selection, model);
  } finally {
    if (aborted) execution.removeEventListener("abort", aborted);
    await worker.terminate();
  }
}
