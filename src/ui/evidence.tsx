"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ExternalLink } from "lucide-react";
import type { Analysis } from "@/core/analytics";
import { metricLabels } from "@/core/analytics";
import { parseEvidenceHref } from "@/core/citations";
import type { Forecast } from "@/core/forecast";
import type { Dataset } from "@/server/warehouse";
import { post } from "./api";
import { DataChart } from "./charts";
import { AnalysisEvidence, describeScope } from "./insights";
import { ForecastResult } from "./predictions";

type EvidenceResponse = { dataset: Dataset } & (
  { kind: "analytics"; result: Analysis } | { kind: "forecast"; result: Forecast }
);

export function EvidenceView({ hash }: { hash: string }) {
  const input = useMemo(() => parseEvidenceHref(hash), [hash]);
  const [response, setResponse] = useState<EvidenceResponse>();
  const [error, setError] = useState("");
  const region = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!input) return;
    const abort = new AbortController();
    void post<EvidenceResponse>("/api/evidence", input, abort.signal).then((value) => {
      if (!abort.signal.aborted) setResponse(value);
    }).catch((error: Error) => {
      if (!abort.signal.aborted) setError(error.message);
    });
    return () => abort.abort();
  }, [input]);

  useEffect(() => {
    if (!response || !input) return;
    const target = region.current?.querySelector<HTMLElement>("#proof-" + input.focus);
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "nearest" });
  }, [input, response]);

  return <div ref={region}>
    <header className="page-heading"><div><h1>Analysis evidence</h1><p>Reopen the same calculation, filters, and snapshot used in the assistant’s answer.</p></div>
      <a href="#overview" className="evidence-back"><ArrowLeft size={16} /> Back to overview</a></header>
    {(!input || error) && <p className="notice notice--error" role="alert">{error || "This evidence link is incomplete or invalid."}</p>}
    {input && !response && !error && <p className="notice" role="status">Verifying cited evidence through MCP…</p>}
    {response && <>
      <p className="evidence-source"><ExternalLink size={14} /> {response.dataset.name} · {response.dataset.version.slice(0, 12)}</p>
      {response.kind === "analytics" ? <>
        <section className="surface panel" id="proof-chart" tabIndex={-1}>
          <div className="panel-heading"><div><h2>{metricLabels[response.result.query.metric]}</h2><p>{describeScope(response.result.query).join(" · ")} · {response.result.coverage} coverage</p></div></div>
          <DataChart rows={response.result.rows} chart={response.result.chart} metric={response.result.query.metric} />
        </section>
        <section className="surface panel section-gap" id="proof-table" tabIndex={-1}>
          <h2>Underlying data</h2><AnalysisEvidence result={response.result} />
        </section>
      </> : <section className="surface panel">
        <div className="panel-heading"><div><h2>Demand forecast</h2><p>Model results and planning assumptions</p></div></div>
        <ForecastResult result={response.result} anchorEvidence />
      </section>}
    </>}
  </div>;
}
