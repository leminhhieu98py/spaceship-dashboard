import { z } from "zod";
import { calendarDate, statuses, type Coverage, type Order } from "./orders";

export const metricNames = ["orders", "delivered", "delayed", "onTimeRate", "delayRate", "averageDays", "quantity", "orderValue", "averageOrderValue", "promotionOrders", "promotionShare"] as const;
export const groupNames = ["none", "day", "week", "month", "carrier", "destination", "origin", "status", "category", "warehouse", "region", "sku", "client"] as const;
export const dateFields = ["orderDate", "deliveryDate"] as const;
export const rankingDirections = ["desc", "asc"] as const;
export const filterNames = ["carrier", "region", "category", "sku", "warehouse", "status", "destination", "origin", "client"] as const;
export const chartRequests = ["auto", "bar", "line", "donut", "table"] as const;
export const MAX_QUERY_DAYS = 1_096;
export const MAX_GROUPS = 60;
/** Below this many completed orders a rate is reported as a small sample. */
export const RELIABLE_SAMPLE = 20;
export type Metric = (typeof metricNames)[number];
export type Group = (typeof groupNames)[number];
export type Chart = "metric" | "line" | "column" | "hbar" | "donut" | "table";
export type Filter = (typeof filterNames)[number];
export type ChartRequest = (typeof chartRequests)[number];
export const timeGroups = ["day", "week", "month"] as const;
export const isTimeGroup = (group: Group) => (timeGroups as readonly string[]).includes(group);
type Dimension = Exclude<Group, "none" | "day" | "week" | "month">;
export const dimensionFields: Record<Dimension, keyof Order> = {
  carrier: "carrier", destination: "destination", origin: "origin", status: "status", category: "category",
  warehouse: "warehouse", region: "region", sku: "sku", client: "clientId",
};
export const filterFields: Record<Filter, keyof Order> = {
  carrier: "carrier", region: "region", category: "category", sku: "sku", warehouse: "warehouse",
  status: "status", destination: "destination", origin: "origin", client: "clientId",
};
/** `partial` marks a time bucket that extends past the query range, so it only counts days inside the range. */
export type QueryRow = { label: string; value: number | null; numerator: number; denominator: number | null; partial?: true };
export type Kpis = {
  orders: number;
  delivered: number;
  delayed: number;
  completed: number;
  onTimeRate: number | null;
  averageDays: number | null;
  exceptions: number;
};

const filter = z.string().trim().min(1).max(120).nullable().default(null);
export const querySchema = z.object({
  start: calendarDate,
  end: calendarDate,
  dateField: z.enum(dateFields).default("orderDate"),
  metric: z.enum(metricNames).default("orders"),
  group: z.enum(groupNames).default("none"),
  ranking: z.enum(rankingDirections).default("desc"),
  carrier: filter, region: filter, category: filter, sku: filter, warehouse: filter,
  status: z.enum(statuses).nullable().default(null), destination: filter, origin: filter, client: filter,
  limit: z.number().int().min(1).max(MAX_GROUPS).nullable().default(null),
  minSample: z.number().int().min(1).max(1_000_000).nullable().default(null),
  chart: z.enum(chartRequests).default("auto"),
}).strict().refine(({ start, end }) => start <= end && daysBetween(start, end) < MAX_QUERY_DAYS, {
  message: "Use an ordered date range of up to three years.",
});
export type Query = z.output<typeof querySchema>;
export type CoverageStatus = "full" | "partial" | "outside";

