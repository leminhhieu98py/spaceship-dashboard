import { parse } from "csv-parse/sync";
import { z } from "zod";

export const statuses = ["delivered", "delayed", "in_transit", "exception", "canceled"] as const;
export type OrderStatus = (typeof statuses)[number];
export type Order = {
  orderId: string;
  clientId: string;
  orderDate: string;
  deliveryDate: string | null;
  status: OrderStatus;
  carrier: string;
  destination: string;
  origin: string;
  sku: string;
  category: string;
  region: string;
  warehouse: string;
  quantity: number;
  orderValueUsd: number | null;
  isPromotion: boolean | null;
};

export type Coverage = {
  firstOrder: string;
  lastOrder: string;
  firstDelivery: string | null;
  lastDelivery: string | null;
  asOf: string;
  orderAsOf?: string;
};

export type Format = "csv" | "json" | "ndjson";
export type FieldMapping = Partial<Record<keyof Order, string>>;
export type DataIssue = { row: number; message: string };
export class InvalidDataset extends Error {
  constructor(public readonly issues: DataIssue[]) {
    super(issues[0]?.message ?? "The dataset is invalid.");
  }
}

const aliases: Record<keyof Order, string[]> = {
  orderId: ["order_id", "orderId", "id", "shipment_id", "tracking_id"],
  clientId: ["client_id", "clientId", "customer_id", "account_id"],
  orderDate: ["order_date", "orderDate", "ordered_at", "created_at", "ship_date"],
  deliveryDate: ["delivery_date", "deliveryDate", "delivered_at", "completed_at"],
  status: ["status", "order_status", "shipment_status", "state"],
  carrier: ["carrier", "courier", "shipping_provider"],
  destination: ["destination_city", "destination", "ship_to_city"],
  origin: ["origin_city", "origin", "ship_from_city"],
  sku: ["sku", "product_sku", "item_sku"],
  category: ["product_category", "productCategory", "category", "item_category"],
  region: ["region", "market", "destination_region"],
  warehouse: ["warehouse", "warehouse_id", "fulfillment_center"],
  quantity: ["quantity", "qty", "units", "item_count", "pieces"],
  orderValueUsd: ["order_value_usd", "orderValueUsd", "total_usd", "order_total_usd"],
  isPromotion: ["is_promo", "isPromotion", "promoted", "promotion"],
};

const statusAliases: Record<string, OrderStatus> = {
  delivered: "delivered", on_time: "delivered", complete: "delivered", completed: "delivered",
  delayed: "delayed", late: "delayed", delivered_late: "delayed",
  shipped: "in_transit", in_transit: "in_transit", pending: "in_transit",
  exception: "exception", failed: "exception", returned: "exception",
  canceled: "canceled", cancelled: "canceled",
};

const normalizedKey = (key: string) => key.replace(/[^a-z0-9]/gi, "").toLowerCase();
type InputRow = Record<string, unknown>;
const isRecord = (row: unknown): row is InputRow => row !== null && typeof row === "object" && !Array.isArray(row);
const inputText = (value: unknown) => typeof value === "string" || typeof value === "number" ? String(value).trim() : "";

export function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || value.startsWith("0000")) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

export const calendarDate = z.string().refine(isCalendarDate, "Use a valid ISO calendar date.");
export const mappingSchema = z.partialRecord(z.enum(Object.keys(aliases) as [keyof Order, ...(keyof Order)[]]), z.string().trim().min(1).max(100));
const constantText = z.string().max(120).regex(/^[^\u0000-\u001f\u007f]*$/u);

function dateInput(value: string): string {
  if (isCalendarDate(value)) return value;
  const prefix = value.slice(0, 10);
  if (isCalendarDate(prefix) && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value) && Number.isFinite(Date.parse(value)) && /(?:Z|[+-]\d{2}:\d{2})$/.test(value)) {
    return new Date(value).toISOString().slice(0, 10);
  }
  return "";
}

