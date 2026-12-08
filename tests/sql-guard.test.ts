// Parses every SQL statement the warehouse adapter can emit with the real PostgreSQL parser (libpg-query)
// and proves it is a single read-only SELECT over allowlisted relations and functions, with user values bound as parameters.
import { test } from "node:test";
import assert from "node:assert/strict";
import { parse } from "libpg-query";
import { emptyTotals, filterNames, groupNames, metricNames, querySchema, type Query } from "../src/core/analytics";
import { forecastSchema } from "../src/core/forecast";
import { readAnalysis, readCatalog, readDataset, readHistory, readOverview, type SQL } from "../src/server/warehouse";

const hostile = "x'); DROP TABLE logistics.orders; --";
const scope = { workspace: "1edf1323-96f3-4d64-acd0-9236cd989b4f", id: "1b06be92-4c4b-43c6-98d9-5d6dc7d37cc2" };
const coverage = { firstOrder: "2025-01-01", lastOrder: "2025-12-30", firstDelivery: "2025-01-02", lastDelivery: "2025-12-31", asOf: "2025-12-31" };
const relations = new Set(["logistics.orders", "logistics.datasets", ".grouped"]);
const functions = new Set(["count", "sum", "coalesce", "nullif", "to_char", "date_trunc", "lower", "json_build_object"]);

function recorder() {
  const statements: { sql: string; parameters: unknown[] }[] = [];
  const db: SQL = {
    query: async <T extends Record<string, unknown>>(sql: string, parameters: unknown[] = []) => {
      statements.push({ sql, parameters });
      // Grouped reads get no rows (finishAnalysis fills buckets); scalar reads get one totals row.
      return { rows: (sql.includes("AS label") ? [] : [{ ...emptyTotals(), name: "Demo", version: "v1", count: 1, coverage }]) as unknown as T[] };
    },
  };
  return { db, statements };
}

function walk(node: unknown, visit: (key: string, value: Record<string, unknown>) => void) {
  if (Array.isArray(node)) { for (const item of node) walk(item, visit); return; }
  if (!node || typeof node !== "object") return;
  for (const [key, value] of Object.entries(node)) {
    if (value && typeof value === "object" && !Array.isArray(value)) visit(key, value as Record<string, unknown>);
    walk(value, visit);
  }
}

async function inspect(sql: string, parameters: unknown[]) {
  assert.ok(!sql.includes(hostile) && !sql.includes("DROP"), "user input must never be interpolated into SQL");
  const tree = await parse(sql);
  const statements = tree.stmts ?? [];
  assert.equal(statements.length, 1, "exactly one statement");
  assert.ok(statements[0].stmt && "SelectStmt" in statements[0].stmt, "statement must be a SELECT");
  walk(tree, (key, value) => {
    if (key === "RangeVar") assert.ok(relations.has(`${value.schemaname ?? ""}.${value.relname}`), `relation ${String(value.relname)}`);
    if (key === "FuncCall") {
      const names = (value.funcname as { String: { sval: string } }[]).map((part) => part.String.sval);
      assert.ok(functions.has(names.at(-1)!), `function ${names.join(".")}`);
    }
    for (const forbidden of ["InsertStmt", "UpdateStmt", "DeleteStmt", "CreateStmt", "DropStmt", "LockingClause", "IntoClause"]) assert.ok(key !== forbidden, forbidden);
  });
  if (parameters.includes(hostile)) assert.ok(sql.includes("$"), "hostile value travels as a bound parameter");
}

test("every analytics query shape compiles to a single parameterised SELECT over allowlisted relations", async () => {
  const filters = Object.fromEntries(filterNames.filter((name) => name !== "status").map((name) => [name, hostile]));
  let count = 0;
  for (const metric of metricNames) {
    for (const group of groupNames) {
      for (const dateField of ["orderDate", "deliveryDate"] as const) {
        const { db, statements } = recorder();
        const query: Query = querySchema.parse({ start: "2025-01-01", end: "2025-12-31", metric, group, dateField, limit: 3, minSample: 5, ...filters });
        await readAnalysis(db, scope, query, coverage);
        for (const { sql, parameters } of statements) { await inspect(sql, parameters); count++; }
      }
    }
  }
  assert.ok(count >= metricNames.length * groupNames.length * 2);
});

test("overview, history, catalog and dataset reads are also single parameterised SELECTs", async () => {
  const { db, statements } = recorder();
  const query = querySchema.parse({ start: "2025-01-01", end: "2025-12-31", carrier: hostile, region: hostile, status: "delayed" });
  await readOverview(db, scope, query, coverage);
  await readHistory(db, scope, forecastSchema.parse({ horizon: 4, sku: hostile, category: hostile }), coverage);
  await readCatalog(db, scope).catch(() => undefined);
  await readDataset(db, scope).catch(() => undefined);
  assert.ok(statements.length >= 10);
  for (const { sql, parameters } of statements) await inspect(sql, parameters);
});

test("the guard itself rejects writes, foreign relations, unlisted functions and stacked statements", async () => {
  await assert.rejects(inspect("DELETE FROM logistics.orders", []));
  await assert.rejects(inspect("SELECT * FROM auth.users", []));
  await assert.rejects(inspect("SELECT pg_sleep(10) FROM logistics.orders", []));
  await assert.rejects(inspect("SELECT 1 FROM logistics.orders; SELECT 2 FROM logistics.orders", []));
});
