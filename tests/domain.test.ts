import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseOrders, InvalidDataset } from "../src/core/orders";
import { analyze, overview, chooseChart, defaultQuery } from "../src/core/analytics";

const source = () => parseOrders(readFileSync(new URL("../data/demo.csv", import.meta.url), "utf8"), "csv");

const order = {
  orderId: "readable-1",
  orderDate: "2025-12-15",
  deliveryDate: "2025-12-17",
  status: "delivered",
  carrier: "UPS",
  sku: "PEN-1",
  category: "PENCIL",
  quantity: 4,
  warehouse: "WEST",
};

test("CSV keeps embedded commas, Unicode, CRLF and cleans normalized values", () => {
  const data = parseOrders("\uFEFForder_id,order_date,status,carrier,quantity,destination_city\r\na,2025-12-01,in transit,UPS,01,\"Paris, France\"\r\n", "csv");
  assert.equal(data.orders[0].destination, "Paris, France");
  assert.equal(data.orders[0].status, "in_transit");
  assert.equal(data.orders[0].quantity, 1);
});

test("JSON envelope, explicit mapping and newline-delimited JSON use one canonical contract", () => {
  const json = parseOrders(JSON.stringify({ data: { shipments: [{ ref: "1", order_placed: "2025-12-01", state: "canceled", pieces: "2" }] } }), "json", {
    orderId: "ref", orderDate: "order_placed", status: "state", quantity: "pieces",
  });
  const ndjson = parseOrders(JSON.stringify({ id: "1", order_date: "2025-12-01", status: "canceled", quantity: 2 }), "ndjson");
  assert.deepEqual(json.orders, ndjson.orders);
});

test("conflicts fail the batch and identical repeats are counted once", () => {
  assert.equal(parseOrders(JSON.stringify([order, order]), "json").duplicates, 1);
  assert.throws(() => parseOrders(JSON.stringify([order, { ...order, quantity: 5 }]), "json"), InvalidDataset);
});

test("impossible calendar dates and negative durations are rejected with bounded issues", () => {
  for (const altered of [{ orderDate: "2025-02-30" }, { deliveryDate: "2025-12-01" }]) {
    assert.throws(
      () => parseOrders(JSON.stringify([{ ...order, ...altered }]), "json"),
      (error) => error instanceof InvalidDataset && error.issues[0].row === 1,
    );
  }
});

test("demo snapshot reconciles totals, on-time rate and elapsed duration", () => {
  const { orders, coverage } = source();
  const result = overview(orders, defaultQuery(coverage));
  assert.equal(result.kpis.orders, 400);
  assert.equal(result.kpis.delivered, 304);
  assert.equal(result.kpis.delayed, 55);
  assert.equal(result.kpis.completed, 359);
  assert.equal(result.kpis.onTimeRate?.toFixed(4), "0.8468");
  assert.equal(result.kpis.averageDays?.toFixed(2), "3.69");
  assert.equal(result.kpis.exceptions, 11);
  assert.equal(result.volume.length, 12);
  assert.equal(result.performance.length, 12);
  assert.equal(result.performance.reduce((sum, row) => sum + row.numerator, 0), 304);
  assert.equal(result.performance.reduce((sum, row) => sum + (row.denominator ?? 0) - row.numerator, 0), 55);
});

test("December late deliveries use delivery date and ranking preserves denominators", () => {
  const { orders, coverage } = source();
  const scope = defaultQuery(coverage);
  const dec = analyze(orders, { ...scope, start: "2025-12-01", metric: "delayed", dateField: "deliveryDate" });
  assert.equal(dec.rows[0].value, 4);
  const carriers = analyze(orders, { ...scope, metric: "delayRate", group: "carrier" });
  assert.deepEqual(carriers.rows[0], { label: "GLS", value: 2 / 7, numerator: 2, denominator: 7 });
  assert.equal(carriers.chart, "hbar");
});

test("out-of-coverage, no matching orders and zero delay have different results", () => {
  const { orders, coverage } = source();
  const query = defaultQuery(coverage);
  assert.equal(analyze(orders, { ...query, start: "2026-01-01", end: "2026-01-31" }, coverage).coverage, "outside");
  assert.equal(analyze([], { ...query, metric: "delayRate" }, coverage).rows[0].value, null);
  assert.equal(analyze(orders, { ...query, carrier: "DPD", metric: "delayed" }, coverage).rows[0].value, 0);
});

test("semantic chart choice matches trend, ranking, composition and scalar questions", () => {
  assert.equal(chooseChart("month", "orders"), "line");
  assert.equal(chooseChart("month", "onTimeRate"), "line");
  assert.equal(chooseChart("week", "delayed"), "column");
  assert.equal(chooseChart("carrier", "delayRate"), "hbar");
  assert.equal(chooseChart("status", "orders"), "donut");
  assert.equal(chooseChart("none", "orders"), "metric");
});

test("query validation denies oversized ranges and unknown operators", async () => {
  const { querySchema } = await import("../src/core/analytics");
  assert.equal(querySchema.safeParse({ ...defaultQuery(source().coverage), group: "unregistered" }).success, false);
  assert.equal(querySchema.safeParse({ ...defaultQuery(source().coverage), start: "1990-01-01" }).success, false);
});

test("order values and promotion shares use recorded fields and keep missing values separate", () => {
  const { orders, coverage } = source();
  const query = defaultQuery(coverage);
  assert.equal(analyze(orders, { ...query, metric: "orderValue" }).rows[0].value, 13657.85);
  assert.equal(analyze(orders, { ...query, metric: "averageOrderValue" }).rows[0].denominator, 397);
  assert.equal(analyze(orders, { ...query, metric: "promotionOrders" }).rows[0].value, 22);
  assert.equal(analyze(orders, { ...query, metric: "promotionShare" }).rows[0].value, 22 / 397);
  const normalized = parseOrders(JSON.stringify([{ ...order, orderValueUsd: "0.00", isPromotion: false }, { ...order, orderId: "second" }]), "json");
  const average = analyze(normalized.orders, { ...query, metric: "averageOrderValue" }).rows[0];
  assert.equal(average.value, 0);
  assert.equal(average.denominator, 1);
  assert.equal(analyze(normalized.orders, { ...query, metric: "promotionShare" }).rows[0].value, 0);
});