export function normalizeOrder(input: unknown, mapping: FieldMapping = {}): Order {
  if (!isRecord(input)) throw new Error("Expected a record of order fields.");
  const fields = new Map<string, unknown>();
  for (const [name, value] of Object.entries(input)) {
    const key = normalizedKey(name);
    if (fields.has(key)) throw new Error("Column names become ambiguous after normalization.");
    fields.set(key, value);
  }
  const raw = (field: keyof Order) => {
    if (mapping[field]) return fields.get(normalizedKey(mapping[field]));
    return aliases[field].map((alias) => fields.get(normalizedKey(alias))).find((value) => typeof value === "boolean" || inputText(value) !== "");
  };
  const read = (field: keyof Order) => inputText(raw(field));

  const orderId = read("orderId");
  if (!orderId || !constantText.safeParse(orderId).success) throw new Error("A valid order identifier is required.");
  const orderDate = dateInput(read("orderDate"));
  if (!orderDate) throw new Error("A valid order date is required.");
  const rawDeliveryDate = read("deliveryDate");
  const deliveryDate = rawDeliveryDate ? dateInput(rawDeliveryDate) : null;
  if (rawDeliveryDate && (!deliveryDate || deliveryDate < orderDate)) throw new Error("Delivery date must be valid and on or after order date.");
  const statusText = read("status").toLowerCase().replace(/[\s-]+/g, "_");
  if (!Object.hasOwn(statusAliases, statusText)) throw new Error("Status is missing or unsupported.");
  const status = statusAliases[statusText];
  const rawQuantity = read("quantity");
  const quantity = Number(rawQuantity);
  if (!/^\d+$/.test(rawQuantity) || !Number.isSafeInteger(quantity) || quantity < 1 || quantity > 1_000_000) {
    throw new Error("Quantity must be an integer between 1 and 1,000,000.");
  }
  const rawValue = read("orderValueUsd");
  const orderValueUsd = rawValue ? Number(rawValue) : null;
  if (rawValue && (!/^\d{1,8}(?:\.\d{1,2})?$/.test(rawValue) || orderValueUsd === null || orderValueUsd > 10_000_000)) {
    throw new Error("Order value must be a nonnegative USD amount with at most two decimal places.");
  }
  const rawPromotion = raw("isPromotion");
  const promotion = typeof rawPromotion === "boolean" ? String(rawPromotion) : inputText(rawPromotion).toLowerCase();
  if (promotion && !["1", "0", "true", "false", "yes", "no"].includes(promotion)) throw new Error("Promotion must be a boolean, 0, or 1.");
  const isPromotion = promotion ? ["1", "true", "yes"].includes(promotion) : null;
  const optional = (field: keyof Order) => {
    const value = read(field);
    if (!constantText.safeParse(value).success) throw new Error(`Invalid text in ${field}.`);
    return value || "Unknown";
  };
  return {
    orderId, orderDate, deliveryDate, status, quantity, orderValueUsd, isPromotion,
    clientId: optional("clientId"), carrier: optional("carrier"), destination: optional("destination"),
    origin: optional("origin"), sku: optional("sku"), category: optional("category"),
    region: optional("region"), warehouse: optional("warehouse"),
  };
}

export function locateRows(value: unknown, depth = 0): unknown[] {
  if (Array.isArray(value)) return value;
  if (isRecord(value) && depth < 3) {
    for (const name of ["orders", "shipments", "rows", "records", "data"]) {
      if (Object.hasOwn(value, name)) return locateRows(value[name], depth + 1);
    }
  }
  throw new Error("Use an array or an orders, shipments, rows, records, or data envelope.");
}

export function csvColumns(header: string[]) {
  if (new Set(header.map(normalizedKey)).size !== header.length) throw new Error("CSV columns must be unique.");
  return header;
}

export function coverageFor(orders: readonly Order[]): Coverage {
  let firstOrder = "";
  let lastOrder = "";
  let firstDelivery: string | null = null;
  let lastDelivery: string | null = null;
  for (const { orderDate, deliveryDate } of orders) {
    if (!firstOrder || orderDate < firstOrder) firstOrder = orderDate;
    if (orderDate > lastOrder) lastOrder = orderDate;
    if (deliveryDate && (!firstDelivery || deliveryDate < firstDelivery)) firstDelivery = deliveryDate;
    if (deliveryDate && (!lastDelivery || deliveryDate > lastDelivery)) lastDelivery = deliveryDate;
  }
  return { firstOrder, lastOrder, firstDelivery, lastDelivery, asOf: lastDelivery && lastDelivery > lastOrder ? lastDelivery : lastOrder };
}

export function parseOrders(content: string, format: Format, mapping: FieldMapping = {}) {
  let inputs: unknown[];
  const text = content.replace(/^\uFEFF/, "");
  try {
    if (format === "csv") {
      inputs = parse(text, {
        columns: csvColumns,
        skip_empty_lines: true,
        trim: true,
        max_record_size: 20_000,
      });
    } else {
      inputs = format === "json" ? locateRows(JSON.parse(text)) : text.split(/\r?\n/).flatMap((line, index) => {
        if (!line.trim()) return [];
        try { return [JSON.parse(line)]; } catch { throw new InvalidDataset([{ row: index + 1, message: "Invalid NDJSON record." }]); }
      });
    }
  } catch (error) {
    if (error instanceof InvalidDataset) throw error;
    throw new InvalidDataset([{ row: 0, message: `Invalid ${format.toUpperCase()} structure. Check the file and column names.` }]);
  }

  const orders = new Map<string, Order>();
  const issues: DataIssue[] = [];
  let duplicates = 0;
  for (const [index, input] of inputs.entries()) {
    try {
      const order = normalizeOrder(input, mapping);
      const key = JSON.stringify([order.clientId, order.orderId]);
      const previous = orders.get(key);
      if (previous && JSON.stringify(previous) !== JSON.stringify(order)) throw new Error("Conflicting records share an order identifier.");
      if (previous) duplicates++;
      else orders.set(key, order);
    } catch (error) {
      issues.push({ row: index + 1, message: error instanceof Error ? error.message : "Invalid record." });
      if (issues.length >= 20) break;
    }
  }
  if (issues.length > 0) throw new InvalidDataset(issues);
  if (!orders.size) throw new InvalidDataset([{ row: 0, message: "The file contains no orders." }]);
  const values = [...orders.values()];
  return { orders: values, duplicates, coverage: coverageFor(values) };
}
