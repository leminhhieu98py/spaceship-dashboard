import type { AgentOutcome } from "./agent";
import { metricLabels } from "./analytics";
import { evidenceSchema, type EvidenceRequest } from "./evidence-contract";

export type Citation = { title: string; href: string };

export function evidenceHref(request: EvidenceRequest) {
  const params = new URLSearchParams({ kind: request.kind, version: request.version, focus: request.focus });
  const inputs = request.kind === "analytics" ? request.query : request.selection;
  for (const [key, value] of Object.entries(inputs)) if (value !== null && value !== undefined) params.set(key, String(value));
  return "#evidence?" + params.toString();
}

const numeric = (fields: Record<string, string>, names: string[]) =>
  Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, names.includes(key) && /^\d{1,7}$/.test(value) ? Number(value) : value]));

export function parseEvidenceHref(hash: string): EvidenceRequest | undefined {
  if (!hash.startsWith("#evidence?") || hash.length > 8_192) return;
  const params = new URLSearchParams(hash.slice("#evidence?".length));
  if (new Set(params.keys()).size !== params.size) return;
  const values = Object.fromEntries(params);
  const { kind, version, focus, ...fields } = values;
  const candidate = kind === "analytics"
    ? { kind, version, focus, query: numeric(fields, ["limit", "minSample"]) }
    : { kind, version, focus, selection: { ...fields, horizon: Number(fields.horizon) } };
  const result = evidenceSchema.safeParse(candidate);
  if (result.success) return result.data;
}

export function evidenceLinks(result: AgentOutcome, version: string): Citation[] {
  if (result.kind === "analytics") {
    const { query, chart } = result.result;
    const links: Citation[] = [];
    if (result.result.rows.length) {
      if (chart !== "metric") links.push({ title: "Open chart", href: evidenceHref({ kind: "analytics", version, focus: "chart", query }) });
      links.push({ title: "Open underlying data", href: evidenceHref({ kind: "analytics", version, focus: "table", query }) });
    }
    if (result.comparison?.rows.length) links.push({
      title: "Open previous period data",
      href: evidenceHref({ kind: "analytics", version, focus: "table", query: result.comparison.query }),
    });
    return links;
  }
  if (result.kind === "forecast") {
    const { kind, input, history } = result.result;
    if (kind === "forecast") return [
      { title: "Open forecast chart", href: evidenceHref({ kind: "forecast", version, focus: "chart", selection: input }) },
      { title: "Open forecast values", href: evidenceHref({ kind: "forecast", version, focus: "table", selection: input }) },
    ];
    if (history.length) return [{ title: "Open historical demand", href: evidenceHref({ kind: "forecast", version, focus: "table", selection: input }) }];
  }
  if (result.kind === "report") return result.evidence.filter(({ rows }) => rows.length).map(({ query }) => ({
    title: "Open " + metricLabels[query.metric].toLowerCase() + " evidence",
    href: evidenceHref({ kind: "analytics", version, focus: "table", query }),
  }));
  return [];
}
