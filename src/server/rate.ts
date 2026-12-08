import { createHash } from "node:crypto";
import { RequestError } from "./http";
import { plannerSettings } from "./provider";

const windows = new Map<string, { expires: number; count: number }>();
const windowSeconds = 60;

// Model budget. Deterministic answers never spend it; when it is spent the assistant degrades instead of failing.
const modelBudget = [
  { scope: "visitor", limit: 8, seconds: 60 },
  { scope: "global-minute", limit: 25, seconds: 60 },
  { scope: "global-day", limit: 900, seconds: 86_400 },
] as const;

function localLimit(key: string, limit: number, seconds = windowSeconds) {
  const now = Date.now();
  const existing = windows.get(key);
  if (existing && existing.expires > now) return ++existing.count <= limit;
  if (windows.size >= 2_000) {
    for (const [entry, value] of windows) if (value.expires <= now) windows.delete(entry);
    if (windows.size >= 2_000) return false;
  }
  windows.set(key, { expires: now + seconds * 1_000, count: 1 });
  return true;
}

/** Increments each counter atomically in one Upstash pipeline and reports whether every counter is within its limit. */
async function redisLimit(url: string, token: string, counters: { key: string; limit: number; seconds: number }[]) {
  const redis = new URL(url);
  if (redis.protocol !== "https:" || !redis.hostname.endsWith(".upstash.io")) throw new Error("Invalid hosted rate limiter.");
  const script = "local current = redis.call('INCR', KEYS[1]); if current == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end; return current";
  const response = await fetch(new URL("/pipeline", redis), {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(counters.map(({ key, seconds }) => ["EVAL", script, 1, key, seconds])),
    signal: AbortSignal.timeout(2_000), cache: "no-store",
  });
  if (!response.ok) throw new Error("The hosted rate limiter is unavailable.");
  const output = await response.json() as { result?: number }[];
  if (output.length !== counters.length || output.some((entry) => typeof entry?.result !== "number")) throw new Error("Invalid rate limiter response.");
  return counters.every(({ limit }, index) => output[index].result! <= limit);
}

function identityFor(request: Request, sessionId: string) {
  const ip = process.env.VERCEL ? request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() : undefined;
  return createHash("sha256").update(ip || sessionId).digest("hex");
}

export function configuredPlanner() {
  if (process.env.VERCEL && !((process.env.SESSION_SIGNING_SECRET?.length ?? 0) >= 32 && process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN)) return;
  return plannerSettings();
}

export function modelConfigured() {
  return Boolean(configuredPlanner());
}

export async function checkRate(request: Request, sessionId: string, operation: "ask" | "forecast" | "preview" | "overview" | "evidence") {
  const key = ["spaceship", operation, identityFor(request, sessionId)].join(":");
  const limit = operation === "overview" || operation === "ask" ? 60 : 30;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  let allowed: boolean;
  try {
    allowed = url && token ? await redisLimit(url, token, [{ key, limit, seconds: windowSeconds }]) : localLimit(key, limit);
  } catch {
    throw new RequestError(503, "Request capacity is temporarily unavailable.");
  }
  if (!allowed) throw new RequestError(429, "Too many requests. Try again in a minute.");
}

/** Reserves one model call. Returns false (never throws) so the assistant can degrade to the rule planner. */
export async function reserveModelCall(request: Request, sessionId: string) {
  const identity = identityFor(request, sessionId);
  const counters = modelBudget.map(({ scope, limit, seconds }) => ({
    key: ["spaceship", "model", scope, scope === "visitor" ? identity : "all"].join(":"), limit, seconds,
  }));
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  try {
    if (url && token) return await redisLimit(url, token, counters);
    return counters.every(({ key, limit, seconds }) => localLimit(key, limit, seconds));
  } catch {
    return false;
  }
}
