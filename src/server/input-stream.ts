import { parse } from "csv-parse";
import type { Readable } from "node:stream";
import { orderValues } from "./import-snapshot";
import { csvColumns, locateRows, type Format, type Order } from "../core/orders";

const MAX_LINE = 20_000;
const MAX_JSON = 20 * 1024 * 1024;

export async function* readInputRows(source: Readable, format: Format): AsyncGenerator<unknown> {
  if (format === "csv") {
    const parser = parse({ columns: csvColumns, bom: true, skip_empty_lines: true, max_record_size: MAX_LINE, trim: true });
    const failed = (error: Error) => parser.destroy(error);
    source.on("error", failed);
    try { yield* source.pipe(parser); } finally { source.off("error", failed); source.destroy(); parser.destroy(); }
    return;
  }

  source.setEncoding("utf8");
  let pending = "";
  if (format === "json") {
    let size = 0;
    for await (const chunk of source) {
      size += Buffer.byteLength(chunk);
      if (size > MAX_JSON) throw new Error("JSON input is limited to 20 MiB. Use CSV or NDJSON for larger imports.");
      pending += chunk;
    }
    yield* locateRows(JSON.parse(pending.replace(/^\uFEFF/, "")));
    return;
  }

  for await (const chunk of source) {
    const lines = (pending + chunk).split("\n");
    pending = lines.pop() ?? "";
    for (const line of lines) {
      if (line.length > MAX_LINE) throw new Error("An NDJSON record exceeded its size limit.");
      const text = line.replace(/^\uFEFF/, "").trim();
      if (text) yield JSON.parse(text);
    }
    if (pending.length > MAX_LINE) throw new Error("An NDJSON record exceeded its size limit.");
  }
  const last = pending.replace(/^\uFEFF/, "").trim();
  if (last) yield JSON.parse(last);
}

export function copyRow(order: Order) {
  return orderValues(order).map((value) => value === null ? "" : '"' + String(value).replace(/"/g, '""') + '"').join(",") + "\n";
}
