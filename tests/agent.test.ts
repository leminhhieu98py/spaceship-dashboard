import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseOrders } from "../src/core/orders";
import { defaultQuery, analyze } from "../src/core/analytics";
import { runAgent, interpretLocally, planConfidence } from "../src/core/agent";
import { fitForecast, forecastMonths } from "../src/core/forecast";
import { decodeMemory, encodeMemory } from "../src/server/memory";

const dataset = () => {
  const data = parseOrders(readFileSync(new URL("../data/demo.csv", import.meta.url), "utf8"), "csv");
  return { ...data, coverage: { ...data.coverage, orderAsOf: "2025-12-31" } };
};
const context = () => {
  const { orders, coverage } = dataset();
  return { scope: defaultQuery(coverage), coverage, analytical: async (plan: Parameters<typeof analyze>[1]) => analyze(orders, plan, coverage), forecast: async (input: Parameters<typeof fitForecast>[1]) => fitForecast(orders, input, coverage) };
};

test("late last month uses the most recent complete demo month and delivery dates", async () => {
  const result = await runAgent("How many orders were delivered late last month?", context());
  assert.equal(result.kind, "analytics");
  if (result.kind !== "analytics") return;
  assert.equal(result.result.rows[0].value, 4);
  assert.equal(result.result.query.dateField, "deliveryDate");
  assert.equal(result.result.query.start, "2025-12-01");
});

test("an AI plan cannot change the reference month or date basis requested for late deliveries", async () => {
  const question = "How many orders were delivered late last month?";
  const ctx = context();
  const expectedPlan = interpretLocally(question, ctx.coverage);
  for (const deviation of [
    { dateField: "orderDate" },
    { start: "2025-11-01", end: "2025-11-30" },
  ]) {
    const result = await runAgent(question, { ...ctx, provider: async () => ({ ...expectedPlan, ...deviation }) });
    assert.equal(result.kind, "analytics");
    if (result.kind !== "analytics") return;
    assert.equal(result.result.query.dateField, "deliveryDate");
    assert.equal(result.result.query.start, "2025-12-01");
    assert.equal(result.result.query.end, "2025-12-31");
    assert.equal(result.result.rows[0].value, 4);
  }
});

test("an explicit request to use order dates takes precedence over the delivery metric default", async () => {
  const ctx = context();
  const question = "How many orders were delivered late last month by order date?";
  const provider = async () => ({ ...interpretLocally(question, ctx.coverage), dateField: "deliveryDate" });
  const result = await runAgent(question, { ...ctx, provider });
  assert.equal(result.kind, "analytics");
  if (result.kind !== "analytics") return;
  assert.equal(result.result.query.dateField, "orderDate");
  assert.equal(result.result.rows[0].value, 3);
});

test("a follow-up narrows a previous structured query to UPS without losing grouping", async () => {
  const initial = await runAgent("Show delayed orders by week in the last 3 months", context());
  assert.equal(initial.kind, "analytics");
  if (initial.kind !== "analytics") return;
  const next = await runAgent("Only UPS", { ...context(), memory: initial.memory });
  assert.equal(next.kind, "analytics");
  if (next.kind !== "analytics") return;
  assert.equal(next.result.query.carrier, "UPS");
  assert.equal(next.result.query.group, "week");
  assert.equal(next.result.query.start, "2025-10-01");
});

test("a fresh order intent resets the date field and both late-delivery phrasings use delivery date", async () => {
  const first = await runAgent("How many orders were delayed last month?", context());
  assert.equal(first.kind, "analytics");
  if (first.kind !== "analytics") return;
  assert.equal(first.result.query.dateField, "deliveryDate");
  assert.equal(first.result.rows[0].value, 4);
  const fresh = await runAgent("Show total orders for last month", { ...context(), memory: first.memory });
  assert.equal(fresh.kind, "analytics");
  if (fresh.kind !== "analytics") return;
  assert.equal(fresh.result.query.dateField, "orderDate");
  assert.equal(fresh.result.rows[0].value, 24);
});

test("an order coverage watermark excludes an incomplete month despite later delivery events", () => {
  const scoped = { firstOrder: "2025-01-01", lastOrder: "2025-09-12", firstDelivery: "2025-01-03", lastDelivery: "2025-09-30", asOf: "2025-09-30" };
  assert.equal(forecastMonths(scoped).through, "2025-08-31");
  assert.equal(forecastMonths({ ...scoped, orderAsOf: "2025-09-30" }).through, "2025-09-30");
});

