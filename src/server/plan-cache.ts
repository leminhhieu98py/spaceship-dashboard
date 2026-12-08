import { createHash } from "node:crypto";
import { agentPlanSchema, type AgentContext } from "../core/agent";

type Provider = NonNullable<AgentContext["provider"]>;
type Request = Parameters<Provider>[0];
type Entry = { plan: unknown; model: string; expires: number };

/** Small in-process LRU for validated model plans. Each serverless instance keeps its own copy. */
export function createPlanCache(max = 500, ttlMs = 24 * 60 * 60 * 1000, now = Date.now) {
  const entries = new Map<string, Entry>();
  return {
    get(key: string) {
      const entry = entries.get(key);
      if (!entry) return;
      entries.delete(key);
      if (entry.expires <= now()) return;
      entries.set(key, entry);
      return entry;
    },
    set(key: string, plan: unknown, model: string) {
      entries.delete(key);
      entries.set(key, { plan, model, expires: now() + ttlMs });
      while (entries.size > max) entries.delete(entries.keys().next().value!);
    },
  };
}
export type PlanCache = ReturnType<typeof createPlanCache>;
export const sharedPlanCache = createPlanCache();

export function planCacheKey(request: Request, version: string) {
  const question = request.question.toLowerCase().replace(/\s+/g, " ").replace(/[?.!\s]+$/u, "").trim();
  return createHash("sha256").update(JSON.stringify([version, question, request.scope, request.memory?.query ?? null])).digest("hex");
}

/**
 * Wraps a model provider with a plan cache and a call budget.
 * `reserve` returns false when the per-visitor or global model budget is spent; the caller then degrades safely.
 */
export function budgetedProvider({ base, model, cache, version, reserve }: {
  base: (request: Request, onModel: (model: string) => void) => Promise<unknown>;
  model: string;
  cache: PlanCache;
  version: string;
  reserve: () => Promise<boolean>;
}) {
  let meta: { planner: "model" | "cache"; model: string | null } = { planner: "model", model: null };
  const provider: Provider = async (request) => {
    const key = planCacheKey(request, version);
    const hit = cache.get(key);
    if (hit) {
      meta = { planner: "cache", model: hit.model };
      return hit.plan;
    }
    if (!(await reserve())) throw new Error("The model budget is spent for now.");
    let used = model;
    const plan = await base(request, (name) => { used = name; });
    meta = { planner: "model", model: used };
    if (agentPlanSchema.safeParse(plan).success) cache.set(key, plan, used);
    return plan;
  };
  return { provider, meta: () => meta };
}
