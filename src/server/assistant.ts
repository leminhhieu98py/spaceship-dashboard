import { runAgent } from "../core/agent";
import { evidenceLinks } from "../core/citations";
import type { Query } from "../core/analytics";
import { decodeMemory, encodeMemory } from "./memory";
import { openAnalyticsMcp } from "./mcp-client";
import { configuredPlanner } from "./rate";
import { geminiProvider, groqProvider, openAIProvider } from "./provider";

type Stream = { emit: (type: string, data: object) => void; signal: AbortSignal };
const providers = { groq: groqProvider, gemini: geminiProvider, openai: openAIProvider };

export async function runAssistant(
  input: { question: string; scope: Query; memory?: string },
  session: { id: string; secret: string },
  { emit, signal }: Stream,
) {
  emit("phase", { step: "planning" });
  const mcp = await openAnalyticsMcp(signal);
  try {
    const { dataset, catalog, metrics } = await mcp.catalog();
    const binding = session.id + ":" + dataset.version;
    const memory = input.memory ? decodeMemory(input.memory, binding, session.secret) : undefined;
    const planner = configuredPlanner();
    const provider = planner && providers[planner.name](planner.key, planner.model, fetch, signal, metrics);
    const result = await runAgent(input.question, {
      scope: input.scope,
      coverage: dataset.coverage,
      catalog,
      memory,
      provider,
      analytical: (query) => { emit("phase", { step: "query_orders" }); return mcp.query(query); },
      forecast: (selection) => { emit("phase", { step: "forecast_demand" }); return mcp.forecast(selection); },
    });
    signal.throwIfAborted();
    const text = result.kind === "analytics" ? result.answer
      : result.kind === "report" ? "Your report draft is ready. Review the evidence before sharing."
      : result.kind === "forecast" ? (result.result.kind === "insufficient" ? result.result.message : "Demand forecast calculated from historical order quantities.")
      : result.message;
    for (const part of text.match(/.{1,64}(?:\s|$)|.{1,64}/gu) ?? []) emit("text", { text: part });
    const citations = evidenceLinks(result, dataset.version);
    const payload = "memory" in result ? { ...result, memory: encodeMemory(result.memory, binding, session.secret) } : result;
    emit("result", { ...payload, citations });
    emit("done", {});
  } finally { await mcp.close(); }
}
