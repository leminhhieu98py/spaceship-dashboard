"use client";

import type { Trace } from "@/core/agent";
import type { Analysis } from "@/core/analytics";

const plannerLabels: Record<Trace["planner"], string> = {
  rules: "Rule planner (no model call)",
  model: "Language model",
  cache: "Cached model plan (no model call)",
};

/** Advanced explainability: how a question became a validated plan, which MCP tools ran, and what they returned. */
export function TracePanel({ trace, analysis, dataset }: { trace: Trace; analysis?: Analysis; dataset?: { version: string; asOf: string } }) {
  return <div className="trace" aria-label="How this was computed">
    <ol className="trace-steps">
      <li><strong>Interpretation</strong><span>{plannerLabels[trace.planner]}{trace.model ? " · " + trace.model : ""}</span></li>
      {trace.steps.map((step, index) => <li key={index}>
        <strong>{step.tool === "query_orders" ? "Computation · query_orders" : "Computation · forecast_demand"}</strong>
        <span>{step.rows} {step.tool === "query_orders" ? "groups" : "months"} · {step.ms} ms{step.cached ? " · result cache hit" : ""}</span>
      </li>)}
      {analysis && <li><strong>Visualization</strong><span>{analysis.chart}{analysis.chartNote ? " · " + analysis.chartNote : " · chosen from the metric and dimension"}</span></li>}
      <li><strong>Total</strong><span>{trace.totalMs} ms{dataset ? " · snapshot " + dataset.version + " · data through " + dataset.asOf : ""}</span></li>
    </ol>
    {trace.notes.map((note) => <p key={note} className="trace-note">{note}</p>)}
    {trace.plan && <details className="trace-plan">
      <summary>Validated plan (structured interpretation)</summary>
      <pre>{JSON.stringify(Object.fromEntries(Object.entries(trace.plan).filter(([, value]) => value !== null)), null, 2)}</pre>
    </details>}
    {trace.steps.length > 0 && <details className="trace-plan">
      <summary>Tool inputs</summary>
      <pre>{JSON.stringify(trace.steps.map(({ tool, input }) => ({ tool, input })), null, 2)}</pre>
    </details>}
  </div>;
}
