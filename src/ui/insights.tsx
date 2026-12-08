"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowRight, ArrowUp, ArrowUpRight, BookOpen, Download, Filter, History, Sparkles, Square } from "lucide-react";
import type { AgentResult } from "@/core/agent";
import { metricLabels, type Analysis, type Query } from "@/core/analytics";
import { evidenceCsv } from "@/core/export";
import { parseEvidenceHref, type Citation } from "@/core/citations";
import { readSse } from "@/core/sse";
import { ForecastResult } from "./predictions";
import { DataChart } from "./charts";
import { formatMetric, number } from "./format";

type WithToken<T> = T extends { memory: unknown } ? Omit<T, "memory"> & { memory: string } : T;
type Response = WithToken<AgentResult> & { citations: Citation[] };
const startingQuestions = [
  "Show delayed orders by week in the last 3 months",
  "Which carrier has the highest delay rate?",
  "How many orders were delivered late last month?",
  "Forecast CRAYON for the next 4 months",
];

export function describeScope(query: Query) {
  const active = [query.carrier, query.region, query.category, query.sku, query.warehouse].filter(Boolean);
  return [
    query.start + " through " + query.end + " · " + (query.dateField === "deliveryDate" ? "Delivery date" : "Order date"),
    active.length ? active.join(" / ") : "All available filters",
  ];
}

export function AnalysisEvidence({ result }: { result: Analysis }) {
  const { query, rows } = result;
  return <div className="evidence">
    <p>{result.definition}</p>
    <p>Metric <strong>{metricLabels[query.metric]}</strong> · Dimension <strong>{query.group === "none" ? "Total" : query.group}</strong></p>
    <div className="table-scroll"><table aria-label="Underlying data">
      <thead><tr><th scope="col">Group</th><th scope="col" className="numeric">Value</th><th scope="col" className="numeric">Numerator</th><th scope="col" className="numeric">Denominator</th></tr></thead>
      <tbody>{rows.map(({ label, value, numerator, denominator }) => <tr key={label}><th scope="row">{label}</th><td className="numeric">{formatMetric(value, query.metric)}</td><td className="numeric">{number.format(numerator)}</td><td className="numeric">{denominator === null ? "—" : number.format(denominator)}</td></tr>)}</tbody>
    </table></div>
    {!rows.length && <p>No underlying rows are available.</p>}
    {result.truncated && <p>The table is limited to the first 60 groups. Narrow the date range or change the dimension for more detail.</p>}
  </div>;
}

function Citations({ links }: { links: Citation[] }) {
  if (!links.length) return null;
  return <nav aria-label="Cited evidence" className="citation-row">
    {links.map(({ title, href }, index) => <a key={href} href={href}>
      <span aria-hidden="true">{index + 1}</span>{title}<ArrowUpRight size={13} />
    </a>)}
  </nav>;
}

