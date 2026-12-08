import { parentPort } from "node:worker_threads";
import { fitSeries } from "../core/forecast-model.mjs";

parentPort.once("message", ({ values, horizon }) => {
  if (!Array.isArray(values) || values.length < 9 || values.length > 36 ||
      !values.every((value) => Number.isFinite(value) && value >= 0) ||
      !Number.isInteger(horizon) || horizon < 1 || horizon > 12) {
    throw new Error("Invalid fitting input.");
  }
  parentPort.postMessage(fitSeries(values, horizon));
});
