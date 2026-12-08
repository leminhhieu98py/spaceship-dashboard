import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { querySchema } from "@/core/analytics";
import { runAssistant } from "@/server/assistant";
import { failed, readJson, validateBrowserRequest } from "@/server/http";
import { getBrowserSession } from "@/server/session";
import { checkRate, reserveModelCall } from "@/server/rate";
import { createEventStream } from "@/server/stream";

export const runtime = "nodejs";
export const maxDuration = 90;
const inputs = z.strictObject({ scope: querySchema, question: z.string().trim().min(2).max(700), memory: z.string().max(3_000).optional() });

export async function POST(request: NextRequest) {
  try {
    validateBrowserRequest(request, process.env.APP_ORIGIN);
    const input = inputs.parse(await readJson(request));
    const session = getBrowserSession(request);
    await checkRate(request, session.id, "ask");
    // Leave time for the MCP catalog and evidence query around Gemini's request.
    const end = AbortSignal.timeout(85_000);
    const body = createEventStream((stream) => runAssistant(input, session, { ...stream, signal: AbortSignal.any([end, stream.signal]) },
      () => reserveModelCall(request, session.id)), request.signal);
    return session.attach(new NextResponse(body, {
      headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-store, no-transform", "X-Accel-Buffering": "no" },
    }));
  } catch (error) { return failed(error); }
}
