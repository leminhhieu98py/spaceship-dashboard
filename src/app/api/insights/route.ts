import { NextRequest } from "next/server";
import { z } from "zod";
import { querySchema } from "@/core/analytics";
import { forecastSchema } from "@/core/forecast";
import { getBackend } from "@/server/backend";
import { failed, readJson, success, validateBrowserRequest } from "@/server/http";
import { getBrowserSession } from "@/server/session";
import { checkRate } from "@/server/rate";

export const runtime = "nodejs";
export const maxDuration = 25;
const inputSchema = z.discriminatedUnion("operation", [
  z.object({ operation: z.literal("overview"), scope: querySchema }).strict(),
  z.object({ operation: z.literal("forecast"), selection: forecastSchema }).strict(),
]);

export async function POST(request: NextRequest) {
  try {
    validateBrowserRequest(request, process.env.APP_ORIGIN);
    const input = inputSchema.parse(await readJson(request));
    const session = getBrowserSession(request);
    await checkRate(request, session.id, input.operation);
    const backend = await getBackend();
    const result = input.operation === "overview"
      ? await backend.overview(input.scope)
      : await backend.forecast(input.selection);
    return session.attach(success(result));
  } catch (error) { return failed(error); }
}