test("unknown model tools and extra permission fields cannot reach computation", async () => {
  for (const unsupported of [{ tool: "unexpected_tool" }, { ...interpretLocally("total orders", context().coverage), workspaceId: "other" }]) {
    let calls = 0;
    const result = await runAgent("orders excluding GLS", {
      ...context(),
      provider: async () => unsupported,
      analytical: async (input) => { calls++; return context().analytical(input); },
    });
    assert.equal(result.kind, "unavailable");
    assert.equal(calls, 0);
  }
});

test("an unrecognized direct action stays outside the tool catalog", async () => {
  const result = await runAgent("Send a shipment report to my carrier", context());
  assert.equal(result.kind, "clarify");
});

test("commercial metrics are computed and unavailable profit is not inferred by a provider", async () => {
  const total = await runAgent("What was the total order value?", context());
  assert.equal(total.kind, "analytics");
  if (total.kind !== "analytics") return;
  assert.equal(total.result.rows[0].value, 13657.85);
  let interpreted = false;
  const missing = await runAgent("What is our net profit after shipping costs?", {
    ...context(), provider: async () => { interpreted = true; return {}; },
  });
  assert.equal(interpreted, false);
  assert.equal(missing.kind, "clarify");
  if (missing.kind === "clarify") assert.match(missing.message, /does not include/);
});

test("the deterministic mode recognizes Vietnamese late-delivery questions", async () => {
  const result = await runAgent("Có bao nhiêu đơn giao trễ tháng trước?", context());
  assert.equal(result.kind, "analytics");
  if (result.kind === "analytics") assert.equal(result.result.rows[0].value, 4);
});

test("requesting the lowest delay rate ranks actual completed carriers in ascending order", async () => {
  const result = await runAgent("Which carrier has the lowest delay rate?", context());
  assert.equal(result.kind, "analytics");
  if (result.kind !== "analytics") return;
  assert.equal(result.result.rows[0].label, "DPD");
  assert.match(result.answer, /lowest delay rate/);
});

test("question date parsing respects explicit quarters and named calendar months", async () => {
  const quarter = await runAgent("How many orders in Q4 2025?", context());
  assert.equal(quarter.kind, "analytics");
  if (quarter.kind === "analytics") assert.equal(quarter.result.rows[0].value, 74);
  const month = await runAgent("How many orders were delivered late in December 2025?", context());
  assert.equal(month.kind, "analytics");
  if (month.kind === "analytics") {
    assert.equal(month.result.query.start, "2025-12-01");
    assert.equal(month.result.rows[0].value, 4);
  }
});

test("definition questions cite the same metric and its explicit denominator", async () => {
  const result = await runAgent("How is the on-time delivery rate calculated?", context());
  assert.equal(result.kind, "analytics");
  if (result.kind === "analytics") {
    assert.match(result.answer, /divided by completed orders/);
    assert.equal(result.result.query.metric, "onTimeRate");
  }
});

test("report drafting uses scoped, computed evidence", async () => {
  const result = await runAgent("Draft an operations report", context());
  assert.equal(result.kind, "report");
  if (result.kind !== "report") return;
  assert.match(result.body, /Orders: 400/);
  assert.match(result.body, /2025-01-01/);
});

test("report evidence uses a separate date basis for orders and late deliveries", async () => {
  const ctx = context();
  const result = await runAgent("Draft an operations report for December 2025", ctx);
  assert.equal(result.kind, "report");
  if (result.kind !== "report") return;
  assert.match(result.body, /Orders: 24.*order date/);
  assert.match(result.body, /Late deliveries: 4.*delivery date/);
  assert.equal(result.evidence.find(({ query }) => query.metric === "delayed")?.query.dateField, "deliveryDate");
});

test("diagnosing late delivery change compares calendar months and attributes contribution", async () => {
  const result = await runAgent("Why did late deliveries increase?", context());
  assert.equal(result.kind, "analytics");
  if (result.kind !== "analytics") return;
  assert.equal(result.result.query.start, "2025-12-01");
  assert.equal(result.result.query.group, "carrier");
  assert.equal(result.result.query.dateField, "deliveryDate");
  assert.equal(result.comparison?.query.start, "2025-11-01");
  assert.equal(result.comparison?.query.end, "2025-11-30");
  assert.match(result.answer, /rose from 3 to 4/);
});

