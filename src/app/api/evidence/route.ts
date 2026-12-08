import { NextRequest } from "next/server";
import { evidenceSchema } from "@/core/evidence-contract";
import { failed, readJson, RequestError, success, validateBrowserRequest } from "@/server/http";
import { getBrowserSession } from "@/server/session";
import { openAnalyticsMcp } from "@/server/mcp-client";
import { checkRate } from "@/server/rate";

export const runtime = "nodejs";
export const maxDuration = 25;

export async function POST(request: NextRequest) {
  try {
    validateBrowserRequest(request, process.env.APP_ORIGIN);
    const params = evidenceSchema.parse(await readJson(request));
    const session = getBrowserSession(request);
    await checkRate(request, session.id, "evidence");
    const mcp = await openAnalyticsMcp(request.signal);
    try {
      const { dataset } = await mcp.catalog();
      if (dataset.version !== params.version) {
        throw new RequestError(409, "This citation refers to a different snapshot. Rerun the question for the active dataset.");
      }
      const result = params.kind === "analytics" ? await mcp.query(params.query) : await mcp.forecast(params.selection);
      return session.attach(success({ kind: params.kind, result, dataset }));
    } finally { await mcp.close(); }
  } catch (error) { return failed(error); }
}
