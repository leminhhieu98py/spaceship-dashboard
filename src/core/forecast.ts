import { z } from "zod";
import { monthStart, shiftDay, shiftMonth } from "./analytics";
import { fitSeries, type ModelMethod, type ModelScore } from "./forecast-model.mjs";
import type { Coverage, Order } from "./orders";

const selection = z.string().trim().min(1).max(120).nullable().default(null);
export const forecastSchema = z.object({
  horizon: z.number().int().min(1).max(12),
  sku: selection, category: selection, region: selection, carrier: selection, warehouse: selection,
}).strict();
export type ForecastInput = z.input<typeof forecastSchema>;
export type ForecastSelection = z.output<typeof forecastSchema>;
export type MonthValue = { month: string; units: number };

export const MIN_COMPLETE_MONTHS = 9;
export const MIN_ACTIVE_MONTHS = 6;
export const methodLabels: Record<ModelMethod, string> = { naive: "Last observed month", movingAverage: "Moving average", linear: "Linear trend" };

export type Forecast = {
  kind: "forecast";
  input: ForecastSelection;
  method: ModelMethod;
  window: number | null;
  history: MonthValue[];
  values: MonthValue[];
  scores: ModelScore[];
  planningUnits: number;
  note: string;
} | {
  kind: "insufficient";
  input: ForecastSelection;
  history: MonthValue[];
  activeMonths: number;
  message: string;
};

export function forecastMonths(coverage: Coverage) {
  const first = monthStart(coverage.firstOrder);
  const firstComplete = coverage.firstOrder === first ? first : shiftMonth(first, 1);
  const asOf = coverage.orderAsOf ?? coverage.lastOrder;
  const asOfMonth = monthStart(asOf);
  const currentMonthEnd = shiftDay(shiftMonth(asOfMonth, 1), -1);
  const last = asOf === currentMonthEnd ? asOfMonth : shiftMonth(asOfMonth, -1);
  const from = firstComplete > shiftMonth(last, -35) ? firstComplete : shiftMonth(last, -35);
  return { from, through: shiftDay(shiftMonth(last, 1), -1), last };
}

export function buildHistory(totals: ReadonlyMap<string, number>, coverage: Coverage): MonthValue[] {
  const { from, last } = forecastMonths(coverage);
  const months: MonthValue[] = [];
  for (let date = from; date <= last; date = shiftMonth(date, 1)) {
    const month = date.slice(0, 7);
    months.push({ month, units: totals.get(month) ?? 0 });
  }
  return months;
}

export function summarizeForecast(
  history: MonthValue[],
  input: ForecastSelection,
  fit: ReturnType<typeof fitSeries>,
): Forecast {
  const lastMonth = history.at(-1)!.month;
  const values = fit.projected.map((units, index) => ({ month: shiftMonth(`${lastMonth}-01`, index + 1).slice(0, 7), units }));
  return {
    kind: "forecast", input, method: fit.best.method, window: fit.best.window, history, values, scores: fit.scores,
    planningUnits: Math.ceil(values.reduce((total, point) => total + point.units, 0)),
    note: "Planning units cover predicted demand over this horizon. Replenishment requires on-hand stock, inbound quantities, lead time, and a service target.",
  };
}

export function checkHistory(history: MonthValue[], input: ForecastSelection): Extract<Forecast, { kind: "insufficient" }> | undefined {
  const activeMonths = history.filter(({ units }) => units > 0).length;
  if (history.length >= MIN_COMPLETE_MONTHS && activeMonths >= MIN_ACTIVE_MONTHS) return;
  return {
    kind: "insufficient", input, history, activeMonths,
    message: `Insufficient history: ${activeMonths} active months across ${history.length} complete months. Try a product category or remove a narrow filter.`,
  };
}

export function collectDemand(orders: readonly Order[], input: ForecastSelection, coverage: Coverage) {
  const { from, through } = forecastMonths(coverage);
  const totals = new Map<string, number>();
  const dimensions = ["sku", "category", "region", "carrier", "warehouse"] as const;
  for (const order of orders) {
    if (order.status === "canceled" || order.orderDate < from || order.orderDate > through) continue;
    if (dimensions.some((dimension) => input[dimension] && input[dimension].toLowerCase() !== order[dimension].toLowerCase())) continue;
    const month = order.orderDate.slice(0, 7);
    totals.set(month, (totals.get(month) ?? 0) + order.quantity);
  }
  return buildHistory(totals, coverage);
}

export function fitForecast(orders: readonly Order[], request: ForecastInput, coverage: Coverage): Forecast {
  const input = forecastSchema.parse(request);
  const history = collectDemand(orders, input, coverage);
  return checkHistory(history, input) ?? summarizeForecast(history, input, fitSeries(history.map(({ units }) => units), input.horizon));
}