test("memory validates purpose, expiry, content and owning session", () => {
  const ctx = context();
  const secret = "an-independent-32-byte-test-key!";
  const data = { query: ctx.scope };
  const token = encodeMemory(data, "session-one", secret, 1_000);
  assert.deepEqual(decodeMemory(token, "session-one", secret, 1_010), data);
  assert.equal(decodeMemory(token, "session-two", secret, 1_010), undefined);
  assert.equal(decodeMemory(token + "a", "session-one", secret, 1_010), undefined);
  assert.equal(decodeMemory(token, "session-one", secret, 86_401_001), undefined);
});

test("forecast declines sparse SKU and fits a category with visible validation", () => {
  const { orders, coverage } = dataset();
  const sparse = fitForecast(orders, { horizon: 4, sku: "CRAYON-0008", category: null }, coverage);
  assert.equal(sparse.kind, "insufficient");
  const forecast = fitForecast(orders, { horizon: 4, sku: null, category: "CRAYON" }, coverage);
  assert.equal(forecast.kind, "forecast");
  if (forecast.kind !== "forecast") return;
  assert.equal(forecast.history.length, 12);
  assert.deepEqual(forecast.values.map(({ month }) => month), ["2026-01", "2026-02", "2026-03", "2026-04"]);
  assert.ok(forecast.scores.length >= 3);
  assert.ok(forecast.scores.every((x) => x.folds >= 3 && x.mae >= 0));
  assert.equal(forecast.planningUnits, Math.ceil(forecast.values.reduce((sum, x) => sum + x.units, 0)));
});

test("model search picks a linear trend for a clean trend without looking into held-out months", () => {
  const { coverage, orders } = dataset();
  const template = orders[0];
  const synthetic = Array.from({ length: 12 }, (_, index) => ({
    ...template,
    orderId: String(index),
    orderDate: `2025-${String(index + 1).padStart(2, "0")}-01`,
    quantity: 10 + index * 2,
    status: "delivered" as const,
  }));
  const forecast = fitForecast(synthetic, { horizon: 2, sku: null, category: null }, coverage);
  assert.equal(forecast.kind, "forecast");
  if (forecast.kind !== "forecast") return;
  assert.equal(forecast.method, "linear");
  assert.deepEqual(forecast.values.map(({ units }) => units), [34, 36]);
});

test("local planner resolves a bare year and reports missing coverage instead of the default scope", async () => {
  const ctx = context();
  const plan = interpretLocally("Show orders in 2027", ctx.coverage);
  assert.equal(plan.start, "2027-01-01");
  assert.equal(plan.end, "2027-12-31");
  const result = await runAgent("Show orders in 2027", ctx);
  assert.equal(result.kind, "analytics");
  if (result.kind === "analytics") {
    assert.equal(result.result.coverage, "outside");
    assert.match(result.answer, /no source coverage/i);
  }
});

test("local planner parses top N over a categorical dimension", async () => {
  const ctx = context();
  const plan = interpretLocally("Top 5 destinations by order volume", ctx.coverage);
  assert.equal(plan.group, "destination");
  assert.equal(plan.metric, "orders");
  assert.equal(plan.limit, 5);
  const result = await runAgent("Top 5 destinations by order volume", ctx);
  assert.equal(result.kind, "analytics");
  if (result.kind === "analytics") assert.equal(result.result.rows.length, 5);
});

test("local planner applies a minimum sample before ranking", async () => {
  const ctx = context();
  const question = "Which carrier has the highest delay rate with at least 20 deliveries?";
  assert.equal(interpretLocally(question, ctx.coverage).minSample, 20);
  const result = await runAgent(question, ctx);
  assert.equal(result.kind, "analytics");
  if (result.kind === "analytics") {
    assert.equal(result.result.rows[0].label, "USPS");
    assert.ok(result.result.rows.every(({ denominator }) => (denominator ?? 0) >= 20));
  }
});

test("an explicit chart request is honoured when it fits the result", async () => {
  const ctx = context();
  const result = await runAgent("Show revenue by category as a pie chart", ctx);
  assert.equal(result.kind, "analytics");
  if (result.kind === "analytics") {
    assert.equal(result.result.query.chart, "donut");
    assert.equal(result.result.chart, "donut");
  }
  const rate = await runAgent("Show delay rate by carrier as a pie chart", ctx);
  assert.equal(rate.kind, "analytics");
  if (rate.kind === "analytics") {
    assert.equal(rate.result.chart, "hbar");
    assert.match(rate.answer, /pie chart does not suit/i);
  }
});