function downloadFile(body: string, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AskView({ scope, model, apply }: { scope: Query; model: boolean; apply: (scope: Query) => void }) {
  const [question, setQuestion] = useState("");
  const [asked, setAsked] = useState("");
  const [memory, setMemory] = useState<string>();
  const [result, setResult] = useState<Response>();
  const [history, setHistory] = useState<{ question: string; result: Response }[]>([]);
  const [phase, setPhase] = useState("Interpreting your question");
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [showData, setShowData] = useState(false);
  const inFlight = useRef<AbortController | null>(null);
  useEffect(() => () => inFlight.current?.abort(), []);

  async function ask(value: string) {
    if (value.trim().length < 2 || inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    if (result && asked) setHistory((items) => [...items.slice(-7), { question: asked, result }]);
    setQuestion("");
    setAsked(value);
    setPending(true);
    setShowData(false);
    setError("");
    setResult(undefined);
    setDraft("");
    setPhase("Interpreting your question");
    try {
      const response = await fetch("/api/assistant", {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({ question: value.trim(), scope, memory }), signal: controller.signal,
      });
      if (!response.ok) throw new Error((await response.json()).error ?? "The question could not be answered.");
      if (!response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) throw new Error("A streaming response was expected.");
      let next: Response | undefined;
      let completed = false;
      for await (const { event, data } of readSse(response.body)) {
        if (!data || typeof data !== "object") continue;
        if (event === "phase" && "step" in data) {
          if (data.step === "query_orders") setPhase("Querying the evidence through MCP");
          if (data.step === "forecast_demand") setPhase("Fitting historical demand through MCP");
        } else if (event === "text" && "text" in data && typeof data.text === "string") {
          const text = data.text;
          setDraft((previous) => previous + text);
        } else if (event === "result" && "kind" in data && "citations" in data && Array.isArray(data.citations)) {
          const citations = (data.citations as Citation[]).filter((citation) => typeof citation?.title === "string" && typeof citation.href === "string" && parseEvidenceHref(citation.href));
          next = { ...data, citations } as Response;
        } else if (event === "failure" && "message" in data && typeof data.message === "string") {
          throw new Error(data.message);
        } else if (event === "done") {
          completed = true;
        }
      }
      if (!completed || !next) throw new Error("The answer stream ended before the evidence arrived. Try again.");
      setResult(next);
      if ("memory" in next) setMemory(next.memory);
    } catch (error) {
      setDraft("");
      setError(controller.signal.aborted ? "Stopped." : error instanceof Error ? error.message : "The question could not be answered.");
      setQuestion(value);
    } finally {
      setPending(false);
      inFlight.current = null;
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void ask(question);
  }

  function reset() {
    setAsked("");
    setHistory([]);
    setMemory(undefined);
    setResult(undefined);
    setError("");
    setQuestion("");
  }

  return <>
    <header className="page-heading"><div><h1>Ask analytics</h1><p>Investigate changes, compare periods, and inspect the numbers behind every answer.</p></div>
      <button className="secondary" onClick={reset} disabled={pending || !asked}><History size={16} /> New conversation</button>
    </header>
    <div className="assistant-grid">
      <section className="surface panel assistant-panel">
        <div className="panel-heading"><div><h2><Sparkles size={18} /> Logistics assistant</h2><p>{model ? "Model-assisted interpretation" : "Local demo interpretation"}</p></div></div>
        {!!history.length && <div className="query-history" aria-label="Previous questions">
          {history.map(({ question, result: turn }, index) => <details key={index}>
            <summary>{question}</summary>
            <p>{turn.kind === "analytics" ? turn.answer : turn.kind === "report" ? "Report draft" : turn.kind === "forecast" ? "Demand forecast" : turn.message}</p>
            <Citations links={turn.citations} />
          </details>)}
        </div>}
        {asked && <p className="question-bubble">{asked}</p>}
        {pending && <p role="status" className="answer-placeholder">{draft || phase + "…"}</p>}
        {error && <p role="alert" className="notice notice--error">{error}</p>}
        {result && <div className="assistant-result" data-testid="agent-result" aria-live="polite">
          {result.kind === "analytics" && <>
            <p className="answer">{result.answer}</p>
            <p className="scope-line">{describeScope(result.result.query)[0]}</p>
            <p className="scope-line">{describeScope(result.result.query)[1]} · {result.result.coverage} coverage</p>
            <DataChart rows={result.result.rows} chart={result.result.chart} metric={result.result.query.metric} />
            {result.comparison && <div className="compare-panel">
              <h3>Previous period</h3><p className="scope-line">{describeScope(result.comparison.query)[0]} · {result.comparison.coverage} coverage</p>
              <DataChart rows={result.comparison.rows} chart={result.comparison.chart} metric={result.comparison.query.metric} />
            </div>}
            <div className="action-row">
              <button className="secondary" onClick={() => setShowData(!showData)} aria-expanded={showData}><BookOpen size={16} /> {showData ? "Hide data" : "View data"}</button>
              <button className="secondary" onClick={() => apply(result.result.query)}><Filter size={16} /> Apply filters to overview</button>
              {showData && result.result.rows.length > 0 && <button className="secondary" onClick={() => downloadFile(evidenceCsv(result.result.rows), "analysis-evidence.csv", "text/csv;charset=utf-8")}><Download size={16} /> Export CSV</button>}
            </div>
            {showData && <AnalysisEvidence result={result.result} />}
          </>}
          {result.kind === "forecast" && <ForecastResult result={result.result} />}
          {result.kind === "report" && <>
            <h3>Report draft</h3><pre className="draft">{result.body}</pre>
            <button className="secondary" onClick={() => downloadFile(result.body, "operations-report.txt", "text/plain;charset=utf-8")}><Download size={16} /> Download draft</button>
          </>}
          {(result.kind === "clarify" || result.kind === "unavailable") && <p className="notice">{result.message}</p>}
          <Citations links={result.citations} />
        </div>}
        {!asked && <div className="question-empty"><span className="feature-icon"><Sparkles size={23} /></span><h3>What would you like to investigate?</h3>
          <p>Start from the current overview filters. You can narrow the result in a follow-up.</p></div>}
        <form className="question-form" onSubmit={submit}>
          <label className="sr-only" htmlFor="question">Question</label>
          <input id="question" value={question} maxLength={700} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask a logistics question…" autoComplete="off" />
          {pending ? <button className="secondary" type="button" onClick={() => inFlight.current?.abort()}><Square size={14} /> Stop</button>
            : <button className="primary" type="submit" disabled={question.trim().length < 2}><span>Ask</span> <ArrowUp size={18} /></button>}
        </form>
      </section>
      <aside className="surface panel assistant-side">
        <div className="panel-heading"><div><h2>{result ? "Continue investigating" : "Try a question"}</h2><p>Click to run an analysis</p></div></div>
        <div className="suggestions">
          {(result?.suggestions ?? startingQuestions).map((item) => <button key={item} disabled={pending} onClick={() => void ask(item)}>{item}<ArrowRight size={16} /></button>)}
        </div>
        <div className="assistant-context"><h3>Starting scope</h3>{describeScope(scope).map((item) => <p key={item}>{item}</p>)}</div>
      </aside>
    </div>
  </>;
}