export const metricLabels: Record<Metric, string> = {
  orders: "Total orders", delivered: "Delivered on time", delayed: "Delivered late",
  onTimeRate: "On-time delivery rate", delayRate: "Delay rate", averageDays: "Average delivery time",
  quantity: "Units ordered",
  orderValue: "Recorded order value",
  averageOrderValue: "Average recorded order value",
  promotionOrders: "Promotional orders",
  promotionShare: "Promotion share",
};
export const metricDefinitions: Record<Metric, string> = {
  orders: "Distinct orders from the normalized dataset in the selected scope.",
  delivered: "Completed orders marked delivered with a delivery date. The source status is used as the on-time proxy.",
  delayed: "Completed orders marked delayed with a delivery date. The source contains no promised date.",
  onTimeRate: "Orders marked delivered divided by completed orders marked delivered or delayed, with a delivery date.",
  delayRate: "Orders marked delayed divided by completed orders marked delivered or delayed, with a delivery date.",
  averageDays: "Average calendar days from order to delivery across completed orders, including late deliveries.",
  quantity: "Units ordered in the scope, excluding canceled orders.",
  orderValue: "Sum of recorded order values in USD for non-canceled orders with a known value. Recognized revenue and profit are separate measures.",
  averageOrderValue: "Recorded order value divided by the number of non-canceled orders with a known USD value.",
  promotionOrders: "Non-canceled orders explicitly marked promotional. Unknown flags are excluded.",
  promotionShare: "Promotional orders divided by non-canceled orders with a known promotion flag.",
};

export const currencyMetrics = ["orderValue", "averageOrderValue"] as const;
export const percentageMetrics = ["onTimeRate", "delayRate", "promotionShare"] as const;
export const isCurrency = (metric: Metric) => currencyMetrics.some((name) => name === metric);
export const isPercentage = (metric: Metric) => percentageMetrics.some((name) => name === metric);

export const DAY_MS = 86_400_000;
export const daysBetween = (start: string, end: string) => Math.round((Date.parse(end) - Date.parse(start)) / DAY_MS);
export const shiftDay = (value: string, days: number) => new Date(Date.parse(value) + days * DAY_MS).toISOString().slice(0, 10);
export const monthStart = (value: string) => `${value.slice(0, 7)}-01`;
export function shiftMonth(value: string, months: number) {
  const date = new Date(monthStart(value));
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}
export function weekStart(value: string) {
  return shiftDay(value, -((new Date(value).getUTCDay() + 6) % 7));
}

export function defaultQuery(coverage: Coverage): Query {
  const end = coverage.orderAsOf ?? coverage.asOf;
  const cap = shiftMonth(end, -35);
  return querySchema.parse({ start: coverage.firstOrder > cap ? coverage.firstOrder : cap, end });
}

export function chooseChart(group: Group, metric: Metric): Chart {
  if (group === "none") return "metric";
  if (group === "status" && metric === "orders") return "donut";
  if (isTimeGroup(group)) return ["delayed", "delivered", "quantity", "promotionOrders"].includes(metric) ? "column" : "line";
  return "hbar";
}

const additiveMetrics: readonly Metric[] = ["orders", "delivered", "delayed", "quantity", "orderValue", "promotionOrders"];
export function resolveChart(query: Query, rowCount: number): { chart: Chart; chartNote: string | null } {
  const chart = chooseChart(query.group, query.metric);
  const shape = chart === "hbar" || chart === "column" ? "bars" : chart === "line" ? "a line" : "a " + chart;
  if (query.chart === "auto" || query.group === "none") return { chart, chartNote: null };
  const time = isTimeGroup(query.group);
  if (query.chart === "table") return { chart: "table", chartNote: null };
  if (query.chart === "bar") return { chart: time ? "column" : "hbar", chartNote: null };
  if (query.chart === "line") return time ? { chart: "line", chartNote: null }
    : { chart, chartNote: "A line chart needs a time dimension, so this result is shown as " + shape + "." };
  if (!time && additiveMetrics.includes(query.metric) && rowCount <= 8) return { chart: "donut", chartNote: null };
  return { chart, chartNote: "A pie chart does not suit this result (it needs additive values across at most 8 categories), so it is shown as " + shape + "." };
}

export function labelFor(order: Order, query: Query, date: string) {
  if (query.group === "none") return "Total";
  if (query.group === "month") return date.slice(0, 7);
  if (query.group === "week") return weekStart(date);
  if (query.group === "day") return date;
  return String(order[dimensionFields[query.group]]);
}

