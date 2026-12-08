import { z } from "zod";
import { InvalidDataset, mappingSchema, parseOrders } from "@/core/orders";
import { failed, readJson, success, validateBrowserRequest } from "@/server/http";
import { checkRate } from "@/server/rate";

export const runtime = "nodejs";
const previewSchema = z.object({
  format: z.enum(["csv", "json", "ndjson"]),
  content: z.string().min(1).max(400_000),
  mapping: mappingSchema.optional(),
}).strict();

export async function POST(request: Request) {
  try {
    validateBrowserRequest(request, process.env.APP_ORIGIN);
    await checkRate(request, "data-preview", "preview");
    const { format, content, mapping } = previewSchema.parse(await readJson(request, 600_000));
    const { orders, duplicates, coverage } = parseOrders(content, format, mapping);
    return success({
      count: orders.length, duplicates, coverage,
      sample: orders.slice(0, 6).map(({ orderId, orderDate, deliveryDate, status, carrier, quantity }) => ({ orderId, orderDate, deliveryDate, status, carrier, quantity })),
    });
  } catch (error) {
    if (error instanceof InvalidDataset) return success({ error: "Fix the flagged rows and validate the file again.", issues: error.issues }, 422);
    return failed(error);
  }
}
