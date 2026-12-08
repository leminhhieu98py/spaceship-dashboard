import { test } from "node:test";
import assert from "node:assert/strict";
import { readSse } from "../src/core/sse";
import { createEventStream } from "../src/server/stream";
import { openAnalyticsMcp } from "../src/server/mcp-client";
import { evidenceLinks, parseEvidenceHref } from "../src/core/citations";
import { defaultQuery, analyze } from "../src/core/analytics";
import { forecastSchema } from "../src/core/forecast";
import { fitInWorker } from "../src/server/fit-worker";
import { runAssistant } from "../src/server/assistant";
import { createDemoBackend, cachedAnalytics } from "../src/server/backend";

const coverage = { firstOrder: "2025-01-01", lastOrder: "2025-12-30", firstDelivery: "2025-01-02", lastDelivery: "2025-12-31", asOf: "2025-12-31" };

test("SSE sends progress before the computation resolves and terminates explicitly", async () => {
  let release!: () => void;
  const barrier = new Promise<void>((resolve) => { release = resolve; });
  const stream = createEventStream(async ({ emit }) => {
    emit("phase", { step: "planning" });
    await barrier;
    emit("text", { text: "Tháng 12 có 4 đơn giao trễ." });
    emit("done", {});
  });
  const reader = readSse(stream);
  assert.deepEqual((await reader.next()).value, { event: "phase", data: { step: "planning" } });
  release();
  assert.deepEqual((await reader.next()).value, { event: "text", data: { text: "Tháng 12 có 4 đơn giao trễ." } });
  assert.equal((await reader.next()).value?.event, "done");
  assert.equal((await reader.next()).done, true);
});

test("SSE decoder handles split UTF-8, CRLF, comments and multiple data lines", async () => {
  const source = new TextEncoder().encode(': heartbeat\r\nevent: text\r\ndata: {"text":\r\ndata: "giao trễ"}\r\n\r\nevent: done\r\ndata: {}\r\n\r\n');
  const frames = readSse(new ReadableStream({ start(controller) {
    for (const byte of source) controller.enqueue(Uint8Array.of(byte));
    controller.close();
  }}));
  const events = [];
  for await (const frame of frames) events.push(frame);
  assert.deepEqual(events, [{ event: "text", data: { text: "giao trễ" } }, { event: "done", data: {} }]);
});

test("web MCP gateway negotiates modern transport and returns computed facts", async () => {
  const mcp = await openAnalyticsMcp();
  try {
    const { dataset, metrics } = await mcp.catalog();
    assert.equal(dataset.count, 400);
    assert.ok(metrics.some(({ id }) => id === "delayRate"));
    const scope = defaultQuery(dataset.coverage);
    const result = await mcp.query({ ...scope, start: "2025-12-01", dateField: "deliveryDate", metric: "delayed" });
    assert.equal(result.rows[0].value, 4);
    assert.equal(result.query.dateField, "deliveryDate");
    assert.match(mcp.protocolVersion ?? "", /^2026-/);
    const forecast = await mcp.forecast({ horizon: 4, category: "CRAYON" });
    assert.equal(forecast.kind, "forecast");
  } finally { await mcp.close(); }
});

test("citation round trip preserves exact query, snapshot, and artifact focus", () => {
  const query = { ...defaultQuery(coverage), metric: "delayed" as const, group: "carrier" as const, region: "EU" };
  const result = { ...analyze([], query, coverage), rows: [{ label: "DHL", value: 2, numerator: 2, denominator: null }] };
  const link = evidenceLinks({ kind: "analytics", result, memory: { query }, answer: "Verified", suggestions: [] }, "fixture-v1")[0];
  assert.equal(link.href.startsWith("#evidence?"), true);
  assert.deepEqual(parseEvidenceHref(link.href), { kind: "analytics", query, version: "fixture-v1", focus: "chart" });
  assert.equal(parseEvidenceHref("#evidence?kind=analytics&version=a&focus=table"), undefined);
});