export function matches(order: Order, query: Query) {
  const date = order[query.dateField];
  return date && date >= query.start && date <= query.end
    && filterNames.every((name) => !query[name] || query[name].toLowerCase() === String(order[filterFields[name]]).toLowerCase());
}

export type Totals = {
  orders: number;
  delivered: number;
  delayed: number;
  duration: number;
  exceptions: number;
  quantity: number;
  orderValueCents: number;
  valuedOrders: number;
  promotionOrders: number;
  promotionKnown: number;
};
export const emptyTotals = (): Totals => ({
  orders: 0, delivered: 0, delayed: 0, duration: 0, exceptions: 0, quantity: 0,
  orderValueCents: 0, valuedOrders: 0, promotionOrders: 0, promotionKnown: 0,
});
export function accumulate(total: Totals, order: Order) {
  total.orders++;
  if (order.status !== "canceled") {
    total.quantity += order.quantity;
    if (order.orderValueUsd !== null) {
      total.valuedOrders++;
      total.orderValueCents += Math.round(order.orderValueUsd * 100);
    }
    if (order.isPromotion !== null) {
      total.promotionKnown++;
      if (order.isPromotion) total.promotionOrders++;
    }
  }
  if (order.status === "exception") total.exceptions++;
  if (order.deliveryDate && (order.status === "delivered" || order.status === "delayed")) {
    if (order.status === "delivered") total.delivered++;
    else total.delayed++;
    total.duration += daysBetween(order.orderDate, order.deliveryDate);
  }
}

export function toKpis(total: Totals): Kpis {
  const completed = total.delivered + total.delayed;
  return {
    orders: total.orders,
    delivered: total.delivered,
    delayed: total.delayed,
    completed,
    onTimeRate: completed ? total.delivered / completed : null,
    averageDays: completed ? total.duration / completed : null,
    exceptions: total.exceptions,
  };
}

export function toRow(label: string, metric: Metric, total: Totals): QueryRow {
  const completed = total.delivered + total.delayed;
  if (metric === "orderValue" || metric === "averageOrderValue") {
    const usd = total.orderValueCents / 100;
    const value = total.valuedOrders ? (metric === "orderValue" ? usd : usd / total.valuedOrders) : null;
    return { label, value, numerator: usd, denominator: total.valuedOrders };
  }
  if (metric === "promotionOrders" || metric === "promotionShare") {
    const value = total.promotionKnown ? (metric === "promotionOrders" ? total.promotionOrders : total.promotionOrders / total.promotionKnown) : null;
    return { label, value, numerator: total.promotionOrders, denominator: total.promotionKnown };
  }
  const ratio = metric === "onTimeRate" || metric === "delayRate" || metric === "averageDays";
  const numerator = metric === "onTimeRate" ? total.delivered : metric === "delayRate" ? total.delayed : metric === "averageDays" ? total.duration : total[metric];
  return { label, value: ratio ? (completed ? numerator / completed : null) : numerator, numerator, denominator: ratio ? completed : null };
}

export const sampleSize = (row: QueryRow) => row.denominator ?? row.numerator;

function bucketExceeds(query: Query, label: string) {
  if (query.group === "week") return label < query.start || shiftDay(label, 6) > query.end;
  if (query.group === "month") return `${label}-01` < query.start || shiftDay(shiftMonth(`${label}-01`, 1), -1) > query.end;
  return false;
}

export function queryCoverage(query: Query, coverage?: Coverage): CoverageStatus {
  if (!coverage) return "full";
  // A delivery cannot precede its order, so delivery-date coverage starts at the first order date.
  const first = coverage.firstOrder || null;
  const through = query.dateField === "deliveryDate" ? coverage.asOf : coverage.orderAsOf ?? coverage.asOf;
  if (!first || query.start > through || query.end < first) return "outside";
  return query.start < first || query.end > through ? "partial" : "full";
}

