import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";
import { readDataset, readAnalysis, readOverview, readHistory } from "../src/server/warehouse";
import { insertSnapshot, tenantPattern } from "../src/server/import-snapshot";
import { analyze, defaultQuery, overview } from "../src/core/analytics";
import { forecastSchema } from "../src/core/forecast";
import { parseOrders } from "../src/core/orders";

const workspace = "1edf1323-96f3-4d64-acd0-9236cd989b4f";
const other = "0241c60b-2989-409b-8645-48a42a63faba";
const id = "1b06be92-4c4b-43c6-98d9-5d6dc7d37cc2";
const secondId = "b8cf4253-4920-4fb6-9ae4-14939a257eef";
const migration = () => readFileSync(new URL("../supabase/migrations/202612070001_warehouse.sql", import.meta.url), "utf8");

test("database aggregation matches the demo and prevents access to another dataset", async () => {
  const db = new PGlite();
  try {
    await db.exec(migration());
    const dataset = parseOrders(readFileSync(new URL("../data/demo.csv", import.meta.url), "utf8"), "csv");
    const scope = { workspace, id };
    const different = { workspace: other, id: secondId };
    await db.query("INSERT INTO logistics.datasets (workspace_id, dataset_id, name, version, first_order, last_order, first_delivery, last_delivery, as_of, order_as_of, row_count, state) VALUES ($1,$2,'Demo','stable','2025-01-01','2025-12-30','2025-01-02','2025-12-31','2025-12-31','2025-12-31',400,'ready'), ($3,$4,'Private','private','2025-01-01','2025-12-30','2025-01-02','2025-12-31','2025-12-31',NULL,1,'ready')", [workspace, id, other, secondId]);
    await insertSnapshot(db, scope, dataset.orders);
    await insertSnapshot(db, different, [dataset.orders[0]]);
    await db.exec("CREATE ROLE reviewer_login; GRANT spaceship_reader TO reviewer_login");
    await db.query("INSERT INTO logistics.reader_scopes(login_role, workspace_id, dataset_id) VALUES ('reviewer_login',$1,$2)", [workspace, id]);
    await db.exec("SET ROLE reviewer_login");
    const grants = await db.query("SELECT dataset_id FROM logistics.reader_scopes");
    assert.deepEqual(grants.rows, [{ dataset_id: id }]);
    const meta = await readDataset(db, scope);
    assert.equal(meta.count, 400);
    await assert.rejects(readDataset(db, different), /not available/);
    const query = defaultQuery(meta.coverage);
    const result = await readOverview(db, scope, query, meta.coverage);
    assert.deepEqual(result.kpis, overview(dataset.orders, query).kpis);
    assert.deepEqual(result.performance, overview(dataset.orders, query, meta.coverage).performance);
    const late = await readAnalysis(db, scope, { ...query, start: "2025-12-01", dateField: "deliveryDate", metric: "delayed" }, meta.coverage);
    assert.equal(late.rows[0].value, 4);
    const orderValue = await readAnalysis(db, scope, { ...query, metric: "orderValue" }, meta.coverage);
    assert.equal(orderValue.rows[0].value, 13657.85);
    const rank = await readAnalysis(db, scope, { ...query, metric: "delayRate", group: "carrier" }, meta.coverage);
    assert.equal(rank.rows[0].label, "GLS");
    const sampled = { ...query, metric: "delayRate" as const, group: "carrier" as const, minSample: 20, limit: 3 };
    const sql = await readAnalysis(db, scope, sampled, meta.coverage);
    assert.deepEqual(sql.rows, analyze(dataset.orders, sampled, meta.coverage).rows);
    assert.deepEqual(sql.rows.map(({ label }) => label), ["USPS", "UPS", "Royal Mail"]);
    const origin = await readAnalysis(db, scope, { ...query, group: "origin", status: "in_transit" }, meta.coverage);
    assert.deepEqual(origin.rows, analyze(dataset.orders, { ...query, group: "origin", status: "in_transit" }, meta.coverage).rows);
    const history = await readHistory(db, scope, forecastSchema.parse({ horizon: 4, category: "CRAYON" }), meta.coverage);
    assert.equal(history[0].units, 60);
    assert.equal(history.at(-1)?.units, 16);
    const bi = await db.query<{ orders: number }>("SELECT sum(order_count)::int AS orders FROM warehouse.daily_logistics");
    assert.equal(bi.rows[0].orders, 400);
    const december = await db.query<{ late: number }>("SELECT sum(delayed_count)::int AS late FROM warehouse.daily_deliveries WHERE delivery_date BETWEEN '2025-12-01' AND '2025-12-31'");
    assert.equal(december.rows[0].late, 4);
    await assert.rejects(db.exec("DELETE FROM logistics.orders"), /permission denied/);
    await db.exec("RESET ROLE; CREATE ROLE bi_login; GRANT spaceship_bi_reader TO bi_login");
    await db.query("INSERT INTO logistics.reader_scopes(login_role, workspace_id, dataset_id) VALUES ('bi_login',$1,$2)", [other, secondId]);
    await db.exec("SET ROLE bi_login");
    const isolatedBi = await db.query("SELECT DISTINCT dataset_id FROM warehouse.daily_logistics");
    assert.deepEqual(isolatedBi.rows, [{ dataset_id: secondId }]);
    await assert.rejects(db.exec("SELECT order_id FROM logistics.orders"), /permission denied/);
  } finally { await db.close(); }
});

test("workspace and dataset identifiers follow the UUID contract", () => {
  assert.match(workspace, tenantPattern);
  assert.doesNotMatch("some-other-workspace", tenantPattern);
});