test("valid Unicode filters fit in the link and retain their original text", () => {
  const long = "漢".repeat(120);
  const query = { ...defaultQuery(coverage), carrier: long, region: long, category: long, sku: long, warehouse: long };
  const result = analyze([], query, coverage);
  const citation = evidenceLinks({ kind: "analytics", result, answer: "Verified", memory: { query }, suggestions: [] }, "fixture-v1")[0];
  assert.deepEqual(parseEvidenceHref(citation.href), { kind: "analytics", version: "fixture-v1", focus: "table", query });
});

test("partial comparisons and sparse forecasts still expose the evidence that exists", () => {
  const query = { ...defaultQuery(coverage), start: "2026-01-01", end: "2026-01-31" };
  const back = { ...query, start: "2025-12-01", end: "2025-12-31" };
  const result = analyze([], query, coverage);
  const comparison = analyze([], back, coverage);
  const refs = evidenceLinks({ kind: "analytics", result, comparison, answer: "Partial", memory: { query }, suggestions: [] }, "fixture-v1");
  assert.deepEqual(refs.map(({ title }) => title), ["Open previous period data"]);
  const input = forecastSchema.parse({ horizon: 4, sku: "CRAYON-0008" });
  const history = [{ month: "2025-12", units: 0 }];
  const sparse = evidenceLinks({ kind: "forecast", result: { kind: "insufficient", input, history, activeMonths: 0, message: "No history" }, memory: { query }, suggestions: [] }, "fixture-v1");
  assert.deepEqual(sparse.map(({ title }) => title), ["Open historical demand"]);
});

test("aborting a forecast terminates the active fitting worker", async () => {
  const input = forecastSchema.parse({ horizon: 4, category: "CRAYON" });
  const history = Array.from({ length: 12 }, (_, index) => ({ month: "2025-" + String(index + 1).padStart(2, "0"), units: 11 + index }));
  const cancellation = new AbortController();
  const work = fitInWorker(history, input, cancellation.signal);
  cancellation.abort(new Error("Stopped by caller"));
  await assert.rejects(work, /Stopped by caller/);
});

test("unsupported and failed answers carry no evidence links", () => {
  assert.deepEqual(evidenceLinks({ kind: "clarify", message: "Missing data", suggestions: [] }, "fixture-v1"), []);
  assert.deepEqual(evidenceLinks({ kind: "unavailable", message: "MCP unavailable", suggestions: [] }, "fixture-v1"), []);
});

test("cancelling the response propagates an abort to the active task", async () => {
  let stopped!: () => void;
  const aborted = new Promise<void>((resolve) => { stopped = resolve; });
  const stream = createEventStream(async ({ emit, signal }) => {
    emit("phase", { step: "planning" });
    await new Promise<void>((resolve) => signal.addEventListener("abort", () => { stopped(); resolve(); }, { once: true }));
  });
  const reader = stream.getReader();
  await reader.read();
  await reader.cancel();
  await aborted;
});

test("assistant streams plan and tool events before the computed result", async () => {
  const events: string[] = [];
  let result: Record<string, unknown> = {};
  const emit = (type: string, data: object) => { events.push(type); if (type === "result") result = data as Record<string, unknown>; };
  await runAssistant({ question: "Which carrier has the highest delay rate?", scope: defaultQuery(coverage) }, { id: "s1", secret: "an-independent-32-byte-test-key!" },
    { emit, signal: new AbortController().signal }, async () => false);
  const order = ["plan", "tool_call", "tool_result", "text", "result", "done"].map((name) => events.indexOf(name));
  assert.ok(order.every((index, position) => index >= 0 && (position === 0 || index > order[position - 1])), events.join(","));
  assert.equal((result.trace as { planner: string }).planner, "rules");
});

test("repeated analytics queries are served from the result cache", async () => {
  const backend = await createDemoBackend();
  const query = { ...defaultQuery(backend.dataset.coverage), metric: "delayRate" as const, group: "carrier" as const };
  const analytical = cachedAnalytics(backend.dataset.version, backend.analytical);
  const first = await analytical(query);
  const second = await analytical(query);
  assert.equal(first.cached, undefined);
  assert.equal(second.cached, true);
  assert.deepEqual(second.rows, first.rows);
});