export function seriesLabels(query: Query): string[] | undefined {
  if (query.group === "day" && daysBetween(query.start, query.end) <= MAX_GROUPS - 1) {
    return Array.from({ length: daysBetween(query.start, query.end) + 1 }, (_, i) => shiftDay(query.start, i));
  }
  if (query.group === "week" && daysBetween(weekStart(query.start), weekStart(query.end)) <= (MAX_GROUPS - 1) * 7) {
    const first = weekStart(query.start);
    return Array.from({ length: Math.floor(daysBetween(first, query.end) / 7) + 1 }, (_, i) => shiftDay(first, i * 7));
  }
  if (query.group === "month") {
    const labels: string[] = [];
    for (let date = monthStart(query.start); date <= query.end; date = shiftMonth(date, 1)) labels.push(date.slice(0, 7));
    return labels;
  }
}

export function finishAnalysis(query: Query, entries: [string, Totals][], coverage?: Coverage, priorCount = entries.length) {
  const state = queryCoverage(query, coverage);
  const groups = new Map(entries);
  const labels = seriesLabels(query);
  if (state === "full" && labels) {
    for (const label of labels) if (!groups.has(label)) groups.set(label, emptyTotals());
  }
  if (state !== "outside" && query.group === "none" && !groups.size) groups.set("Total", emptyTotals());
  const time = isTimeGroup(query.group);
  let rows = state === "outside" ? [] : Array.from(groups, ([label, group]) => toRow(label, query.metric, group));
  if (query.minSample && !time && query.group !== "none") rows = rows.filter((row) => sampleSize(row) >= query.minSample!);
  if (time) rows.sort((a, b) => a.label.localeCompare(b.label));
  else rows.sort((a, b) => {
    if (a.value === null && b.value !== null) return 1;
    if (b.value === null && a.value !== null) return -1;
    const direction = query.ranking === "asc" ? 1 : -1;
    return direction * ((a.value ?? 0) - (b.value ?? 0)) || a.label.localeCompare(b.label);
  });
  const cap = Math.min(!time && query.limit ? query.limit : MAX_GROUPS, MAX_GROUPS);
  const shown = rows.slice(0, cap).map((row) => bucketExceeds(query, row.label) ? { ...row, partial: true as const } : row);
  return {
    query, coverage: state, rows: shown, ...resolveChart(query, shown.length),
    truncated: Math.max(priorCount, rows.length) > MAX_GROUPS, definition: metricDefinitions[query.metric],
  };
}
/** `cached` is set by the result cache when the analysis was reused rather than recomputed. */
export type Analysis = ReturnType<typeof finishAnalysis> & { cached?: true };

export function analyze(orders: readonly Order[], query: Query, coverage?: Coverage): Analysis {
  const groups = new Map<string, Totals>();
  if (queryCoverage(query, coverage) !== "outside") {
    for (const order of orders) {
      if (!matches(order, query)) continue;
      const label = labelFor(order, query, order[query.dateField]!);
      const group = groups.get(label) ?? emptyTotals();
      accumulate(group, order);
      groups.set(label, group);
    }
  }
  return finishAnalysis(query, [...groups], coverage);
}

/** On-time vs late by delivery month: numerator = on time, denominator - numerator = late. */
export const performanceQuery = { metric: "onTimeRate", group: "month", dateField: "deliveryDate", limit: null, minSample: null, chart: "auto" } as const;

export function overview(orders: readonly Order[], query: Query, coverage?: Coverage) {
  const total = emptyTotals();
  for (const order of orders) if (matches(order, query)) accumulate(total, order);
  return {
    kpis: toKpis(total),
    volume: analyze(orders, { ...query, metric: "orders", group: "month" }, coverage).rows,
    carriers: analyze(orders, { ...query, metric: "delayRate", group: "carrier" }, coverage).rows,
    breakdown: analyze(orders, { ...query, metric: "orders", group: "status" }, coverage).rows,
    performance: analyze(orders, { ...query, ...performanceQuery }, coverage).rows,
    scope: query,
    coverage: queryCoverage(query, coverage),
  };
}
export type Overview = ReturnType<typeof overview>;
