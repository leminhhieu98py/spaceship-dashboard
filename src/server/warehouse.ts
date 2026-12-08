import {
  MAX_GROUPS, filterNames, finishAnalysis, isTimeGroup, performanceQuery, toKpis, queryCoverage, emptyTotals,
  type Overview, type Query, type Group, type Totals,
} from "../core/analytics";
import { buildHistory, forecastMonths, type ForecastSelection } from "../core/forecast";
import type { Coverage } from "../core/orders";

export type Scope = { workspace: string; id: string };
export type SQL = { query<T extends Record<string, unknown>>(text: string, parameters?: unknown[]): Promise<{ rows: T[] }> };
export type Dataset = { name: string; version: string; count: number; coverage: Coverage };
export type Catalog = Record<"carrier" | "region" | "category" | "warehouse" | "destination" | "origin", string[]>;

export async function readDataset(db: SQL, scope: Scope): Promise<Dataset> {
  const { rows } = await db.query<Dataset>(`SELECT name, version, row_count::int AS count,
    json_build_object('firstOrder', first_order::text, 'lastOrder', last_order::text,
      'firstDelivery', first_delivery::text, 'lastDelivery', last_delivery::text, 'asOf', as_of::text,
      'orderAsOf', coalesce(order_as_of, last_order)::text) AS coverage
    FROM logistics.datasets WHERE workspace_id = $1 AND dataset_id = $2 AND state = 'ready'`, [scope.workspace, scope.id]);
  if (!rows[0]) throw new Error("The configured dataset is not available.");
  return rows[0];
}

const dimensions = {
  carrier: "carrier", region: "region", category: "category", warehouse: "warehouse", sku: "sku",
  status: "status", destination: "destination", origin: "origin", client: "client_id",
} as const;
const catalogDimensions = ["carrier", "region", "warehouse", "category", "destination", "origin"] as const;
const aggregate = `count(*)::int AS orders,
  count(*) FILTER (WHERE delivery_date IS NOT NULL AND status = 'delivered')::int AS delivered,
  count(*) FILTER (WHERE delivery_date IS NOT NULL AND status = 'delayed')::int AS delayed,
  coalesce(sum(delivery_date - order_date) FILTER (WHERE delivery_date IS NOT NULL AND status IN ('delivered', 'delayed')), 0)::double precision AS duration,
  count(*) FILTER (WHERE status = 'exception')::int AS exceptions,
  coalesce(sum(quantity) FILTER (WHERE status <> 'canceled'), 0)::double precision AS quantity,
  coalesce(sum(order_value_usd * 100) FILTER (WHERE status <> 'canceled'), 0)::double precision AS "orderValueCents",
  count(order_value_usd) FILTER (WHERE status <> 'canceled')::int AS "valuedOrders",
  count(*) FILTER (WHERE status <> 'canceled' AND is_promotion)::int AS "promotionOrders",
  count(is_promotion) FILTER (WHERE status <> 'canceled')::int AS "promotionKnown"`;

export async function readCatalog(db: SQL, scope: Scope): Promise<Catalog> {
  const entries = await Promise.all(catalogDimensions.map(async (column) => {
    const { rows } = await db.query<{ label: string }>(
      `SELECT DISTINCT ${column} AS label FROM logistics.orders WHERE workspace_id = $1 AND dataset_id = $2 ORDER BY label LIMIT 120`,
      [scope.workspace, scope.id],
    );
    return [column, rows.map(({ label }) => label)] as const;
  }));
  return Object.fromEntries(entries) as Catalog;
}

function whereScope(scope: Scope, start: string, end: string, date: string, filters: Partial<Record<typeof filterNames[number], string | null>>) {
  const args: unknown[] = [scope.workspace, scope.id, start, end];
  let where = `workspace_id = $1 AND dataset_id = $2 AND ${date} BETWEEN $3::date AND $4::date`;
  for (const name of filterNames) {
    if (filters[name]) {
      args.push(filters[name]);
      where += ` AND lower(${dimensions[name]}) = lower($${args.length}::text)`;
    }
  }
  return { where, args };
}

function groupExpression(group: Group, date: string) {
  const groups: Record<Group, string> = {
    none: "'Total'::text", day: `${date}::text`, week: `date_trunc('week', ${date}::timestamp)::date::text`,
    month: `to_char(${date}, 'YYYY-MM')`, carrier: "carrier", destination: "destination", origin: "origin",
    status: "status", category: "category", warehouse: "warehouse", region: "region", sku: "sku", client: "client_id",
  };
  return groups[group];
}

