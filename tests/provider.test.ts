import { test } from "node:test";
import assert from "node:assert/strict";
import { geminiProvider, groqProvider, openAIProvider, plannerSettings } from "../src/server/provider";
import { budgetedProvider, createPlanCache } from "../src/server/plan-cache";
import { checkRate } from "../src/server/rate";
import { interpretLocally } from "../src/core/agent";
import { defaultQuery } from "../src/core/analytics";
import type { Coverage } from "../src/core/orders";

const coverage: Coverage = { firstOrder: "2025-01-01", lastOrder: "2025-12-30", firstDelivery: "2025-01-02", lastDelivery: "2025-12-31", asOf: "2025-12-31" };
const request = { question: "Which carrier has the highest delay rate?", scope: defaultQuery(coverage), coverage };
const plan = interpretLocally(request.question, coverage);

test("provider sends a bounded strict schema and reads only completed structured output", async () => {
  const upstream: typeof fetch = async (url, options) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    const parameters = JSON.parse(String(options?.body));
    assert.equal(parameters.store, false);
    assert.equal(parameters.text.format.strict, true);
    assert.equal(parameters.text.format.schema.additionalProperties, false);
    assert.equal(parameters.text.format.schema.required.length, Object.keys(plan).length);
    assert.equal(parameters.max_output_tokens, 1000);
    assert.equal(JSON.parse(parameters.input).question, request.question);
    assert.ok(options?.signal);
    return Response.json({ status: "completed", output: [{ type: "reasoning" }, { type: "message", content: [{ type: "output_text", text: JSON.stringify(plan) }] }] });
  };
  assert.deepEqual(await openAIProvider("local-test-key", "test-model", upstream)(request), plan);
});

test("provider rejects an incomplete result and leaves execution to the server", async () => {
  const upstream: typeof fetch = async () => Response.json({ status: "incomplete", output: [] });
  await assert.rejects(openAIProvider("local-test-key", "test-model", upstream)(request), /complete model plan/);
});

test("a Gemini key selects Flash-Lite by default while demo mode disables external requests", () => {
  assert.deepEqual(plannerSettings({ GEMINI_API_KEY: "test-key" }), {
    name: "gemini", key: "test-key", model: "gemini-3.1-flash-lite",
  });
  assert.equal(plannerSettings({ GEMINI_API_KEY: "test-key", AI_PROVIDER: "demo" }), undefined);
  assert.equal(plannerSettings({ OPENAI_API_KEY: "test-key", OPENAI_MODEL: "test-model", AI_PROVIDER: "gemini" }), undefined);
});

test("Groq defaults to GPT-OSS 20B, escalates to 120B, and respects explicit provider and model selection", () => {
  const env = { GROQ_API_KEY: "groq-test-key", GEMINI_API_KEY: "gemini-test-key" };
  assert.deepEqual(plannerSettings(env), { name: "groq", key: "groq-test-key", model: "openai/gpt-oss-20b", fallbackModel: "openai/gpt-oss-120b" });
  assert.equal(plannerSettings({ ...env, GROQ_FALLBACK_MODEL: "none" })?.fallbackModel, null);
  assert.equal(plannerSettings({ ...env, AI_PROVIDER: "gemini" })?.name, "gemini");
  assert.equal(plannerSettings({ ...env, AI_PROVIDER: "demo" }), undefined);
  assert.equal(plannerSettings({ AI_PROVIDER: "groq", GEMINI_API_KEY: "gemini-test-key" }), undefined);
  assert.equal(plannerSettings({ ...env, AI_PROVIDER: "groq", GROQ_MODEL: "openai/gpt-oss-20b" })?.model, "openai/gpt-oss-20b");
});

test("Groq submits a bounded strict plan request without tools and parses the completed content", async () => {
  const upstream: typeof fetch = async (url, options) => {
    assert.equal(url, "https://api.groq.com/openai/v1/chat/completions");
    assert.equal(new Headers(options?.headers).get("authorization"), "Bearer groq-test-key");
    const payload = JSON.parse(String(options?.body));
    assert.equal(payload.model, "openai/gpt-oss-20b");
    assert.equal(payload.max_completion_tokens, 1_000);
    assert.equal(payload.tools, undefined);
    assert.equal(payload.response_format.type, "json_schema");
    assert.equal(payload.response_format.json_schema.strict, true);
    assert.equal(payload.response_format.json_schema.schema.additionalProperties, false);
    assert.equal(payload.response_format.json_schema.schema.required.length, Object.keys(plan).length);
    assert.equal(payload.messages[0].role, "system");
    assert.equal(payload.messages[1].role, "user");
    assert.equal(JSON.parse(payload.messages[1].content).question, request.question);
    assert.ok(options?.signal);
    return Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(plan) } }] });
  };
  assert.deepEqual(await groqProvider("groq-test-key", "openai/gpt-oss-20b", upstream)(request), plan);
});

test("Groq discards truncated plans even if their content looks valid", async () => {
  const upstream: typeof fetch = async () => Response.json({ choices: [{ finish_reason: "length", message: { content: JSON.stringify(plan) } }] });
  await assert.rejects(groqProvider("groq-test-key", "openai/gpt-oss-20b", upstream)(request), /complete model plan/);
});

