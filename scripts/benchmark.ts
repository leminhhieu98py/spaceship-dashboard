import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import { defaultQuery } from "../src/core/analytics";
import { readAnalysis, readDataset } from "../src/server/warehouse";

const scope = { workspace: "1edf1323-96f3-4d64-acd0-9236cd989b4f", id: "1b06be92-4c4b-43c6-98d9-5d6dc7d37cc2" };
const requested = Number(process.argv[2] ?? 1_000_000);
if (!Number.isSafeInteger(requested) || requested < 10_000 || requested > 2_000_000) throw new Error("Choose 10,000 to 2,000,000 orders.");
const percentile = (sample: number[], p: number) => [...sample].sort((a, b) => a - b)[Math.ceil(sample.length * p) - 1];

async function benchmark() {
  const db = new PGlite();
  const start = performance.now();
  try {
    await db.exec(readFileSync("supabase/migrations/202612070001_warehouse.sql", "utf8"));
    await db.query("INSERT INTO logistics.datasets (workspace_id, dataset_id, name, version, first_order, last_order, first_delivery, last_delivery, as_of, row_count, state) VALUES ($1,$2,'Benchmark','generated-v1','2025-01-01','2025-12-29','2025-01-03','2025-12-31','2025-12-31',$3,'ready')", [scope.workspace, scope.id, requested]);
    await db.query(`INSERT INTO logistics.orders
      SELECT $1, $2, 'Client ' || (g % 31), 'B-' || g, date '2025-01-01' + (g % 363),
        date '2025-01-03' + (g % 363), CASE WHEN g % 10 = 0 THEN 'delayed' ELSE 'delivered' END,
        'Carrier ' || (g % 12), 'Destination ' || (g % 47), 'Origin ' || (g % 9),
        'SKU-' || (g % 900), 'Category ' || (g % 8), 'Region ' || (g % 5), 'Warehouse ' || (g % 9), (g % 8) + 1,
        ((g % 9918) + 125)::numeric / 100, g % 14 = 0
      FROM generate_series(1, $3::integer) AS g`, [scope.workspace, scope.id, requested]);
    await db.exec("CREATE ROLE benchmark_login; GRANT spaceship_reader TO benchmark_login; ANALYZE logistics.orders");
    await db.query("INSERT INTO logistics.reader_scopes VALUES ('benchmark_login',$1,$2)", [scope.workspace, scope.id]);
    await db.exec("SET ROLE benchmark_login");
    const dataset = await readDataset(db, scope);
    const base = defaultQuery(dataset.coverage);
    const seedMs = Math.round(performance.now() - start);
    let t = performance.now();
    const scalar = await readAnalysis(db, scope, { ...base, metric: "delayed" }, dataset.coverage);
    const firstMs = Math.round(performance.now() - t);
    assert.equal(scalar.rows[0].value, Math.floor(requested / 10));

    const samples = [];
    for (let run = 0; run < 12; run++) {
      t = performance.now();
      const result = await readAnalysis(db, scope, { ...base, start: "2025-10-01", metric: "delayRate", group: "carrier" }, dataset.coverage);
      samples.push(performance.now() - t);
      assert.equal(result.rows.length, 12);
      assert.ok(result.rows.every(({ value, denominator }) => value !== null && denominator && denominator > 0));
    }
    console.log(JSON.stringify({
      engine: "PGlite with Postgres SQL and RLS", rows: requested, seedMs, firstUnfilteredScalarMs: firstMs,
      delayed: scalar.rows[0].value, repeatedQ4CarrierQueryMs: { runs: samples.length, p50: Math.round(percentile(samples, 0.50)), p95: Math.round(percentile(samples, 0.95)) },
    }, null, 2));
  } finally { await db.close(); }
}
void benchmark().catch((error) => { console.error(error); process.exitCode = 1; });
