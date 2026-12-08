import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { ZodError } from "zod";

export class RequestError extends Error {
  constructor(public readonly status: number, message: string) { super(message); }
}

export function trustedOrigin(request: Request, configuredOrigin?: string) {
  const origin = request.headers.get("origin");
  if (configuredOrigin) return origin === new URL(configuredOrigin).origin;
  const url = new URL(request.url);
  if (origin === url.origin) return true;
  const host = request.headers.get("host") ?? "";
  const loopback = /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/;
  return loopback.test(url.host) && loopback.test(host) && origin === url.protocol + "//" + host;
}

export function validateBrowserRequest(request: Request, configuredOrigin?: string) {
  if (!trustedOrigin(request, configuredOrigin)) throw new RequestError(403, "The request origin is not allowed.");
}

export async function readJson(request: Request, maxBytes = 12_000): Promise<unknown> {
  if (request.headers.get("content-type")?.split(";")[0].toLowerCase() !== "application/json") {
    throw new RequestError(415, "Send a JSON request.");
  }
  const declaredLength = Number(request.headers.get("content-length"));
  if (declaredLength > maxBytes) throw new RequestError(413, "The request body is too large.");
  const reader = request.body?.getReader();
  if (!reader) throw new RequestError(400, "The request body is missing.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let text = "";
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new RequestError(413, "The request body is too large.");
      }
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError(400, "The request body contains invalid JSON.");
  } finally { reader.releaseLock(); }
}

export function success(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
}

export function failed(error: unknown) {
  if (error instanceof RequestError) return success({ error: error.message }, error.status);
  if (error instanceof ZodError) return success({ error: error.issues[0]?.message ?? "Invalid request." }, 400);
  const requestId = randomUUID();
  console.error(JSON.stringify({ level: "error", component: "http", requestId, type: error instanceof Error ? error.name : "UnknownError" }));
  return success({ error: "The request could not be completed.", requestId }, 500);
}