test("month versus month compares the later month with the earlier one", async () => {
  const result = await runAgent("delays in December 2025 vs November 2025", context());
  assert.equal(result.kind, "analytics");
  if (result.kind !== "analytics") return;
  assert.equal(result.result.query.start, "2025-12-01");
  assert.equal(result.comparison?.query.start, "2025-11-01");
  assert.equal(result.comparison?.query.end, "2025-11-30");
});

test("ambiguous best carrier asks which measure to use", async () => {
  const result = await runAgent("Which carrier is the best?", context());
  assert.equal(result.kind, "clarify");
  assert.ok(result.suggestions.includes("Which carrier has the lowest delay rate?"));
  assert.ok(result.suggestions.includes("Which carrier has the most orders?"));
});

test("unrecognised numbers and exclusions lower planner confidence", () => {
  const coverage = context().coverage;
  for (const question of ["orders above 50 units", "orders excluding UPS", "orders between 3 and 5 days"]) {
    assert.equal(planConfidence(question, interpretLocally(question, coverage)).confident, false, question);
  }
  for (const question of ["Show delayed orders by week for the last 3 months", "Which carrier has the highest delay rate?", "How many orders were delivered late last month?", "Top 5 destinations by order volume", "How many orders in Q4 2025?"]) {
    assert.equal(planConfidence(question, interpretLocally(question, coverage)).confident, true, question);
  }
});

test("without a model an unconfident question is clarified, never answered from the default scope", async () => {
  let calls = 0;
  const ctx = context();
  const result = await runAgent("orders excluding UPS", { ...ctx, analytical: async (q) => { calls++; return ctx.analytical(q); } });
  assert.equal(result.kind, "clarify");
  assert.equal(calls, 0);
});

test("new dimensions group by origin and filter by status", async () => {
  const ctx = context();
  const result = await runAgent("orders by origin", ctx);
  assert.equal(result.kind, "analytics");
  if (result.kind === "analytics") {
    assert.equal(result.result.query.group, "origin");
    assert.equal(result.result.rows[0].label, "London, UK");
    assert.equal(result.result.rows[0].value, 54);
  }
  const transit = await runAgent("How many in transit orders by carrier?", ctx);
  assert.equal(transit.kind, "analytics");
  if (transit.kind === "analytics") {
    assert.equal(transit.result.query.status, "in_transit");
    assert.equal(transit.result.rows.reduce((sum, row) => sum + (row.value ?? 0), 0), 27);
  }
});

test("confident rule plans never call the model", async () => {
  let calls = 0;
  const provider = async () => { calls++; return {}; };
  for (const question of ["Show delayed orders by week for the last 3 months", "Which carrier has the highest delay rate?", "How many orders were delivered late last month?", "Forecast CRAYON for the next 4 months"]) {
    const result = await runAgent(question, { ...context(), provider });
    assert.notEqual(result.kind, "unavailable", question);
    assert.equal(result.trace.planner, "rules");
  }
  assert.equal(calls, 0);
});

test("a model failure on an unconfident question degrades to a safe reply without computation", async () => {
  let calls = 0;
  const ctx = context();
  const result = await runAgent("orders shipped to customers above 50 units", {
    ...ctx, provider: async () => { throw new Error("429"); }, analytical: async (q) => { calls++; return ctx.analytical(q); },
  });
  assert.equal(result.kind, "unavailable");
  assert.equal(calls, 0);
  assert.equal(result.trace.steps.length, 0);
});

test("a model plan records its planner, model and tool steps in the trace", async () => {
  const ctx = context();
  const question = "orders excluding nothing for UPS";
  const events: string[] = [];
  const result = await runAgent(question, {
    ...ctx,
    provider: async () => ({ ...interpretLocally("How many orders for UPS?", ctx.coverage) }),
    plannerMeta: () => ({ planner: "model", model: "openai/gpt-oss-20b" }),
    onEvent: (type) => events.push(type),
  });
  assert.equal(result.kind, "analytics");
  assert.equal(result.trace.planner, "model");
  assert.equal(result.trace.model, "openai/gpt-oss-20b");
  assert.equal(result.trace.steps[0].tool, "query_orders");
  assert.deepEqual(events, ["plan", "tool_call", "tool_result"]);
});

