import { test } from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import { readInputRows, copyRow } from "../src/server/input-stream";
import { normalizeOrder } from "../src/core/orders";

test("managed intake streams quoted CSV and NDJSON with a shared canonical order", async () => {
  const csv = Readable.from(["id,order_date,status,qty,destination\n", '1,2025-01-10,delivered,3,"Seattle, WA"\n']);
  const ndjson = Readable.from(['{"id":"1", "order_date":"2025-01-10","status":"delivered","qty":3,"destination":"Seattle, WA"}\n']);
  const all = async (input: Readable, format: "csv" | "ndjson") => {
    const rows = [];
    for await (const candidate of readInputRows(input, format)) rows.push(normalizeOrder(candidate));
    return rows;
  };
  const a = await all(csv, "csv");
  assert.deepEqual(a, await all(ndjson, "ndjson"));
  assert.match(copyRow(a[0]), /"Seattle, WA"/);
  assert.ok(copyRow(a[0]).includes('"2025-01-10",,"delivered"'));
});

test("MCP client lists read-only tools and takes the same analytics path", { timeout: 35_000 }, async () => {
  const transport = new StdioClientTransport({ command: process.execPath, args: ["--import", "tsx", "scripts/mcp.ts"], env: { DATA_MODE: "demo" }, cwd: process.cwd() });
  const client = new Client({ name: "spaceship-test", version: "1.0.0" });
  try {
    await client.connect(transport);
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(({ name }) => name).sort(), ["forecast_demand", "query_orders", "snapshot_catalog"]);
    const result = await client.callTool({ name: "query_orders", arguments: { start: "2025-12-01", end: "2025-12-31", dateField: "deliveryDate", metric: "delayed" } });
    const rows = (result.structuredContent as { rows: { value: number }[] }).rows;
    assert.equal(rows[0].value, 4);
    const predict = await client.callTool({ name: "forecast_demand", arguments: { category: "CRAYON", horizon: 4 } });
    assert.equal((predict.structuredContent as { kind: string }).kind, "forecast");
  } finally { await client.close(); }
});

test("streamed CSV rejects ambiguous IDs before either can be imported", async () => {
  const csv = Readable.from(["order_id,Order ID,order_date,status,qty\n", "first,second,2025-01-10,delivered,3\n"]);
  await assert.rejects(async () => {
    for await (const _candidate of readInputRows(csv, "csv")) {
      assert.fail("Read a row with ambiguous column names.");
    }
  }, /columns must be unique/i);
});
