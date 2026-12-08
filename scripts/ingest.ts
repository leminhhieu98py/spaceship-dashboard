import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { extname } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { parseArgs } from "node:util";
import { Client } from "pg";
import { from as copyFrom } from "pg-copy-streams";
import { isCalendarDate, mappingSchema, normalizeOrder, type FieldMapping, type Format } from "../src/core/orders";
import { orderColumns, tenantPattern } from "../src/server/import-snapshot";
import { copyRow, readInputRows } from "../src/server/input-stream";

async function checksum(path: string) {
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(path)) hash.update(bytes);
  return hash.digest("hex");
}

async function* normalizeFile(path: string, format: Format, mapping: FieldMapping, expected: string) {
  const hash = createHash("sha256");
  const raw = async function* () {
    for await (const chunk of createReadStream(path)) {
      hash.update(chunk);
      yield chunk;
    }
  };
  let row = 0;
  for await (const input of readInputRows(Readable.from(raw()), format)) {
    row++;
    try { yield copyRow(normalizeOrder(input, mapping)); }
    catch (error) { throw new ImportInputError("Row " + row + ": " + (error instanceof Error ? error.message : "Invalid order.")); }
  }
  if (hash.digest("hex") !== expected) throw new ImportInputError("The input changed during import.");
}

class ImportInputError extends Error {}

async function main() {
  const { values, positionals } = parseArgs({
    options: { workspace: { type: "string" }, name: { type: "string" }, format: { type: "string" }, mapping: { type: "string" }, "order-through": { type: "string" } },
    allowPositionals: true,
  });
  const path = positionals[0];
  const workspace = values.workspace ?? "";
  const name = values.name?.trim() ?? "";
  const suffix = path ? extname(path).toLowerCase() : "";
  const chosen = values.format ?? (suffix === ".jsonl" ? "ndjson" : suffix.slice(1));
  const credentials = process.env.INGEST_DATABASE_URL;
  const orderThrough = values["order-through"] ?? null;
  if (orderThrough && !isCalendarDate(orderThrough)) throw new ImportInputError("Order coverage must be an ISO date.");
  if (!path || positionals.length !== 1 || !tenantPattern.test(workspace) || !name || name.length > 120 || !["csv", "json", "ndjson"].includes(chosen) || !credentials) {
    throw new ImportInputError("Provide a file, --workspace <uuid>, --name <label>, and INGEST_DATABASE_URL. Formats: csv, json, ndjson.");
  }
  let mapping: FieldMapping = {};
  if (values.mapping) {
    try { mapping = mappingSchema.parse(JSON.parse(values.mapping)); }
    catch { throw new ImportInputError("Field mapping must be a valid object with canonical field names."); }
  }
  const contentHash = await checksum(path);
  const version = createHash("sha256").update(JSON.stringify([1, chosen, contentHash, orderThrough, Object.entries(mapping).sort(([a], [b]) => a.localeCompare(b))])).digest("hex");
  const url = new URL(credentials);
  if (!["postgres:", "postgresql:"].includes(url.protocol)) throw new ImportInputError("INGEST_DATABASE_URL must use PostgreSQL.");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  for (const key of ["sslmode", "sslkey", "sslcert", "sslrootcert", "uselibpqcompat"]) url.searchParams.delete(key);
  const db = new Client({ connectionString: url.toString(), ssl: local ? false : { rejectUnauthorized: true }, connectionTimeoutMillis: 8_000, statement_timeout: 600_000, application_name: "spaceship-ingest" });
  await db.connect();
  try {
    await db.query("BEGIN");
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [workspace + ":" + version]);
    const existing = await db.query("SELECT dataset_id, row_count FROM logistics.datasets WHERE workspace_id = $1 AND version = $2 AND state = 'ready'", [workspace, version]);
    if (existing.rows.length) {
      await db.query("COMMIT");
      console.log(JSON.stringify({ state: "already-imported", workspace, dataset: existing.rows[0].dataset_id, orders: Number(existing.rows[0].row_count), version }));
      return;
    }
    await db.query("CREATE TEMP TABLE order_stage ON COMMIT DROP AS SELECT " + orderColumns + " FROM logistics.orders WHERE false");
    const intoStage = db.query(copyFrom("COPY order_stage (" + orderColumns + ") FROM STDIN WITH (FORMAT csv)"));
    await pipeline(Readable.from(normalizeFile(path, chosen as Format, mapping, contentHash)), intoStage);
    const conflict = await db.query("SELECT 1 FROM order_stage GROUP BY client_id, order_id HAVING count(DISTINCT (" + orderColumns + ")) > 1 LIMIT 1");
    if (conflict.rows.length) throw new ImportInputError("At least one order identifier has conflicting records. No snapshot was committed.");
    const summary = await db.query("SELECT count(*) AS incoming, count(DISTINCT (client_id, order_id)) AS accepted, min(order_date)::text AS first_order, max(order_date)::text AS last_order, min(delivery_date)::text AS first_delivery, max(delivery_date)::text AS last_delivery, greatest(max(order_date), max(delivery_date), $1::date)::text AS as_of FROM order_stage", [orderThrough]);
    const record = summary.rows[0];
    if (Number(record.accepted) === 0) throw new ImportInputError("No records were available for import.");
    if (orderThrough && orderThrough < record.last_order) throw new ImportInputError("Order coverage cannot end before the latest order date.");
    const id = randomUUID();
    await db.query(
      "INSERT INTO logistics.datasets (workspace_id, dataset_id, name, version, first_order, last_order, first_delivery, last_delivery, as_of, order_as_of, row_count, state) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,'loading')",
      [workspace, id, name, version, record.first_order, record.last_order, record.first_delivery, record.last_delivery, record.as_of, orderThrough, record.accepted],
    );
    await db.query("INSERT INTO logistics.orders (workspace_id, dataset_id, " + orderColumns + ") SELECT DISTINCT ON (client_id, order_id) $1::uuid, $2::uuid, " + orderColumns + " FROM order_stage ORDER BY client_id, order_id", [workspace, id]);
    await db.query("UPDATE logistics.datasets SET state = 'ready' WHERE workspace_id = $1 AND dataset_id = $2", [workspace, id]);
    await db.query("COMMIT");
    console.log(JSON.stringify({ state: "ready", workspace, dataset: id, orders: Number(record.accepted), identicalDuplicates: Number(record.incoming) - Number(record.accepted), version }));
  } catch (error) {
    await db.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally { await db.end(); }
}

void main().catch((error: unknown) => {
  const asDatabaseError = error as { code?: unknown };
  console.error(error instanceof ImportInputError ? error.message : "Import failed. Verify the database, migration, permissions and input format. Code: " + (typeof asDatabaseError.code === "string" ? asDatabaseError.code : "unknown"));
  process.exitCode = 1;
});