const orderExpressions: Record<Query["metric"], string> = {
  orders: "orders", delivered: "delivered", delayed: "delayed", quantity: "quantity",
  onTimeRate: "delivered::double precision / nullif(delivered + delayed, 0)",
  delayRate: "delayed::double precision / nullif(delivered + delayed, 0)",
  averageDays: "duration / nullif(delivered + delayed, 0)",
  orderValue: 'CASE WHEN "valuedOrders" > 0 THEN "orderValueCents" END',
  averageOrderValue: '"orderValueCents" / nullif("valuedOrders", 0)',
  promotionOrders: 'CASE WHEN "promotionKnown" > 0 THEN "promotionOrders" END',
  promotionShare: '"promotionOrders"::double precision / nullif("promotionKnown", 0)',
};

// Mirrors sampleSize(toRow(...)) in core/analytics: denominator when the metric has one, otherwise the count itself.
const sampleExpressions: Record<Query["metric"], string> = {
  orders: "orders", delivered: "delivered", delayed: "delayed", quantity: "quantity",
  onTimeRate: "(delivered + delayed)", delayRate: "(delivered + delayed)", averageDays: "(delivered + delayed)",
  orderValue: '"valuedOrders"', averageOrderValue: '"valuedOrders"',
  promotionOrders: '"promotionKnown"', promotionShare: '"promotionKnown"',
};

export async function readAnalysis(db: SQL, scope: Scope, query: Query, coverage: Coverage) {
  if (queryCoverage(query, coverage) === "outside") return finishAnalysis(query, [], coverage);
  const date = query.dateField === "deliveryDate" ? "delivery_date" : "order_date";
  const { where, args } = whereScope(scope, query.start, query.end, date, query);
  const group = groupExpression(query.group, date);
  const direction = query.ranking === "asc" ? "ASC" : "DESC";
  const time = isTimeGroup(query.group);
  const sort = time ? "label" : `${orderExpressions[query.metric]} ${direction} NULLS LAST, label`;
  const categorical = !time && query.group !== "none";
  let sample = "";
  if (categorical && query.minSample) {
    args.push(query.minSample);
    sample = `WHERE ${sampleExpressions[query.metric]} >= $${args.length}::int`;
  }
  const cap = Math.min(categorical && query.limit ? query.limit : MAX_GROUPS, MAX_GROUPS);
  const { rows } = await db.query<Totals & { label: string; groups: number }>(
    `WITH grouped AS (SELECT ${group} AS label, ${aggregate}
     FROM logistics.orders WHERE ${where} ${query.group === "none" ? "" : "GROUP BY 1"})
     SELECT *, count(*) OVER ()::int AS groups FROM grouped ${sample} ORDER BY ${sort} LIMIT ${cap}`, args,
  );
  return finishAnalysis(query, rows.map(({ label, groups: _groups, ...totals }) => [label, totals]), coverage, rows[0]?.groups ?? 0);
}

export async function readOverview(db: SQL, scope: Scope, query: Query, coverage: Coverage): Promise<Overview> {
  const date = query.dateField === "deliveryDate" ? "delivery_date" : "order_date";
  const { where, args } = whereScope(scope, query.start, query.end, date, query);
  const state = queryCoverage(query, coverage);
  const [kpis, volume, carriers, breakdown, performance] = await Promise.all([
    state === "outside" ? Promise.resolve({ rows: [emptyTotals()] }) : db.query<Totals>(`SELECT ${aggregate} FROM logistics.orders WHERE ${where}`, args),
    readAnalysis(db, scope, { ...query, group: "month", metric: "orders" }, coverage),
    readAnalysis(db, scope, { ...query, group: "carrier", metric: "delayRate" }, coverage),
    readAnalysis(db, scope, { ...query, group: "status", metric: "orders" }, coverage),
    readAnalysis(db, scope, { ...query, ...performanceQuery }, coverage),
  ]);
  return {
    kpis: toKpis(kpis.rows[0]), volume: volume.rows, carriers: carriers.rows, breakdown: breakdown.rows,
    performance: performance.rows, scope: query, coverage: state,
  };
}

export async function readHistory(db: SQL, scope: Scope, input: ForecastSelection, coverage: Coverage) {
  const { from, through } = forecastMonths(coverage);
  const { where, args } = whereScope(scope, from, through, "order_date", input);
  const { rows } = await db.query<{ month: string; units: number }>(
    `SELECT to_char(order_date, 'YYYY-MM') AS month, sum(quantity)::double precision AS units
     FROM logistics.orders WHERE ${where} AND status <> 'canceled' GROUP BY 1 ORDER BY 1`, args,
  );
  return buildHistory(new Map(rows.map(({ month, units }) => [month, units])), coverage);
}
