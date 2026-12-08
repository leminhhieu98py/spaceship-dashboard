import { createHash } from "node:crypto";
import { RequestError } from "./http";
import { plannerSettings } from "./provider";

const windows = new Map<string, { expires: number; count: number }>();
const windowSeconds = 60;
const globalLimit = 75;

function localLimit(key: string, limit: number) {
  const now = Date.now();
  const existing = windows.get(key);
  if (existing && existing.expires > now) return ++existing.count <= limit;
  if (windows.size >= 2_000) {
    for (const [entry, value] of windows) if (value.expires <= now) windows.delete(entry);
    if (windows.size >= 2_000) return false;
  }
  windows.set(key, { expires: now + windowSeconds * 1_000, count: 1 });
  return true;
}

async function redisLimit(url: string, token: string, key: string, limit: number, chargeModel: boolean) {
  const redis = new URL(url);
  if (redis.protocol !== "https:" || !redis.hostname.endsWith(".upstash.io")) throw new Error("Invalid hosted rate limiter.");
  const script = "local current = redis.call('INCR', KEYS[1]); if current == 1 then redis.call('EXPIRE', KEYS[1], ARGV[1]) end; return current";
  const command = (counter: string) => ["EVAL", script, 1, counter, windowSeconds];
  const response = await fetch(new URL("/pipeline", redis), {
    method: "POST",
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: JSON.stringify(chargeModel ? [command(key), command("spaceship:global:ask")] : [command(key)]),
    signal: AbortSignal.timeout(2_000), cache: "no-store",
  });
  if (!response.ok) throw new Error("The hosted rate limiter is unavailable.");
  const output = await response.json() as { result?: number }[];
  if (typeof output[0]?.result !== "number" || (chargeModel && typeof output[1]?.result !== "number")) throw new Error("Invalid rate limiter response.");
  return output[0].result <= limit && (!chargeModel || output[1].result! <= globalLimit);
}

export function configuredPlanner() {
  if (process.env.VERCEL && !((process.env.SESSION_SIGNING_SECRET?.length ?? 0) >= 32 && process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN)) return;
  return plannerSettings();
}

export function modelConfigured() {
  return Boolean(configuredPlanner());
}

export async function checkRate(request: Request, sessionId: string, operation: "ask" | "forecast" | "preview" | "overview" | "evidence") {
  const ip = process.env.VERCEL ? request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() : undefined;
  const identity = createHash("sha256").update(ip || sessionId).digest("hex");
  const key = ["spaceship", operation, identity].join(":");
  const limit = operation === "overview" ? 60 : operation === "ask" ? 12 : 18;
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  let allowed: boolean;
  try {
    allowed = url && token
      ? await redisLimit(url, token, key, limit, operation === "ask" && modelConfigured())
      : localLimit(key, limit);
  } catch {
    throw new RequestError(503, "Request capacity is temporarily unavailable.");
  }
  if (!allowed) throw new RequestError(429, "Too many requests. Try again in a minute.");
}
