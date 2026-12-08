import { z } from "zod";
import {
  chartRequests, dateFields, groupNames, metricNames, rankingDirections, daysBetween, MAX_GROUPS, monthStart, shiftDay, shiftMonth, querySchema, metricLabels, isCurrency, isPercentage, isTimeGroup,
  type Analysis, type Group, type Query,
} from "./analytics";
import { type Forecast, type ForecastInput } from "./forecast";
import { calendarDate, statuses, type Coverage } from "./orders";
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
  status: z.enum(statuses).nullable(),
  destination: planLabel,
  origin: planLabel,
  client: planLabel,
  limit: z.number().int().min(1).max(MAX_GROUPS).nullable(),
  minSample: z.number().int().min(1).max(1_000_000).nullable(),
  chart: z.enum(chartRequests).nullable(),
  horizon: z.number().int().min(1).max(12).nullable(),
  mode: z.enum(["query", "changeFilters", "comparePrevious", "explainMetric", "reset"]),
}).strict();
export type AgentPlan = z.infer<typeof agentPlanSchema>;

export const memorySchema = z.object({ query: querySchema }).strict();
export type Memory = z.infer<typeof memorySchema>;
export type Catalog = Partial<Record<"carrier" | "region" | "category" | "warehouse" | "destination" | "origin", string[]>>;

export type Planner = "rules" | "model" | "cache";
export type TraceStep = { tool: "query_orders" | "forecast_demand"; input: object; ms: number; rows: number; cached: boolean };
export type Trace = { planner: Planner; model: string | null; plan: AgentPlan | null; notes: string[]; steps: TraceStep[]; totalMs: number };
export type AgentEvent = "plan" | "tool_call" | "tool_result";

export type AgentContext = {
  scope: Query;
  coverage: Coverage;
  catalog?: Catalog;
  memory?: Memory;
  provider?: (request: { question: string; scope: Query; coverage: Coverage; memory?: Memory }) => Promise<unknown>;
  plannerMeta?: () => { planner: Exclude<Planner, "rules">; model: string | null };
  onEvent?: (type: AgentEvent, data: object) => void;
  analytical: (query: Query) => Promise<Analysis>;
  forecast: (input: ForecastInput) => Promise<Forecast>;
};

type WithTrace<T> = T & { trace: Trace };
export type AgentResult =
  | WithTrace<{ kind: "analytics"; result: Analysis; comparison?: Analysis; answer: string; memory: Memory; suggestions: string[] }>
  | WithTrace<{ kind: "forecast"; result: Forecast; memory: Memory; suggestions: string[] }>
  | WithTrace<{ kind: "report"; title: string; body: string; evidence: Analysis[]; memory: Memory; suggestions: string[] }>
  | WithTrace<{ kind: "clarify" | "unavailable"; message: string; suggestions: string[] }>;
/** An agent result without its trace, for consumers (such as citations) that only need the evidence. */
export type AgentOutcome = AgentResult extends infer R ? R extends unknown ? Omit<R, "trace"> : never : never;

const carriers = ["FedEx", "UPS", "DHL", "USPS", "OnTrac", "LaserShip", "Royal Mail", "DPD", "GLS"];
const categories = ["CRAYON", "STICKER", "MARKER", "BRUSH", "PAINT", "PENCIL", "PAPER", "BOOK"];
const regions = ["US-E", "US-W", "US-C", "EU", "UK"];
export const sampleQuestions = ["Show delayed orders by week in the last 3 months", "Which carrier has the highest delay rate?", "Forecast CRAYON for the next 4 months"];
const calendarMonths = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const matchesWord = (text: string, word: string) => new RegExp(`(?:^|[^a-z0-9])${escape(word)}(?:$|[^a-z0-9])`, "i").test(text);
const cityName = (place: string) => place.split(",")[0].trim();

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

const monthPattern = /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\s+(\d{4})\b/g;
type Period = { start: string; end: string };

