import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";
import { dateFields, groupNames, metricDefinitions, metricLabels, metricNames, querySchema } from "../core/analytics";
import { forecastSchema } from "../core/forecast";
import { analysisResultSchema, forecastResultSchema, snapshotCatalogSchema } from "../core/evidence-contract";
import { getBackend, type Backend } from "./backend";

type LoadBackend = () => Promise<Backend>;
const hints = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

function response(result: Record<string, unknown>) {
  return { content: [{ type: "text" as const, text: JSON.stringify(result) }], structuredContent: result };
}

function toCaller(callback: () => Promise<Record<string, unknown>>) {
  return callback().then(response).catch(() => ({
    content: [{ type: "text" as const, text: "The requested evidence is unavailable." }],
    isError: true,
  }));
}

export function createAnalyticsServer(backend: LoadBackend) {
  const server = new McpServer({ name: "spaceship-analytics", version: "0.2.0" }, { capabilities: { tools: {} } });
  server.registerTool("snapshot_catalog", {
    title: "Logistics snapshot catalog", description: "Read the authorized snapshot, metric definitions and supported filters.",
    inputSchema: z.strictObject({}), outputSchema: snapshotCatalogSchema, annotations: hints,
  }, () => toCaller(async () => {
    const { dataset, catalog } = await backend();
    const metrics = metricNames.map((id) => ({ id, title: metricLabels[id], definition: metricDefinitions[id] }));
    return { dataset, catalog, metrics, dimensions: groupNames, dateFields };
  }));
  server.registerTool("query_orders", {
    title: "Query logistics orders", description: "Run a bounded read-only aggregation against the server-selected snapshot.",
    inputSchema: querySchema, outputSchema: analysisResultSchema, annotations: hints,
  }, (input, context) => toCaller(async () => (await backend()).analytical(querySchema.parse(input), context.mcpReq.signal)));
  server.registerTool("forecast_demand", {
    title: "Forecast order demand", description: "Fit and compare allowed forecasting models against monthly order demand.",
    inputSchema: forecastSchema, outputSchema: forecastResultSchema, annotations: hints,
  }, (input, context) => toCaller(async () => (await backend()).forecast(forecastSchema.parse(input), context.mcpReq.signal)));
  return server;
}

const handler = createMcpHandler(() => createAnalyticsServer(getBackend), { legacy: "reject" });

export function localMcpFetch(request: Request) {
  return handler.fetch(request);
}
