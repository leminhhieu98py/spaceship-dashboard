import { runAgent } from "../core/agent";
import { evidenceLinks } from "../core/citations";
import type { Query } from "../core/analytics";
import { decodeMemory, encodeMemory } from "./memory";
import { openAnalyticsMcp } from "./mcp-client";
import { budgetedProvider, sharedPlanCache } from "./plan-cache";
import { configuredPlanner } from "./rate";
import { geminiProvider, groqProvider, openAIProvider } from "./provider";

type Stream = { emit: (type: string, data: object) => void; signal: AbortSignal };

export async function runAssistant(
  input: { question: string; scope: Query; memory?: string },
  session: { id: string; secret: string },
  { emit, signal }: Stream,
  reserveModelCall: () => Promise<boolean>,
) {
  emit("phase", { step: "planning" });
  const mcp = await openAnalyticsMcp(signal);
  try {
    const { dataset, catalog, metrics } = await mcp.catalog();
    const binding = session.id + ":" + dataset.version;
    const memory = input.memory ? decodeMemory(input.memory, binding, session.secret) : undefined;
    const planner = configuredPlanner();
    const gate = planner && budgetedProvider({
      model: planner.model,
      cache: sharedPlanCache,
      version: dataset.version,
      reserve: reserveModelCall,
      base: (request, onModel) => {
        if (planner.name === "groq") {
          const models = planner.fallbackModel ? [planner.model, planner.fallbackModel] : [planner.model];
          return groqProvider(planner.key, models, fetch, signal, metrics, onModel)(request);
        }
        const single = planner.name === "gemini" ? geminiProvider : openAIProvider;
        return single(planner.key, planner.model, fetch, signal, metrics)(request);
      },
    });
    const result = await runAgent(input.question, {
      scope: input.scope,
      coverage: dataset.coverage,
      catalog,
      memory,
      provider: gate ? gate.provider : undefined,
      plannerMeta: gate ? gate.meta : undefined,
      onEvent: (type, data) => {
        emit(type, data);
        if (type === "tool_call") emit("phase", { step: "tool" in data && data.tool === "forecast_demand" ? "forecast_demand" : "query_orders" });
      },
      analytical: (query) => mcp.query(query),
      forecast: (selection) => mcp.forecast(selection),
    });
    signal.throwIfAborted();
    const text = result.kind === "analytics" ? result.answer
      : result.kind === "report" ? "Your report draft is ready. Review the evidence before sharing."
      : result.kind === "forecast" ? (result.result.kind === "insufficient" ? result.result.message : "Demand forecast calculated from historical order quantities.")
      : result.message;
    for (const part of text.match(/.{1,64}(?:\s|$)|.{1,64}/gu) ?? []) emit("text", { text: part });
    const citations = evidenceLinks(result, dataset.version);
    const payload = "memory" in result ? { ...result, memory: encodeMemory(result.memory, binding, session.secret) } : result;
    emit("result", { ...payload, citations, dataset: { version: dataset.version, asOf: dataset.coverage.asOf } });
    emit("done", {});
  } finally { await mcp.close(); }
}
