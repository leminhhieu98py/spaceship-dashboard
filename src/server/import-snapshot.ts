import type { Order } from "../core/orders";
import type { Scope, SQL } from "./warehouse";

export const tenantPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export const orderColumns = "client_id, order_id, order_date, delivery_date, status, carrier, destination, origin, sku, category, region, warehouse, quantity, order_value_usd, is_promotion";

export function orderValues(order: Order) {
  return [
    order.clientId, order.orderId, order.orderDate, order.deliveryDate, order.status, order.carrier, order.destination,
    order.origin, order.sku, order.category, order.region, order.warehouse, order.quantity, order.orderValueUsd, order.isPromotion,
  ];
}

export async function insertSnapshot(db: SQL, scope: Scope, orders: readonly Order[]) {
  for (let start = 0; start < orders.length; start += 500) {
    const batch = orders.slice(start, start + 500);
    const width = orderValues(batch[0]).length;
    const args = [scope.workspace, scope.id, ...batch.flatMap(orderValues)];
    const rows = batch.map((_, index) => {
      const offset = 3 + index * width;
      return `($1::uuid, $2::uuid, ${Array.from({ length: width }, (_, field) => `$${offset + field}`).join(",")})`;
    });
    await db.query(`INSERT INTO logistics.orders (workspace_id, dataset_id, ${orderColumns}) VALUES ${rows.join(",")}`, args);
  }
}