test("Gemini returns a schema-bound plan without tools, persistent interactions, or credentials in the URL", async () => {
  const upstream: typeof fetch = async (url, options) => {
    assert.equal(url, "https://generativelanguage.googleapis.com/v1beta/interactions");
    assert.equal(new Headers(options?.headers).get("x-goog-api-key"), "local-test-key");
    assert.equal(new Headers(options?.headers).get("api-revision"), "2026-05-20");
    const payload = JSON.parse(String(options?.body));
    assert.equal(payload.model, "gemini-3.1-flash-lite");
    assert.equal(payload.store, false);
    assert.equal(payload.tools, undefined);
    assert.equal(payload.generation_config.max_output_tokens, 1000);
    assert.equal(payload.response_format.mime_type, "application/json");
    assert.equal(payload.response_format.schema.additionalProperties, false);
    assert.equal(JSON.parse(payload.input).question, request.question);
    return Response.json({ status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: JSON.stringify(plan) }] }] });
  };
  assert.deepEqual(await geminiProvider("local-test-key", "gemini-3.1-flash-lite", upstream)(request), plan);
});

test("Gemini rejects incomplete or non-structured responses", async () => {
  const upstream: typeof fetch = async () => Response.json({ status: "requires_action", steps: [] });
  await assert.rejects(geminiProvider("local-test-key", "gemini-3.1-flash-lite", upstream)(request), /complete model plan/);
});

test("Gemini accepts a response just before 60 seconds and cancels a slower request", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  t.mock.method(AbortSignal, "timeout", (delay: number) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(new DOMException("Request timed out", "TimeoutError")), delay);
    return controller.signal;
  });

  const response = Response.json({ status: "completed", steps: [{ type: "model_output", content: [{ type: "text", text: JSON.stringify(plan) }] }] });
  let responseDelay = 59_999;
  let requestSignal: AbortSignal | null | undefined;
  const upstream: typeof fetch = async (_url, options) => new Promise((resolve, reject) => {
    requestSignal = options?.signal;
    requestSignal?.addEventListener("abort", () => reject(requestSignal?.reason), { once: true });
    setTimeout(() => resolve(response), responseDelay);
  });
  const provider = geminiProvider("local-test-key", "gemini-3.1-flash-lite", upstream);

  const justInTime = provider(request);
  t.mock.timers.tick(59_999);
  assert.deepEqual(await justInTime, plan);

  responseDelay = 60_001;
  const timedOut = assert.rejects(provider(request), { name: "TimeoutError" });
  t.mock.timers.tick(60_000);
  assert.equal(requestSignal?.aborted, true);
  await timedOut;
});

test("Groq escalates to the next model when the first returns an invalid plan", async () => {
  const models: string[] = [];
  const upstream: typeof fetch = async (_url, options) => {
    const payload = JSON.parse(String(options?.body));
    models.push(payload.model);
    const content = payload.model === "openai/gpt-oss-20b" ? JSON.stringify({ tool: "analytics" }) : JSON.stringify(plan);
    return Response.json({ choices: [{ finish_reason: "stop", message: { content } }] });
  };
  let used = "";
  const result = await groqProvider("groq-test-key", ["openai/gpt-oss-20b", "openai/gpt-oss-120b"], upstream, undefined, undefined, (model) => { used = model; })(request);
  assert.deepEqual(result, plan);
  assert.deepEqual(models, ["openai/gpt-oss-20b", "openai/gpt-oss-120b"]);
  assert.equal(used, "openai/gpt-oss-120b");
});

test("a cached plan is reused without another model call and the budget gate blocks new calls", async () => {
  let calls = 0;
  const base = async () => { calls++; return plan; };
  const cache = createPlanCache();
  const gate = budgetedProvider({ base, model: "openai/gpt-oss-20b", cache, version: "v1", reserve: async () => true });
  assert.deepEqual(await gate.provider(request), plan);
  assert.equal(gate.meta().planner, "model");
  assert.deepEqual(await gate.provider({ ...request, question: "  which carrier has the highest delay rate " }), plan);
  assert.equal(gate.meta().planner, "cache");
  assert.equal(calls, 1);
  const closed = budgetedProvider({ base, model: "openai/gpt-oss-20b", cache: createPlanCache(), version: "v1", reserve: async () => false });
  await assert.rejects(closed.provider(request), /budget/);
  assert.equal(calls, 1);
});

test("invalid model output is never cached", async () => {
  const cache = createPlanCache();
  let calls = 0;
  const gate = budgetedProvider({ base: async () => { calls++; return { tool: "unexpected" }; }, model: "m", cache, version: "v1", reserve: async () => true });
  await gate.provider(request);
  await gate.provider(request);
  assert.equal(calls, 2);
});

test("deterministic questions do not hit the request limit during a review session", async () => {
  const req = new Request("http://localhost:3000/api/assistant", { method: "POST" });
  for (let index = 0; index < 30; index++) await checkRate(req, "reviewer-session", "ask");
});
