import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Pool } from "pg";
import { analyze, defaultQuery, overview, type Analysis, type Overview, type Query } from "../core/analytics";
import { collectDemand, forecastSchema, type Forecast, type ForecastInput } from "../core/forecast";
import { parseOrders, type Order } from "../core/orders";
import { fitInWorker } from "./fit-worker";
import { tenantPattern } from "./import-snapshot";
import { readAnalysis, readCatalog, readDataset, readHistory, readOverview, type Catalog, type Dataset, type SQL } from "./warehouse";

export type Backend = {
  dataset: Dataset;
  catalog: Catalog;
  mode: "demo" | "postgres";
  analytical: (query: Query, signal?: AbortSignal) => Promise<Analysis>;
  overview: (query: Query) => Promise<Overview>;
  forecast: (selection: ForecastInput, signal?: AbortSignal) => Promise<Forecast>;
};

const catalogFields = ["carrier", "region", "category", "warehouse", "destination", "origin"] as const;

function demoCatalog(orders: readonly Order[]): Catalog {
  return Object.fromEntries(catalogFields.map((key) => [
    key, [...new Set(orders.map((order) => order[key]))].sort().slice(0, 120),
  ])) as Catalog;
}

export async function createDemoBackend(): Promise<Backend> {
  const content = await readFile(join(process.cwd(), "data/demo.csv"), "utf8");
  const { orders, coverage: observed } = parseOrders(content, "csv");
  const coverage = { ...observed, orderAsOf: "2025-12-31" };
  return {
    dataset: { name: "2025 logistics snapshot", version: createHash("sha256").update(content).digest("hex").slice(0, 12), count: orders.length, coverage },
    catalog: demoCatalog(orders),
    mode: "demo",
    analytical: async (query, signal) => { signal?.throwIfAborted(); return analyze(orders, query, coverage); },
    overview: async (query) => overview(orders, query, coverage),
    forecast: async (request, signal) => {
      signal?.throwIfAborted();
      const selection = forecastSchema.parse(request);
      return fitInWorker(collectDemand(orders, selection, coverage), selection, signal);
    },
  };
}

function postgresPool() {
  const value = process.env.DATABASE_URL;
  if (!value) throw new Error("Missing DATABASE_URL.");
  const url = new URL(value);
  if (url.protocol !== "postgres:" && url.protocol !== "postgresql:") throw new Error("DATABASE_URL must be a PostgreSQL URL.");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  for (const key of ["sslmode", "sslkey", "sslcert", "sslrootcert", "uselibpqcompat"]) url.searchParams.delete(key);
  return new Pool({
    connectionString: url.toString(),
    ssl: local && process.env.NODE_ENV !== "production" ? false : { rejectUnauthorized: true },
    application_name: "spaceship-dashboard",
    max: 4, connectionTimeoutMillis: 4_000, idleTimeoutMillis: 15_000,
    statement_timeout: 5_000, query_timeout: 6_000,
  });
}

let activePool: Pool | undefined;

async function createPostgresBackend(): Promise<Backend> {
  const workspace = process.env.APP_WORKSPACE_ID ?? "";
  const id = process.env.APP_DATASET_ID ?? "";
  if (!tenantPattern.test(workspace) || !tenantPattern.test(id)) throw new Error("Configure APP_WORKSPACE_ID and APP_DATASET_ID.");
  if (process.env.ALLOW_PUBLIC_SNAPSHOT !== "true") throw new Error("The PostgreSQL snapshot must be explicitly approved for public demo access.");
  const scope = { workspace, id };
  activePool ??= postgresPool();
  const pool = activePool;
  const db: SQL = { query: <T extends Record<string, unknown>>(sql: string, parameters?: unknown[]) => pool.query<T>(sql, parameters) };
  const dataset = await readDataset(db, scope);
  const catalog = await readCatalog(db, scope);
  return {
    dataset, catalog, mode: "postgres",
    analytical: async (query, signal) => {
      signal?.throwIfAborted();
      const result = await readAnalysis(db, scope, query, dataset.coverage);
      signal?.throwIfAborted();
      return result;
    },
    overview: (query) => readOverview(db, scope, query, dataset.coverage),
    forecast: async (request, signal) => {
      signal?.throwIfAborted();
      const selection = forecastSchema.parse(request);
      return fitInWorker(await readHistory(db, scope, selection, dataset.coverage), selection, signal);
    },
  };
}

/** LRU of computed analyses keyed by dataset version and the validated query. Snapshots are immutable, so entries never go stale. */
export function cachedAnalytics(version: string, analytical: Backend["analytical"], max = 500): Backend["analytical"] {
  const entries = new Map<string, Analysis>();
  return async (query, signal) => {
    const key = version + ":" + JSON.stringify(query);
    const hit = entries.get(key);
    if (hit) {
      entries.delete(key);
      entries.set(key, hit);
      return { ...hit, cached: true };
    }
    const result = await analytical(query, signal);
    entries.set(key, result);
    while (entries.size > max) entries.delete(entries.keys().next().value!);
    return result;
  };
}

let activeBackend: Promise<Backend> | undefined;
export function getBackend() {
  if (process.env.DATA_MODE && !["demo", "postgres"].includes(process.env.DATA_MODE)) throw new Error("DATA_MODE must be demo or postgres.");
  const create = process.env.DATA_MODE === "postgres" ? createPostgresBackend : createDemoBackend;
  activeBackend ??= create().then((backend) => ({ ...backend, analytical: cachedAnalytics(backend.dataset.version, backend.analytical) })).catch((error) => {
    activeBackend = undefined;
    throw error;
  });
  return activeBackend;
}

let initialOverview: Promise<Overview> | undefined;
export function getInitialOverview(backend: Backend) {
  initialOverview ??= backend.overview(defaultQuery(backend.dataset.coverage)).catch((error) => {
    initialOverview = undefined;
    throw error;
  });
  return initialOverview;
}
