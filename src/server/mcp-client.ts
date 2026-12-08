import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { z } from "zod";
import { type Query } from "../core/analytics";
import { type ForecastInput } from "../core/forecast";
import { analysisResultSchema, forecastResultSchema, snapshotCatalogSchema } from "../core/evidence-contract";
import { localMcpFetch } from "./mcp-host";

export async function openAnalyticsMcp(signal?: AbortSignal) {
  const client = new Client({ name: "spaceship-web", version: "0.2.0" }, {
    versionNegotiation: { mode: { pin: "2026-07-28" } },
  });
  const endpoint = new URL("http://analytics.internal/mcp");
  const transport = new StreamableHTTPClientTransport(endpoint, {
    fetch: (url, init) => {
      const request = new Request(url, init);
      if (request.url !== endpoint.href) throw new Error("Unexpected MCP destination.");
      return localMcpFetch(request);
    },
  });

  try { await client.connect(transport, { signal, timeout: 3_000 }); }
  catch (error) { await client.close(); throw error; }

  async function call<T>(name: "snapshot_catalog" | "query_orders" | "forecast_demand", args: Record<string, unknown>, schema: z.ZodType<T>): Promise<T> {
    signal?.throwIfAborted();
    const response = await client.callTool({ name, arguments: args }, { signal, timeout: 9_000 });
    if (response.isError) throw new Error("MCP could not verify the requested information.");
    return schema.parse(response.structuredContent);
  }

  return {
    protocolVersion: client.getNegotiatedProtocolVersion(),
    catalog: () => call("snapshot_catalog", {}, snapshotCatalogSchema),
    query: (query: Query) => call("query_orders", query, analysisResultSchema),
    forecast: (request: ForecastInput) => call("forecast_demand", request, forecastResultSchema),
    close: () => client.close(),
  };
}