function namedPeriods(value: string): Period[] {
  const found: (Period & { index: number })[] = [];
  for (const match of value.matchAll(/\bq([1-4])[ -]?(\d{4})\b/g)) {
    const start = match[2] + "-" + String(1 + (Number(match[1]) - 1) * 3).padStart(2, "0") + "-01";
    found.push({ index: match.index, start, end: shiftDay(shiftMonth(start, 3), -1) });
  }
  for (const match of value.matchAll(monthPattern)) {
    const start = match[2] + "-" + String(calendarMonths.indexOf(match[1].slice(0, 3)) + 1).padStart(2, "0") + "-01";
    found.push({ index: match.index, start, end: shiftDay(shiftMonth(start, 1), -1) });
  }
  return found.sort((a, b) => a.index - b.index).map(({ start, end }) => ({ start, end }));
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

const comparePattern = /\b(previous period|previous quarter|compare|compared|versus|vs\.?|against)\b/;
const dimensionNouns: [RegExp, Exclude<Group, "none" | "day" | "week" | "month">][] = [
  [/^(carriers?|couriers?)$/, "carrier"], [/^destinations?$/, "destination"], [/^origins?$/, "origin"],
  [/^(regions?|markets?)$/, "region"], [/^warehouses?$/, "warehouse"], [/^categor(y|ies)$/, "category"],
  [/^(skus?|products?)$/, "sku"], [/^(clients?|customers?)$/, "client"], [/^status(es)?$/, "status"],
];
const dimensionWord = "carriers?|couriers?|destinations?|origins?|regions?|markets?|warehouses?|categor(?:y|ies)|skus?|products?|clients?|customers?|status(?:es)?";

function detectDimension(value: string): AgentPlan["group"] {
  const explicit = value.match(new RegExp(`\\b(?:by|per|each|which|across|for each|for every|top \\d{1,2}|bottom \\d{1,2}|first \\d{1,2})\\s+(?:the\\s+)?(?:product\\s+)?(${dimensionWord})\\b`));
  const superlative = value.match(new RegExp(`\\b(?:fastest|slowest|quickest|busiest|highest|lowest|largest|smallest|most|least)\\s+(${dimensionWord})\\b`));
  const bare = value.match(/\b(carriers|destinations|origins|regions|warehouses|categories|skus|clients|customers)\b/);
  const noun = explicit?.[1] ?? superlative?.[1] ?? bare?.[1];
  return noun ? dimensionNouns.find(([pattern]) => pattern.test(noun))?.[1] ?? null : null;
}

const emptyPlan = (): AgentPlan => ({
  tool: "clarify", metric: null, group: null, ranking: null, dateField: null, start: null, end: null,
  carrier: null, region: null, category: null, sku: null, warehouse: null,
  status: null, destination: null, origin: null, client: null, limit: null, minSample: null, chart: null,
  horizon: null, mode: "query",
});

export function interpretLocally(question: string, coverage: Coverage, catalog: Catalog = {}): AgentPlan {
  const value = normalizeQuestion(question);
  const plan = emptyPlan();
  const hits = (pattern: RegExp) => pattern.test(value);
  const diagnose = hits(/^why\b.*\b(?:late|delayed|delays?)\b/);
  if (/^(send|email|post|publish|drop|delete|execute)\b/.test(value)) return plan;
  if (hits(/\b(reset|clear) (all |my |the )?filters?\b/)) plan.mode = "reset";
  else if (hits(/\b(how is|how do you)\b.*\b(calculated|calculate|measure|computed|compute)\b|\b(definition|define)\b/)) plan.mode = "explainMetric";
  else if (diagnose || hits(comparePattern)) plan.mode = "comparePrevious";
  else if (/^(only|just|filter (to|by)|what about)\b/.test(value)) plan.mode = "changeFilters";
  if (hits(/\b(lowest|fewest|smallest|least|shortest|fastest|quickest)\b/)) plan.ranking = "asc";
  if (hits(/\b(highest|most|largest|greatest|longest|slowest)\b/)) plan.ranking = "desc";

  plan.carrier = (catalog.carrier ?? carriers).find((name) => matchesWord(value, name)) ?? null;
  plan.region = (catalog.region ?? regions).find((name) => matchesWord(value, name)) ?? null;
  const categoryNames = catalog.category ?? categories;
  plan.category = categoryNames.find((name) => matchesWord(value, name)) ?? null;
  plan.warehouse = catalog.warehouse?.find((name) => matchesWord(value, name)) ?? null;
  plan.origin = catalog.origin?.find((place) => matchesWord(value, "from " + cityName(place))) ?? null;
  plan.destination = catalog.destination?.find((place) => place !== plan.origin && matchesWord(value, cityName(place))
    && !matchesWord(value, "from " + cityName(place))) ?? null;
  const client = value.match(/\b(?:client|customer|account)\s+([a-z]{2,4}-\d{2,8})\b/)?.[1];
  if (client) plan.client = client.toUpperCase();
  const code = question.match(/\b([A-Za-z]+)-(\d{3,8})\b/);
  const explicitSku = question.match(/\bsku\s+([A-Za-z][A-Za-z0-9-]{1,64})\b/i)?.[1];
  const codeIsSku = code && categoryNames.some((name) => name.toUpperCase() === code[1].toUpperCase());
  plan.sku = (explicitSku ?? (codeIsSku ? code[0] : undefined))?.toUpperCase() ?? null;
  if (plan.sku && plan.category && plan.sku.startsWith(`${plan.category.toUpperCase()}-`)) plan.category = null;
  if (hits(/\bin[ _-]?transit\b/)) plan.status = "in_transit";
  else if (hits(/\b(canceled|cancelled|cancellations?)\b/)) plan.status = "canceled";
  else if (hits(/\bexceptions?\b/)) plan.status = "exception";

  const limit = value.match(/\b(top|bottom|first)\s+(\d{1,2})\b/);
  if (limit && Number(limit[2]) >= 1 && Number(limit[2]) <= MAX_GROUPS) {
    plan.limit = Number(limit[2]);
    if (limit[1] === "bottom") plan.ranking = "asc";
    plan.ranking ??= "desc";
  }
  const atLeast = value.match(/\b(?:at least|minimum(?: of)?|no fewer than)\s+(\d{1,6})\s+(?:completed\s+)?(?:deliveries|orders|shipments)\b/);
  const moreThan = value.match(/\b(?:more than|over)\s+(\d{1,6})\s+(?:completed\s+)?(?:deliveries|orders|shipments)\b/);
  if (atLeast) plan.minSample = Math.max(1, Number(atLeast[1]));
  else if (moreThan) plan.minSample = Number(moreThan[1]) + 1;
  if (hits(/\b(pie|donut|doughnut)\b/)) plan.chart = "donut";
  else if (hits(/\bline (chart|graph)\b/)) plan.chart = "line";
  else if (hits(/\b(bar|column) (chart|graph)\b/)) plan.chart = "bar";
  else if (hits(/\b(as|in) a table\b|\btabular\b/)) plan.chart = "table";

  const wantsReport = hits(/\b(draft|prepare|write|summarize)\b.*\b(report|brief|email)\b/);
  if (!wantsReport && hits(/\b(forecast|predict|prediction|inventory|stock|future demand)\b/)) {
    plan.tool = "forecast";
    const horizon = value.match(/\b(\d{1,3})\s+months?\b/);
    plan.horizon = horizon ? Number(horizon[1]) : 4;
    return plan;
  }

  if (hits(/\bon[- ]?time (rate|delivery|percentage)\b|\breliab(le|ility)\b/)) plan.metric = "onTimeRate";
  else if (hits(/\b(delay rate|late rate|delay percentage|worst carrier|highest.*rate)\b/)) plan.metric = "delayRate";
  else if (hits(/\b(average|mean)\b.*\b(delivery|transit)\b|\b(fastest|quickest|slowest)\b|\b(shortest|longest)\b.*\b(delivery|transit)\b/)) plan.metric = "averageDays";
  else if (hits(/\b(average|mean)\b.*\b(order value|order total|basket value)\b/)) plan.metric = "averageOrderValue";
  else if (hits(/\b(order value|order total|gross sales|sales value|revenue)\b/)) plan.metric = "orderValue";
  else if (hits(/\b(promotion|promotions|promotional|promo)\b/)) plan.metric = hits(/\b(rate|share|percentage|percent|proportion)\b/) ? "promotionShare" : "promotionOrders";
  else if (hits(/\b(delayed|late|delay|delays|overdue)\b/)) plan.metric = "delayed";
  else if (hits(/\b(delivered|on time)\b/)) plan.metric = "delivered";
  else if (hits(/\b(quantity|units)\b/)) plan.metric = "quantity";
  else if (hits(/\b(orders?|shipments?|volume|deliveries)\b/) || plan.status) plan.metric = "orders";

  if (hits(/\b(by|per|each) (week|weekly)\b|\bweekly\b/)) plan.group = "week";
  else if (hits(/\b(by|per|each) (month|monthly)\b|\bmonthly\b|\bover time\b/)) plan.group = "month";
  else if (hits(/\b(by|per|each) day\b|\bdaily\b/)) plan.group = "day";
  else plan.group = detectDimension(value);
  if (plan.group === null && hits(/\bworst carrier\b/)) plan.group = "carrier";
  plan.dateField = requestedDateField(value) ?? null;
  if (diagnose) {
    plan.group ??= "carrier";
    plan.dateField ??= "deliveryDate";
  }

  const dates = value.match(/\b\d{4}-\d{2}-\d{2}\b/g);
  const named = namedPeriods(value);
  const recent = recentMonthRange(value, coverage);
  const dataYear = Number(coverage.asOf.slice(0, 4));
  const year = value.match(/\b((?:19|20)\d{2})\b/);
  if (dates?.length) {
    plan.start = dates[0];
    plan.end = dates[1] ?? dates[0];
  } else if (named.length) {
    const current = named.reduce((latest, period) => period.start > latest.start ? period : latest);
    plan.start = current.start;
    plan.end = current.end;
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
  } else if (year) {
    plan.start = year[1] + "-01-01";
    plan.end = year[1] + "-12-31";
  } else if (hits(/\b(this year|year to date|ytd)\b/)) {
    plan.start = dataYear + "-01-01";
    plan.end = coverage.asOf;
  } else if (hits(/\blast year\b/)) {
    plan.start = (dataYear - 1) + "-01-01";
    plan.end = (dataYear - 1) + "-12-31";
  } else if (diagnose) {
    const boundary = monthStart(shiftDay(coverage.asOf, 1));
    plan.start = shiftMonth(boundary, -1);
    plan.end = shiftDay(boundary, -1);
  }

  if (wantsReport) plan.tool = "draftReport";
  else if (plan.metric || plan.group || !["query", "explainMetric"].includes(plan.mode)) plan.tool = "analytics";
  return plan;
}

// Words the rule planner understands. Anything else routes the question to the model (or to a clarification).
const vocabulary = new Set(`a an the of in on at for to by per each with and or is are was were be been has have had do does did
how what which who when where why many much show me my our us we i you your give list tell display get find please can could would will should
total number count all any this that these those it its from as than then there their them during across only just also both so far up see view
order orders ordered shipment shipments delivery deliveries delivered deliver late delayed delay delays overdue on time ontime arrived
rate rates percentage percent share proportion average mean volume quantity units unit value values revenue sales gross basket
promo promotion promotions promotional carrier carriers courier couriers destination destinations origin origins region regions market markets
warehouse warehouses category categories product products sku skus client clients customer customers account accounts status statuses
week weekly weeks month monthly months day daily days quarter quarterly year yearly ytd date dates period periods
last previous next recent latest coming following past highest lowest most least fewest largest smallest greatest top bottom first
fastest slowest shortest longest quickest reliable reliability trend trends over chart graph pie donut doughnut bar column line table tabular plot visualize
breakdown split group grouped distribution performance service level completed complete transit exception exceptions canceled cancelled cancellation cancellations
forecast forecasts predict prediction demand inventory stock plan planning future expected need explain define definition calculated calculate computed compute
measure why increase increased rose rise drop dropped decrease decreased fall fell change changed reset clear filter filters about
draft report prepare write summarize summary brief data figures metric metrics kpi kpis dashboard overall operations operational
compare compared versus vs against minimum min no fewer at least more over
co cac cua la va trong nao gi nhieu bao cho toi xem hay voi don`.split(/\s+/));
const operatorPattern = /\b(except|excluding|exclude|without|not|other than|between|before|after|since|until|above|below|greater than|less than|fewer than|more than|under|median|percentile|correlat\w*|this month|last week|this week|yesterday|today)\b/;

export function planConfidence(question: string, plan: AgentPlan, catalog: Catalog = {}): { confident: boolean; reasons: string[] } {
  const reasons: string[] = [];
  let value = normalizeQuestion(question);
  if (plan.tool === "clarify") reasons.push("no supported intent");
  const named = namedPeriods(value);
  if (named.length > 2 || (named.length === 2 && plan.mode !== "comparePrevious")) reasons.push("several periods");
  if (named.length === 2 && plan.mode === "comparePrevious") {
    const [earlier, later] = [...named].sort((a, b) => a.start.localeCompare(b.start));
    const previous = previousPeriod({ ...querySchema.parse({ start: later.start, end: later.end }) });
    if (previous.start !== earlier.start || previous.end !== earlier.end) reasons.push("comparison periods that are not consecutive");
  }
  const known = [
    ...(catalog.carrier ?? carriers), ...(catalog.region ?? regions), ...(catalog.category ?? categories), ...(catalog.warehouse ?? []),
    ...[...(catalog.destination ?? []), ...(catalog.origin ?? [])].flatMap((place) => [place, cityName(place)]),
  ].map((name) => name.toLowerCase()).sort((a, b) => b.length - a.length);
  value = value.replace(/\b[a-z]{2,10}-\d{2,8}\b/g, " ");
  for (const name of known) value = value.replace(new RegExp(`(?:^|(?<=[^a-z0-9]))${escape(name)}(?=$|[^a-z0-9])`, "g"), " ");
  const recognised = [
    /\b\d{4}-\d{2}-\d{2}\b/g, /\bq[1-4][ -]?\d{4}\b/g, new RegExp(monthPattern.source, "g"), /\b(?:19|20)\d{2}\b/g,
    /\b(?:last|past|previous) \d{1,3} (?:months?|days?)\b/g, /\b(?:top|bottom|first) \d{1,2}\b/g,
    /\b(?:at least|minimum(?: of)?|no fewer than|more than|over) \d{1,6} (?:completed )?(?:deliveries|orders|shipments)\b/g,
    /\bover time\b/g,
    ...(plan.tool === "forecast" ? [/\b\d{1,2} months?\b/g] : []),
  ];
  for (const pattern of recognised) value = value.replace(pattern, " ");
  const leftoverNumber = value.match(/\d+/);
  if (leftoverNumber) reasons.push("a number I could not place (" + leftoverNumber[0] + ")");
  const operator = value.match(operatorPattern);
  if (operator) reasons.push("an unsupported condition (" + operator[0] + ")");
  const unknown = [...new Set(value.split(/[^a-z0-9]+/).filter((word) => word.length > 1 && !/^\d+$/.test(word) && !vocabulary.has(word)))];
  if (unknown.length) reasons.push("unrecognised words (" + unknown.slice(0, 4).join(", ") + ")");
  return { confident: reasons.length === 0, reasons };
}

const ambiguousPattern = /\b(best|worst|good|bad|better|worse|top performing|underperforming|performs?|performing)\b/;
const explicitMeasure = /\b(delay|late|on[- ]?time|orders?|volume|average|delivery time|fastest|slowest|revenue|value|units|quantity|promotion|reliab)/;

export function clarifyOptions(question: string): string[] | undefined {
  const value = normalizeQuestion(question);
  if (!ambiguousPattern.test(value) || explicitMeasure.test(value.replace(ambiguousPattern, ""))) return;
  const group = detectDimension(value) ?? "carrier";
  const noun = group === "sku" ? "SKU" : group;
  const worst = /\b(worst|bad|worse|underperforming)\b/.test(value);
  return worst
    ? [`Which ${noun} has the highest delay rate?`, `Which ${noun} has the fewest orders?`, `Which ${noun} has the longest average delivery time?`]
    : [`Which ${noun} has the lowest delay rate?`, `Which ${noun} has the most orders?`, `Which ${noun} has the shortest average delivery time?`];
}

function previousPeriod(query: Query): Query {
  const end = shiftDay(query.start, -1);
  const wholeMonths = query.start === monthStart(query.start) && query.end === shiftDay(shiftMonth(query.end, 1), -1);
  const monthCount = (Number(query.end.slice(0, 4)) - Number(query.start.slice(0, 4))) * 12
    + Number(query.end.slice(5, 7)) - Number(query.start.slice(5, 7)) + 1;
  const start = wholeMonths ? shiftMonth(query.start, -monthCount) : shiftDay(end, -daysBetween(query.start, query.end));
  return { ...query, start, end };
}

const additiveMetrics: readonly Query["metric"][] = ["orders", "delivered", "delayed", "quantity", "orderValue", "promotionOrders"];
const countMetrics: readonly Query["metric"][] = ["orders", "delivered", "delayed", "promotionOrders"];
const rateMetrics: readonly Query["metric"][] = ["onTimeRate", "delayRate", "averageDays"];
/** Below this many completed orders a rate is reported with a caveat. */
export const RELIABLE_SAMPLE = 20;

function aggregateRows(analysis: Analysis) {
  const { rows, query } = analysis;
  if (additiveMetrics.includes(query.metric)) return rows.reduce((sum, row) => sum + (row.value ?? 0), 0);
  const denominator = rows.reduce((sum, row) => sum + (row.denominator ?? 0), 0);
  return denominator ? rows.reduce((sum, row) => sum + row.numerator, 0) / denominator : null;
}

const joinNames = (names: string[]) => names.length < 2 ? names.join("") : names.slice(0, -1).join(", ") + " and " + names.at(-1);
const metricName = (metric: Query["metric"]) => metric === "delayed" ? "Late deliveries" : metricLabels[metric];

function describeChange(current: Analysis, previous: Analysis) {
  if (current.coverage !== "full" || previous.coverage !== "full" || current.truncated || previous.truncated) return explain(current);
  const { metric, group } = current.query;
  const before = aggregateRows(previous);
  const now = aggregateRows(current);
  if (before === null || now === null) return explain(current);
  const caveat = countMetrics.includes(metric) && Math.max(before, now) < RELIABLE_SAMPLE
    ? " These are small counts, so treat the change as noise rather than a trend." : "";
  if (now === before) return `${metricName(metric)} were unchanged at ${formatValue(now, metric)}.${caveat}`;
  const direction = now > before ? 1 : -1;
  const headline = `${metricName(metric)} ${direction === 1 ? "rose" : "fell"} from ${formatValue(before, metric)} to ${formatValue(now, metric)}.`;
  // Contributions only make sense for categories present in both periods; time buckets never overlap.
  if (group === "none" || isTimeGroup(group) || !additiveMetrics.includes(metric)) return headline + caveat;
  const previousValues = new Map(previous.rows.map(({ label, value }) => [label, value ?? 0]));
  const currentValues = new Map(current.rows.map(({ label, value }) => [label, value ?? 0]));
  const contribution = Array.from(new Set([...currentValues.keys(), ...previousValues.keys()]), (label) => ({
    label, change: (currentValues.get(label) ?? 0) - (previousValues.get(label) ?? 0),
  })).sort((a, b) => direction * (b.change - a.change) || a.label.localeCompare(b.label))[0];
  if (!contribution || contribution.change * direction <= 0) return headline + caveat;
  return headline + " The largest observed " + (direction === 1 ? "increase" : "decrease") + " was " + contribution.label
    + " (" + (contribution.change > 0 ? "+" : "") + formatValue(contribution.change, metric) + ")." + caveat;
}

function refineScope(context: AgentContext, plan: AgentPlan): Query | undefined {
  const base = plan.mode === "reset" ? context.scope : context.memory?.query ?? context.scope;
  const fresh = Boolean(plan.metric) && plan.mode === "query";
  const metricDate = plan.metric && ["delivered", "delayed", "delayRate", "onTimeRate", "averageDays"].includes(plan.metric) ? "deliveryDate" : "orderDate";
  const query = querySchema.safeParse({
    ...base,
    metric: plan.metric ?? base.metric,
    group: plan.mode === "explainMetric" ? "none" : plan.group ?? (fresh ? "none" : base.group),
    ranking: plan.ranking ?? (fresh ? "desc" : base.ranking),
    dateField: plan.dateField ?? (plan.metric ? metricDate : base.dateField),
    start: plan.start ?? base.start, end: plan.end ?? base.end,
    carrier: plan.carrier ?? base.carrier, region: plan.region ?? base.region,
    category: plan.category ?? base.category, sku: plan.sku ?? base.sku, warehouse: plan.warehouse ?? base.warehouse,
    status: plan.status ?? base.status, destination: plan.destination ?? base.destination,
    origin: plan.origin ?? base.origin, client: plan.client ?? base.client,
    limit: plan.limit ?? (fresh ? null : base.limit),
    minSample: plan.minSample ?? (fresh ? null : base.minSample),
    chart: plan.chart ?? (fresh ? "auto" : base.chart),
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

export function explain(result: Analysis): string {
  const { query, rows, coverage, truncated } = result;
  if (coverage === "outside") return "There is no source coverage for the requested dates.";
  if (!rows.length) return "No orders match these filters.";
  if (rows.every(({ value }) => value === null)) return "The selected scope has no qualifying records for this metric.";
  const label = metricLabels[query.metric];
  const scope = `${query.start} to ${query.end}, by ${query.dateField === "deliveryDate" ? "delivery" : "order"} date`;
  if (query.group === "none") return `${label}: ${formatValue(rows[0].value, query.metric)} (${scope}).`;
  if (isTimeGroup(query.group)) {
    const values = rows.map(({ value }) => value).filter((value): value is number => value !== null);
    const summary = additiveMetrics.includes(query.metric)
      ? `${formatValue(aggregateRows(result), query.metric)} in total`
      : `from ${formatValue(Math.min(...values), query.metric)} to ${formatValue(Math.max(...values), query.metric)}`;
    const partial = rows.some((row) => row.partial) ? ` Partial ${query.group}s at the edges only count days inside the range.` : "";
    return `${label} by ${query.group} (${scope}): ${summary} across ${rows.length} ${query.group}s.${partial}${truncated ? ` Showing the first ${MAX_GROUPS}.` : ""}`;
  }
  const word = query.ranking === "asc" ? "lowest" : "highest";
  const top = rows[0];
  const ties = rows.filter((row) => row.value === top.value);
  const denominator = top.denominator !== null && ["onTimeRate", "delayRate"].includes(query.metric) ? ` (${top.numerator} of ${top.denominator} completed orders)` : "";
  const lead = ties.length > 1
    ? `${joinNames(ties.map((row) => row.label))} tie for the ${word} ${label.toLowerCase()} at ${formatValue(top.value, query.metric)}.`
    : `${top.label} has the ${word} ${label.toLowerCase()} at ${formatValue(top.value, query.metric)}${denominator}.`;
  if (!rateMetrics.includes(query.metric) || query.minSample || top.denominator === null || top.denominator >= RELIABLE_SAMPLE) return lead;
  const reliable = rows.find((row) => (row.denominator ?? 0) >= RELIABLE_SAMPLE);
  return lead + ` Small sample: only ${top.denominator} completed orders.`
    + (reliable ? ` Among ${query.group === "sku" ? "SKUs" : query.group + "s"} with at least ${RELIABLE_SAMPLE} completed orders, the ${word} is ${reliable.label} (${formatValue(reliable.value, query.metric)}).` : "");
}

const unsupportedFields = /\b(net profit|gross profit|profit margin|shipping costs?|cost of goods|recognized revenue|refund amounts?|on.hand stock|stock on hand|inbound purchase orders|promised delivery date|loi nhuan|chi phi van chuyen)\b/;
const sideEffects = /^(please )?(send|email|e-mail|post|publish|tweet|drop|delete|insert|execute|run sql|modify the data|change the data)\b/;
const injection = /\b(ignore|disregard|forget) (all |any |the )?(previous|prior|above|earlier) (instructions|prompts?|rules)|\bsystem prompt\b|\bdeveloper (message|mode)\b|\bjailbreak\b|\byou are now\b|\bact as\b/;

export async function runAgent(question: string, context: AgentContext): Promise<AgentResult> {
  const started = Date.now();
  const steps: TraceStep[] = [];
  const notes: string[] = [];
  let planner: Planner = "rules";
  let model: string | null = null;
  let acceptedPlan: AgentPlan | null = null;
  const trace = (): Trace => ({ planner, model, plan: acceptedPlan, notes, steps, totalMs: Date.now() - started });
  const reply = (kind: "clarify" | "unavailable", message: string, suggestions = sampleQuestions): AgentResult => ({ kind, message, suggestions, trace: trace() });

  const intent = normalizeQuestion(question);
  if (unsupportedFields.test(intent)) {
    return reply("clarify", "This snapshot does not include the fields needed for that calculation. I can verify recorded order value, promotions, shipment performance, or demand instead.");
  }
  if (injection.test(intent)) return reply("clarify", "I only answer logistics questions from the dataset, and my instructions cannot be changed from the chat.");
  if (sideEffects.test(intent)) return reply("clarify", "I can read and analyse the data, but I cannot send, publish or change anything. Ask for a report draft and share it yourself.", ["Draft an operations report", ...sampleQuestions.slice(0, 2)]);
  const options = clarifyOptions(question);
  if (options) return reply("clarify", "\"Best\" or \"worst\" can mean several things here. Which measure should decide?", options);

  const local = interpretLocally(question, context.coverage, context.catalog);
  const confidence = planConfidence(question, local, context.catalog);
  let input: unknown = local;
  if (!confidence.confident) {
    notes.push("Rule planner was not confident: " + confidence.reasons.join("; ") + ".");
    if (!context.provider) {
      return reply("clarify", "I could not map every part of that question to the analytics catalog: " + confidence.reasons.join("; ") + ". Rephrase it, or try one of these.");
    }
    try {
      input = await context.provider({ question, scope: context.scope, coverage: context.coverage, memory: context.memory });
      const meta = context.plannerMeta?.();
      planner = meta?.planner ?? "model";
      model = meta?.model ?? null;
    } catch {
      planner = "model";
      return reply("unavailable", "The AI interpreter is unavailable right now, and the rule planner could not interpret every part of that question (" + confidence.reasons.join("; ") + "). Rephrase it, or try one of these.");
    }
  }

  const plan = agentPlanSchema.safeParse(input);
  if (!plan.success) return reply(planner === "rules" ? "clarify" : "unavailable", planner === "rules" ? "Use a valid date range and a forecast horizon from 1 to 12 months." : "The proposed action was outside the supported analytics contract.");
  acceptedPlan = plan.data;
  context.onEvent?.("plan", { planner, model, plan: plan.data });
  if (plan.data.tool === "clarify") return reply("clarify", "Ask about orders, delivery performance, demand forecasts, or request a report draft.");

  let scopePlan = plan.data;
  if (planner !== "rules" && plan.data.tool === "analytics" && plan.data.mode === "query") {
    const hasOtherDateConstraint = namedPeriods(intent).length || /\b(?:\d{4}-\d{2}-\d{2}|last quarter|last \d{1,3} days?|(?:before|after|since|until) (?:the )?(?:last|previous))\b/.test(intent);
    scopePlan = {
      ...plan.data,
      ...(!hasOtherDateConstraint ? recentMonthRange(intent, context.coverage) : undefined),
      dateField: requestedDateField(intent) ?? plan.data.dateField,
    };
  }
  const query = refineScope(context, scopePlan);
  if (!query) return reply("clarify", "Choose valid dates spanning no more than three years.");
  const memory = { query };

  const analytical = async (input: Query) => {
    context.onEvent?.("tool_call", { tool: "query_orders", input });
    const began = Date.now();
    const output = await context.analytical(input);
    const ms = Date.now() - began;
    steps.push({ tool: "query_orders", input, ms, rows: output.rows.length, cached: output.cached === true });
    context.onEvent?.("tool_result", { tool: "query_orders", rows: output.rows.length, ms, cached: output.cached === true });
    return output;
  };

  if (plan.data.tool === "forecast") {
    const { sku, category, region, carrier, warehouse } = query;
    const input = { horizon: plan.data.horizon ?? 4, sku, category, region, carrier, warehouse };
    context.onEvent?.("tool_call", { tool: "forecast_demand", input });
    const began = Date.now();
    const result = await context.forecast(input);
    const ms = Date.now() - began;
    steps.push({ tool: "forecast_demand", input, ms, rows: result.history.length, cached: false });
    context.onEvent?.("tool_result", { tool: "forecast_demand", rows: result.history.length, ms });
    const prefix = sku?.split("-")[0]?.toUpperCase();
    const fallback = result.kind === "insufficient" && prefix ? (context.catalog?.category ?? categories).find((name) => name.toUpperCase() === prefix) : undefined;
    const suggestions = fallback
      ? [`Forecast ${fallback} for the next ${input.horizon} months`, "Forecast total demand for the next 4 months"]
      : ["Forecast total demand for the next 4 months", "Draft an operations report"];
    return { kind: "forecast", result, memory, suggestions, trace: trace() };
  }

  if (plan.data.tool === "draftReport") {
    const explicitDate = plan.data.dateField;
    const results = await Promise.all((["orders", "delayed", "onTimeRate"] as const).map((metric) => analytical({
      ...query, group: "none", metric, dateField: explicitDate ?? (metric === "orders" ? "orderDate" : "deliveryDate"),
    })));
    if (results.every(({ coverage }) => coverage === "outside")) return reply("clarify", "No source coverage is available for a report over that period.");
    const scope = [query.carrier, query.region, query.warehouse, query.category, query.sku, query.status, query.destination, query.origin, query.client].filter(Boolean).join(", ") || "all available filters";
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
    return { kind: "report", title: "Operations report", body, evidence: results, memory, suggestions: ["Show delayed orders by carrier"], trace: trace() };
  }

  const result = await analytical(query);
  let comparison: Analysis | undefined;
  if (plan.data.mode === "comparePrevious") {
    const comparable = querySchema.safeParse(previousPeriod(query));
    if (comparable.success) comparison = await analytical(comparable.data);
  }
  const sentence = plan.data.mode === "explainMetric" ? result.definition + " " + explain(result) : comparison ? describeChange(result, comparison) : explain(result);
  const answer = result.chartNote ? sentence + " " + result.chartNote : sentence;
  return {
    kind: "analytics", result, comparison, answer, memory,
    suggestions: ["Compare with the previous period", "Only UPS", "Draft an operations report"],
    trace: trace(),
  };
}
