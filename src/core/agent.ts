import { z } from "zod";
import {
  dateFields, groupNames, metricNames, rankingDirections, daysBetween, MAX_GROUPS, monthStart, shiftDay, shiftMonth, querySchema, metricLabels, isCurrency, isPercentage,
  type Analysis, type Query,
} from "./analytics";
import { type Forecast, type ForecastInput } from "./forecast";
import { calendarDate, type Coverage } from "./orders";
import { toolNames } from "./skills";

const planLabel = z.string().trim().min(1).max(120).nullable();
export const agentPlanSchema = z.object({
  tool: z.enum(toolNames),
  metric: z.enum(metricNames).nullable(),
  group: z.enum(groupNames).nullable(),
  ranking: z.enum(rankingDirections).nullable(),
  dateField: z.enum(dateFields).nullable(),
  start: calendarDate.nullable(),
  end: calendarDate.nullable(),
  carrier: planLabel,
  region: planLabel,
  category: planLabel,
  sku: planLabel,
  warehouse: planLabel,
  horizon: z.number().int().min(1).max(12).nullable(),
  mode: z.enum(["query", "changeFilters", "comparePrevious", "explainMetric", "reset"]),
}).strict();
export type AgentPlan = z.infer<typeof agentPlanSchema>;

export const memorySchema = z.object({ query: querySchema }).strict();
export type Memory = z.infer<typeof memorySchema>;
type Catalog = Partial<Record<"carrier" | "region" | "category" | "warehouse", string[]>>;
export type AgentContext = {
  scope: Query;
  coverage: Coverage;
  catalog?: Catalog;
  memory?: Memory;
  provider?: (request: { question: string; scope: Query; coverage: Coverage; memory?: Memory }) => Promise<unknown>;
  analytical: (query: Query) => Promise<Analysis>;
  forecast: (input: ForecastInput) => Promise<Forecast>;
};

export type AgentResult =
  | { kind: "analytics"; result: Analysis; comparison?: Analysis; answer: string; memory: Memory; suggestions: string[] }
  | { kind: "forecast"; result: Forecast; memory: Memory; suggestions: string[] }
  | { kind: "report"; title: string; body: string; evidence: Analysis[]; memory: Memory; suggestions: string[] }
  | { kind: "clarify" | "unavailable"; message: string; suggestions: string[] };

const carriers = ["FedEx", "UPS", "DHL", "USPS", "OnTrac", "LaserShip", "Royal Mail", "DPD", "GLS"];
const categories = ["CRAYON", "STICKER", "MARKER", "BRUSH", "PAINT", "PENCIL", "PAPER", "BOOK"];
const sampleQuestions = ["Show delayed orders by week in the last 3 months", "Which carrier has the highest delay rate?", "Forecast CRAYON for the next 4 months"];
const calendarMonths = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const matchesWord = (text: string, word: string) => new RegExp(`(?:^|[^a-z0-9])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?:$|[^a-z0-9])`, "i").test(text);

function normalizeQuestion(question: string) {
  return question.trim().toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d")
    .replace(/\bgia tri (don hang )?trung binh\b/g, "average order value")
    .replace(/\bgia tri don hang\b/g, "order value")
    .replace(/\b(thang truoc|thang vua roi)\b/g, "last month")
    .replace(/\b(theo tuan|hang tuan)\b/g, "by week")
    .replace(/\btheo thang\b/g, "by month")
    .replace(/\bquy ([1-4])(?: nam)? (\d{4})\b/g, "q$1 $2")
    .replace(/\btheo hang van chuyen\b/g, "by carrier")
    .replace(/\b(giao tre|giao cham|tre han)\b/g, "delivered late")
    .replace(/\b(bao nhieu don|so don|don hang)\b/g, "orders")
    .replace(/\bkhuyen mai\b/g, "promotion")
    .replace(/\bdu bao\b/g, "forecast")
    .replace(/^chi\b/, "only");
}