test("a full-year delivery-date query on a full-year dataset has full coverage", async () => {
  const result = await runAgent("What is the on-time delivery rate?", context());
  assert.equal(result.kind, "analytics");
  if (result.kind === "analytics") assert.equal(result.result.coverage, "full");
});

test("weekly buckets that extend past the range are marked partial and the answer states the total", async () => {
  const result = await runAgent("Show delayed orders by week for the last 3 months", context());
  assert.equal(result.kind, "analytics");
  if (result.kind !== "analytics") return;
  assert.equal(result.result.rows[0].label, "2025-09-29");
  assert.equal(result.result.rows[0].partial, true);
  assert.equal(result.result.rows[1].partial, undefined);
  assert.match(result.answer, /10 in total/);
  assert.match(result.answer, /2025-10-01 to 2025-12-31/);
  assert.match(result.answer, /partial/i);
});

test("ranking answers report ties instead of picking one label", async () => {
  const result = await runAgent("Top 5 destinations by order volume", context());
  assert.equal(result.kind, "analytics");
  if (result.kind === "analytics") assert.match(result.answer, /Boston, MA and Leeds, UK tie for the highest total orders at 15/);
});

test("rate rankings warn about small samples and name the leader with enough data", async () => {
  const result = await runAgent("Which carrier has the highest delay rate?", context());
  assert.equal(result.kind, "analytics");
  if (result.kind !== "analytics") return;
  assert.match(result.answer, /GLS/);
  assert.match(result.answer, /only 7 completed/);
  assert.match(result.answer, /USPS \(23\.9%\)/);
});

test("scalar answers state the period and the date basis", async () => {
  const result = await runAgent("How many orders were delivered late last month?", context());
  assert.equal(result.kind, "analytics");
  if (result.kind === "analytics") assert.equal(result.answer, "Delivered late: 4 (2025-12-01 to 2025-12-31, by delivery date).");
});

test("time-grouped comparisons report totals only, with a caveat for small counts", async () => {
  const result = await runAgent("Show delayed orders by week for the last 3 months compared with the previous period", context());
  assert.equal(result.kind, "analytics");
  if (result.kind !== "analytics") return;
  assert.match(result.answer, /fell from 15 to 10/);
  assert.doesNotMatch(result.answer, /largest/);
  assert.match(result.answer, /small counts/i);
});

test("forecast scores exponential smoothing and Holt alongside the baselines", () => {
  const { orders, coverage } = dataset();
  const forecast = fitForecast(orders, { horizon: 4, sku: null, category: "CRAYON" }, coverage);
  assert.equal(forecast.kind, "forecast");
  if (forecast.kind !== "forecast") return;
  const methods = forecast.scores.map(({ method }) => method);
  for (const method of ["naive", "movingAverage", "linear", "exponential", "holt"]) assert.ok(methods.includes(method as never), method);
  const exponential = forecast.scores.find(({ method }) => method === "exponential")!;
  assert.ok(exponential.alpha! > 0 && exponential.alpha! < 1);
  assert.ok(forecast.scores.every(({ rmse, mae }) => rmse >= mae));
});

test("forecast returns an 80% interval and a safety stock at a 95% service level", () => {
  const { orders, coverage } = dataset();
  const forecast = fitForecast(orders, { horizon: 4, sku: null, category: "CRAYON" }, coverage);
  assert.equal(forecast.kind, "forecast");
  if (forecast.kind !== "forecast") return;
  assert.ok(forecast.values.every(({ units, low, high }) => low <= units && units <= high && low >= 0));
  assert.ok(forecast.values[3].high - forecast.values[3].low > forecast.values[0].high - forecast.values[0].low);
  assert.equal(forecast.serviceLevel, 0.95);
  assert.ok(forecast.safetyStock > 0);
  assert.equal(forecast.recommendedUnits, forecast.planningUnits + forecast.safetyStock);
});

test("a sparse SKU forecast suggests its product category", async () => {
  const result = await runAgent("Predict demand for SKU CRAYON-0008 for the next 4 months", context());
  assert.equal(result.kind, "forecast");
  if (result.kind !== "forecast") return;
  assert.equal(result.result.kind, "insufficient");
  assert.equal(result.suggestions[0], "Forecast CRAYON for the next 4 months");
});
