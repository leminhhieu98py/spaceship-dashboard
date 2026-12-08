import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { memorySchema, type Memory } from "../core/agent";

const SESSION_AGE = 24 * 60 * 60 * 1000;
const MEMORY_AGE = 4 * 60 * 60 * 1000;

function sign(value: string, key: string, purpose: string): string {
  return createHmac("sha256", key).update(purpose).update("\0").update(value).digest("base64url");
}

function matchesSignature(body: string, signature: string, key: string, purpose: string) {
  const expected = Buffer.from(sign(body, key, purpose));
  const actual = Buffer.from(signature);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function envelope(data: object, key: string, purpose: string) {
  const body = Buffer.from(JSON.stringify(data)).toString("base64url");
  return `${body}.${sign(body, key, purpose)}`;
}

function openEnvelope(value: string, key: string, purpose: string): unknown {
  if (value.length > 3_000 || !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(value)) return;
  const [body, signature] = value.split(".");
  if (!matchesSignature(body, signature, key, purpose)) return;
  try { return JSON.parse(Buffer.from(body, "base64url").toString("utf8")); } catch { return undefined; }
}

export function encodeMemory(memory: Memory, sessionId: string, secret: string, now = Date.now()) {
  return envelope({ sessionId, expires: now + MEMORY_AGE, memory }, secret, "analytics-memory-v1");
}

export function decodeMemory(value: string, sessionId: string, secret: string, now = Date.now()): Memory | undefined {
  const decoded = openEnvelope(value, secret, "analytics-memory-v1") as { sessionId?: unknown; expires?: unknown; memory?: unknown } | undefined;
  if (decoded?.sessionId !== sessionId || typeof decoded.expires !== "number" || decoded.expires <= now) return;
  const parsed = memorySchema.safeParse(decoded.memory);
  if (parsed.success) return parsed.data;
}

export function createSession(secret: string) {
  const sessionId = randomBytes(24).toString("base64url");
  return { sessionId, token: envelope({ sessionId, expires: Date.now() + SESSION_AGE }, secret, "analytics-session-v1"), maxAge: SESSION_AGE / 1000 };
}

export function readSession(token: string, secret: string): string | undefined {
  const decoded = openEnvelope(token, secret, "analytics-session-v1") as { sessionId?: unknown; expires?: unknown } | undefined;
  if (typeof decoded?.sessionId === "string" && typeof decoded.expires === "number" && decoded.expires > Date.now()) return decoded.sessionId;
}