function namedPeriod(value: string) {
  const quarter = value.match(/\bq([1-4])[ -]?(\d{4})\b/);
  if (quarter) {
    const month = String(1 + (Number(quarter[1]) - 1) * 3).padStart(2, "0");
    const start = quarter[2] + "-" + month + "-01";
    return { start, end: shiftDay(shiftMonth(start, 3), -1) };
  }
  const monthMatch = value.match(/\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{4})\b/);
  if (!monthMatch) return;
  const month = String(calendarMonths.indexOf(monthMatch[1].slice(0, 3)) + 1).padStart(2, "0");
  const start = monthMatch[2] + "-" + month + "-01";
  return { start, end: shiftDay(shiftMonth(start, 1), -1) };
}

function requestedDateField(value: string): Query["dateField"] | undefined {
  if (/\b(by order date|ordered on)\b/.test(value)) return "orderDate";
  if (/\b(delivered late|by delivery date|arrived late)\b/.test(value)) return "deliveryDate";
}

function recentMonthRange(value: string, coverage: Coverage) {
  const periods = [...value.matchAll(/\b(?:(?:last|previous) month|last (\d{1,3}) months?)\b/g)];
  if (periods.length !== 1) return;
  const months = Number(periods[0][1] ?? 1);
  const boundary = monthStart(shiftDay(coverage.asOf, 1));
  return { start: shiftMonth(boundary, -months), end: shiftDay(boundary, -1) };
}

export function interpretLocally(question: string, coverage: Coverage, catalog: Catalog = {}): AgentPlan {
  const value = normalizeQuestion(question);
  const plan: AgentPlan = {
    tool: "clarify", metric: null, group: null, ranking: null, dateField: null, start: null, end: null,
    carrier: null, region: null, category: null, sku: null, warehouse: null, horizon: null, mode: "query",
  };
  const hits = (pattern: RegExp) => pattern.test(value);
  const diagnose = hits(/^why\b.*\b(?:late|delayed|delays?)\b/);
  if (/^(send|email|post|publish|drop|delete|execute)\b/.test(value)) return plan;
  if (hits(/\b(reset|clear) (all |my |the )?filters?\b/)) plan.mode = "reset";
  else if (hits(/\b(how is|how do you)\b.*\b(calculated|calculate|measure|computed|compute)\b|\b(definition|define)\b/)) plan.mode = "explainMetric";
  else if (diagnose || hits(/\b(previous period|previous quarter|compare|versus|vs\.)\b/)) plan.mode = "comparePrevious";
  else if (/^(only|just|filter (to|by)|what about)\b/.test(value)) plan.mode = "changeFilters";
  if (hits(/\b(lowest|fewest|smallest|least)\b/)) plan.ranking = "asc";
  if (hits(/\b(highest|most|largest|greatest)\b/)) plan.ranking = "desc";

  plan.carrier = (catalog.carrier ?? carriers).find((name) => matchesWord(value, name)) ?? null;
  plan.region = (catalog.region ?? ["US-E", "US-W", "US-C", "EU", "UK"]).find((name) => matchesWord(value, name)) ?? null;
  plan.category = (catalog.category ?? categories).find((name) => matchesWord(value, name)) ?? null;
  plan.warehouse = catalog.warehouse?.find((name) => matchesWord(value, name)) ?? null;
  const explicitSku = question.match(/\bsku\s+([A-Za-z][A-Za-z0-9-]{1,64})\b/i)?.[1];
  plan.sku = (question.match(/\b[A-Z]+-\d{3,8}\b/i)?.[0] ?? explicitSku)?.toUpperCase() ?? null;
  if (plan.sku && plan.category && plan.sku.startsWith(`${plan.category.toUpperCase()}-`)) plan.category = null;

  const wantsReport = hits(/\b(draft|prepare|write|summarize)\b.*\b(report|brief|email)\b/);
  if (!wantsReport && hits(/\b(forecast|predict|prediction|inventory|stock|future demand)\b/)) {
    plan.tool = "forecast";
    const horizon = value.match(/\b(\d{1,3})\s+months?\b/);
    plan.horizon = horizon ? Number(horizon[1]) : 4;
    return plan;
  }

  if (hits(/\bon[- ]?time (rate|delivery|percentage)\b/)) plan.metric = "onTimeRate";
  else if (hits(/\b(delay rate|late rate|delay percentage|worst carrier|highest.*rate)\b/)) plan.metric = "delayRate";
  else if (hits(/\b(average|mean)\b.*\b(delivery|transit)\b/)) plan.metric = "averageDays";
  else if (hits(/\b(average|mean)\b.*\b(order value|order total|basket value)\b/)) plan.metric = "averageOrderValue";
  else if (hits(/\b(order value|order total|gross sales|sales value|revenue)\b/)) plan.metric = "orderValue";
  else if (hits(/\b(promotion|promotions|promotional|promo)\b/)) plan.metric = hits(/\b(rate|share|percentage|percent|proportion)\b/) ? "promotionShare" : "promotionOrders";
  else if (hits(/\b(delayed|late|delay|overdue)\b/)) plan.metric = "delayed";
  else if (hits(/\b(delivered|on time)\b/)) plan.metric = "delivered";
  else if (hits(/\b(quantity|units)\b/)) plan.metric = "quantity";
  else if (hits(/\b(orders?|shipments?|volume|deliveries)\b/)) plan.metric = "orders";

  if (hits(/\b(by|per|each) (week|weekly)\b|\bweekly\b/)) plan.group = "week";
  else if (hits(/\b(by|per|each) (month|monthly)\b|\bmonthly\b|\bover time\b/)) plan.group = "month";
  else if (hits(/\b(by|per|each) day\b|\bdaily\b/)) plan.group = "day";
  else if (hits(/\b(by carrier|which carrier|carriers|worst carrier)\b/)) plan.group = "carrier";
  else if (hits(/\b(by destination|which destination)\b/)) plan.group = "destination";
  else if (hits(/\bby (status|region|warehouse|category|sku)\b/)) plan.group = value.match(/\bby (status|region|warehouse|category|sku)\b/)![1] as AgentPlan["group"];
  plan.dateField = requestedDateField(value) ?? null;
  if (diagnose) {
    plan.group ??= "carrier";
    plan.dateField ??= "deliveryDate";
  }

  const dates = value.match(/\b\d{4}-\d{2}-\d{2}\b/g);
  const named = namedPeriod(value);
  const recent = recentMonthRange(value, coverage);
  if (dates?.length) {
    plan.start = dates[0];
    plan.end = dates[1] ?? dates[0];
  } else if (named) {
    plan.start = named.start;
    plan.end = named.end;
  } else if (hits(/\blast quarter\b/)) {
    const latestMonth = monthStart(shiftDay(coverage.asOf, 1));
    const boundary = shiftMonth(latestMonth, -((Number(latestMonth.slice(5, 7)) - 1) % 3));
    plan.start = shiftMonth(boundary, -3);
    plan.end = shiftDay(boundary, -1);
  } else if (recent) {
    plan.start = recent.start;
    plan.end = recent.end;
  } else if (/\blast \d{1,3} days?\b/.test(value)) {
    const days = Number(value.match(/\blast (\d{1,3}) days?\b/)![1]);
    plan.start = shiftDay(coverage.asOf, 1 - days);
    plan.end = coverage.asOf;
  } else if (diagnose) {
    const boundary = monthStart(shiftDay(coverage.asOf, 1));
    plan.start = shiftMonth(boundary, -1);
    plan.end = shiftDay(boundary, -1);
  }

  if (wantsReport) plan.tool = "draftReport";
  else if (plan.metric || plan.group || !["query", "explainMetric"].includes(plan.mode)) plan.tool = "analytics";
  return plan;
}

function previousPeriod(query: Query): Query {
  const end = shiftDay(query.start, -1);
  const wholeMonths = query.start === monthStart(query.start) && query.end === shiftDay(shiftMonth(query.end, 1), -1);
  const monthCount = (Number(query.end.slice(0, 4)) - Number(query.start.slice(0, 4))) * 12
    + Number(query.end.slice(5, 7)) - Number(query.start.slice(5, 7)) + 1;
  const start = wholeMonths ? shiftMonth(query.start, -monthCount) : shiftDay(end, -daysBetween(query.start, query.end));
  return { ...query, start, end };
}

function describeChange(current: Analysis, previous: Analysis) {
  if (current.coverage !== "full" || previous.coverage !== "full" || current.truncated || previous.truncated) return explain(current);
  if (current.query.metric !== "delayed") return explain(current);
  const total = (analysis: Analysis) => analysis.rows.reduce((sum, row) => sum + row.numerator, 0);
  const oldCount = total(previous);
  const nowCount = total(current);
  if (nowCount === oldCount) return "Late deliveries were unchanged at " + nowCount + ".";
  const previousCounts = new Map(previous.rows.map(({ label, numerator }) => [label, numerator]));
  const currentCounts = new Map(current.rows.map(({ label, numerator }) => [label, numerator]));
  const direction = nowCount > oldCount ? 1 : -1;
  const contribution = Array.from(new Set([...currentCounts.keys(), ...previousCounts.keys()]), (label) => ({
    label, change: (currentCounts.get(label) ?? 0) - (previousCounts.get(label) ?? 0),
  })).sort((a, b) => direction * (b.change - a.change) || a.label.localeCompare(b.label))[0];
  const headline = "Late deliveries " + (direction === 1 ? "rose" : "fell") + " from " + oldCount + " to " + nowCount + ".";
  if (!contribution || current.query.group === "none") return headline;
  return headline + " The largest observed " + (direction === 1 ? "increase" : "decrease") + " was " + contribution.label + " (" + (contribution.change > 0 ? "+" : "") + contribution.change + ").";
}

function refineScope(context: AgentContext, plan: AgentPlan): Query | undefined {
  const base = plan.mode === "reset" ? context.scope : context.memory?.query ?? context.scope;
  const metricDate = plan.metric && ["delivered", "delayed", "delayRate", "onTimeRate", "averageDays"].includes(plan.metric) ? "deliveryDate" : "orderDate";
  const query = querySchema.safeParse({
    ...base,
    metric: plan.metric ?? base.metric,
    group: plan.mode === "explainMetric" ? "none" : plan.group ?? (plan.metric && plan.mode === "query" ? "none" : base.group),
    ranking: plan.ranking ?? (plan.metric && plan.mode === "query" ? "desc" : base.ranking),
    dateField: plan.dateField ?? (plan.metric ? metricDate : base.dateField),
    start: plan.start ?? base.start, end: plan.end ?? base.end,
    carrier: plan.carrier ?? base.carrier, region: plan.region ?? base.region,
    category: plan.category ?? base.category, sku: plan.sku ?? base.sku, warehouse: plan.warehouse ?? base.warehouse,
  });
  return query.success ? query.data : undefined;
}

export function formatValue(value: number | null, metric: Query["metric"]) {
  if (value === null) return "Unavailable";
  if (isPercentage(metric)) return new Intl.NumberFormat("en", { style: "percent", maximumFractionDigits: 1 }).format(value);
  if (isCurrency(metric)) return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
  if (metric === "averageDays") return `${value.toFixed(2)} days`;
  return new Intl.NumberFormat("en", { maximumFractionDigits: 2 }).format(value);
}

function explain(result: Analysis): string {
  const { query, rows, coverage, truncated } = result;
  if (coverage === "outside") return "There is no source coverage for the requested dates.";
  if (!rows.length) return "No orders match these filters.";
  if (rows.every(({ value }) => value === null)) return "The selected scope has no qualifying records for this metric.";
  if (query.group === "none") return `${metricLabels[query.metric]}: ${formatValue(rows[0].value, query.metric)}.`;
  if (["day", "week", "month"].includes(query.group)) return `${metricLabels[query.metric]} grouped by ${query.group} across ${rows.length} periods.${truncated ? ` Showing the first ${MAX_GROUPS}.` : ""}`;
  const top = rows[0];
  const denominator = top.denominator !== null && ["onTimeRate", "delayRate"].includes(query.metric) ? ` (${top.numerator} of ${top.denominator} completed orders)` : "";
  return `${top.label} has the ${query.ranking === "asc" ? "lowest" : "highest"} ${metricLabels[query.metric].toLowerCase()} at ${formatValue(top.value, query.metric)}${denominator}.`;
}

export async function runAgent(question: string, context: AgentContext): Promise<AgentResult> {
  const intent = normalizeQuestion(question);
  if (/\b(net profit|gross profit|profit margin|shipping costs?|cost of goods|recognized revenue|refund amounts?|on.hand stock|stock on hand|inbound purchase orders|promised delivery date|loi nhuan|chi phi van chuyen)\b/.test(intent)) {
    return {
      kind: "clarify",
      message: "This snapshot does not include the fields needed for that calculation. I can verify recorded order value, promotions, shipment performance, or demand instead.",
      suggestions: sampleQuestions,
    };
  }
  let input: unknown;
  try {
    input = context.provider
      ? await context.provider({ question, scope: context.scope, coverage: context.coverage, memory: context.memory })
      : interpretLocally(question, context.coverage, context.catalog);
  } catch {
    return { kind: "unavailable", message: "The model is temporarily unavailable. Retry or use the dashboard filters.", suggestions: sampleQuestions };
  }

  const plan = agentPlanSchema.safeParse(input);
  if (!plan.success) return {
    kind: context.provider ? "unavailable" : "clarify",
    message: context.provider ? "The proposed action was outside the supported analytics contract." : "Use a valid date range and a forecast horizon from 1 to 12 months.",
    suggestions: sampleQuestions,
  };
  if (plan.data.tool === "clarify") return { kind: "clarify", message: "Ask about orders, delivery performance, demand forecasts, or request a report draft.", suggestions: sampleQuestions };

  let scopePlan = plan.data;
  if (context.provider && plan.data.tool === "analytics" && plan.data.mode === "query") {
    const hasOtherDateConstraint = namedPeriod(intent) || /\b(?:\d{4}-\d{2}-\d{2}|last quarter|last \d{1,3} days?|(?:before|after|since|until) (?:the )?(?:last|previous))\b/.test(intent);
    scopePlan = {
      ...plan.data,
      ...(!hasOtherDateConstraint ? recentMonthRange(intent, context.coverage) : undefined),
      dateField: requestedDateField(intent) ?? plan.data.dateField,
    };
  }
  const query = refineScope(context, scopePlan);
  if (!query) return { kind: "clarify", message: "Choose valid dates spanning no more than three years.", suggestions: sampleQuestions };
  const memory = { query };
  if (plan.data.tool === "forecast") {
    const { sku, category, region, carrier, warehouse } = query;
    const result = await context.forecast({ horizon: plan.data.horizon ?? 4, sku, category, region, carrier, warehouse });
    return { kind: "forecast", result, memory, suggestions: ["Forecast total demand for the next 4 months", "Draft an operations report"] };
  }

  if (plan.data.tool === "draftReport") {
    const explicitDate = plan.data.dateField;
    const results = await Promise.all((["orders", "delayed", "onTimeRate"] as const).map((metric) => context.analytical({
      ...query, group: "none", metric, dateField: explicitDate ?? (metric === "orders" ? "orderDate" : "deliveryDate"),
    })));
    if (results.every(({ coverage }) => coverage === "outside")) return { kind: "clarify", message: "No source coverage is available for a report over that period.", suggestions: sampleQuestions };
    const scope = [query.carrier, query.region, query.warehouse, query.category, query.sku].filter(Boolean).join(", ") || "all available filters";
    const titles = ["Orders", "Late deliveries", "On-time delivery rate"];
    const figures = results.map((analysis, index) => {
      const dateBasis = analysis.query.dateField === "orderDate" ? "order date" : "delivery date";
      return titles[index] + ": " + formatValue(analysis.rows[0]?.value ?? null, analysis.query.metric)
        + " (by " + dateBasis + ", " + analysis.coverage + " coverage)";
    });
    const body = [
      `Period: ${query.start} through ${query.end}`,
      `Scope: ${scope}.`,
      ...figures,
      results[2].definition,
    ].join("\n");
    return { kind: "report", title: "Operations report", body, evidence: results, memory, suggestions: ["Show delayed orders by carrier"] };
  }

  const result = await context.analytical(query);
  let comparison: Analysis | undefined;
  if (plan.data.mode === "comparePrevious") {
    const comparable = querySchema.safeParse(previousPeriod(query));
    if (comparable.success) comparison = await context.analytical(comparable.data);
  }
  const answer = plan.data.mode === "explainMetric" ? result.definition + " " + explain(result) : comparison ? describeChange(result, comparison) : explain(result);
  return {
    kind: "analytics", result, comparison, answer, memory,
    suggestions: ["Compare with the previous period", "Only UPS", "Draft an operations report"],
  };
}
