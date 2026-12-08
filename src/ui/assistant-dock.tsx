"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowUp, BookOpen, Download, Filter, ImageDown, ListTree, MessageSquarePlus, RotateCcw, Sparkles, Square, X } from "lucide-react";
import type { Query } from "@/core/analytics";
import { evidenceCsv } from "@/core/export";
import { DataChart } from "./charts";
import { downloadChartPng, downloadFile } from "./download";
import { AnalysisEvidence, Citations, describeScope } from "./insights";
import { ForecastResult } from "./predictions";
import { TracePanel } from "./trace";
import type { Assistant, AssistantResponse, Turn } from "./use-assistant";

export const startingQuestions = [
  "Show delayed orders by week for the last 3 months",
  "Which carrier has the highest delay rate?",
  "How many orders were delivered late last month?",
  "Forecast CRAYON for the next 4 months",
];
const plannerBadges = { rules: "Rules", model: "AI model", cache: "Cached plan" } as const;

export function summarize(result: AssistantResponse) {
  if (result.kind === "analytics") return result.answer;
  if (result.kind === "report") return "Report draft";
  if (result.kind === "forecast") return result.result.kind === "forecast" ? `Plan ${result.result.recommendedUnits} units over ${result.result.input.horizon} months` : result.result.message;
  return result.message;
}

function Chips({ items, onAsk, disabled }: { items: string[]; onAsk: (question: string) => void; disabled: boolean }) {
  if (!items.length) return null;
  return <div className="chip-row" role="group" aria-label="Suggested questions">
    {items.map((item) => <button key={item} type="button" className="chip" disabled={disabled} onClick={() => onAsk(item)}>{item}</button>)}
  </div>;
}

function TurnView({ turn, busy, onAsk, apply }: { turn: Turn; busy: boolean; onAsk: (question: string) => void; apply: (query: Query) => void }) {
  const [panel, setPanel] = useState<"data" | "trace" | null>(null);
  const chart = useRef<HTMLDivElement>(null);
  const result = turn.result;
  const toggle = (name: "data" | "trace") => setPanel(panel === name ? null : name);
  const png = () => { if (chart.current) void downloadChartPng(chart.current, "spaceship-chart.png"); };
  return <article className="turn" data-testid="agent-turn">
    <p className="question-bubble">{turn.question}</p>
    {turn.error && <div className="turn-body"><p role="alert" className="notice notice--error">{turn.error}</p>
      <button type="button" className="text-button" disabled={busy} onClick={() => onAsk(turn.question)}><RotateCcw size={14} /> Retry</button></div>}
    {result && <div className="turn-body" data-testid="agent-result">
      <span className={"planner-badge planner-badge--" + result.trace.planner}>{plannerBadges[result.trace.planner]}</span>
      {result.kind === "analytics" && <>
        <p className="answer">{result.answer}</p>
        {describeScope(result.result.query).map((line) => <p key={line} className="scope-line">{line}</p>)}
        {result.result.coverage !== "full" && <p className="scope-line">Source coverage: {result.result.coverage}</p>}
        <div ref={chart}><DataChart rows={result.result.rows} chart={result.result.chart} metric={result.result.query.metric} /></div>
        {result.comparison && <div className="compare-panel">
          <h3>Previous period</h3><p className="scope-line">{describeScope(result.comparison.query)[0]}</p>
          <DataChart rows={result.comparison.rows} chart={result.comparison.chart} metric={result.comparison.query.metric} />
        </div>}
        <div className="action-row">
          <button type="button" className="secondary" onClick={() => toggle("data")} aria-expanded={panel === "data"}><BookOpen size={15} /> {panel === "data" ? "Hide data" : "View data"}</button>
          <button type="button" className="secondary" onClick={() => toggle("trace")} aria-expanded={panel === "trace"}><ListTree size={15} /> How this was computed</button>
          <button type="button" className="text-button" onClick={() => apply(result.result.query)}><Filter size={15} /> Apply to overview</button>
          {result.result.chart !== "metric" && result.result.chart !== "table" && result.result.rows.length > 0 && <button type="button" className="text-button" onClick={png}><ImageDown size={15} /> PNG</button>}
          {result.result.rows.length > 0 && <button type="button" className="text-button" onClick={() => downloadFile(evidenceCsv(result.result.rows), "analysis-evidence.csv", "text/csv;charset=utf-8")}><Download size={15} /> CSV</button>}
        </div>
        {panel === "data" && <AnalysisEvidence result={result.result} />}
        {panel === "trace" && <TracePanel trace={result.trace} analysis={result.result} dataset={result.dataset} />}
      </>}
      {result.kind === "forecast" && <>
        <div ref={chart}><ForecastResult result={result.result} /></div>
        <div className="action-row">
          <button type="button" className="secondary" onClick={() => toggle("trace")} aria-expanded={panel === "trace"}><ListTree size={15} /> How this was computed</button>
          {result.result.kind === "forecast" && <button type="button" className="text-button" onClick={png}><ImageDown size={15} /> PNG</button>}
        </div>
        {panel === "trace" && <TracePanel trace={result.trace} dataset={result.dataset} />}
      </>}
      {result.kind === "report" && <>
        <h3>Report draft</h3><pre className="draft">{result.body}</pre>
        <div className="action-row">
          <button type="button" className="secondary" onClick={() => downloadFile(result.body, "operations-report.txt", "text/plain;charset=utf-8")}><Download size={15} /> Download draft</button>
          <button type="button" className="text-button" onClick={() => toggle("trace")} aria-expanded={panel === "trace"}><ListTree size={15} /> How this was computed</button>
        </div>
        {panel === "trace" && <TracePanel trace={result.trace} dataset={result.dataset} />}
      </>}
      {(result.kind === "clarify" || result.kind === "unavailable") && <>
        <p className="notice">{result.message}</p>
        <Chips items={result.suggestions} onAsk={onAsk} disabled={busy} />
      </>}
      <Citations links={result.citations} />
    </div>}
  </article>;
}

export function AssistantDock({ assistant, open, setOpen, model, apply }: {
  assistant: Assistant; open: boolean; setOpen: (open: boolean) => void; model: boolean; apply: (query: Query) => void;
}) {
  const [question, setQuestion] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const { turns, pending, phase, draft, steps, ask, stop, clear } = assistant;
  const last = turns.at(-1)?.result;
  const followUps = last && last.kind !== "clarify" && last.kind !== "unavailable" ? last.suggestions : [];

  useEffect(() => { if (open) input.current?.focus(); }, [open]);
  useEffect(() => { log.current?.scrollTo({ top: log.current.scrollHeight }); }, [turns.length, pending, draft, open]);
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [open, setOpen]);

  function submit(event: FormEvent) {
    event.preventDefault();
    if (question.trim().length < 2) return;
    void ask(question);
    setQuestion("");
  }

  return <>
    {!open && <button type="button" id="assistant-launcher" className="dock-launcher" onClick={() => setOpen(true)} aria-label="Open the logistics assistant">
      <Sparkles size={20} /><span>Ask AI</span>
    </button>}
    <section className="dock surface" role="dialog" aria-modal="false" aria-label="Logistics assistant" hidden={!open}>
      <header className="dock-header">
        <div><h2><Sparkles size={17} /> Logistics assistant</h2><p>{model ? "Rules first, AI model for complex questions" : "Rule-based demo interpretation"} · answers computed through MCP</p></div>
        <div className="dock-actions">
          <button type="button" className="text-button icon-button" onClick={clear} disabled={!turns.length} aria-label="New conversation" title="New conversation"><MessageSquarePlus size={17} /></button>
          <button type="button" className="text-button icon-button" onClick={() => setOpen(false)} aria-label="Close assistant" title="Close"><X size={18} /></button>
        </div>
      </header>
      <div className="dock-log" ref={log} aria-live="polite">
        {!turns.length && <div className="dock-empty">
          <span className="feature-icon"><Sparkles size={21} /></span>
          <h3>Ask about orders, delivery performance or demand</h3>
          <p>Every number is computed from the dataset. Open “How this was computed” to see the plan, the tools and the rows behind it.</p>
          <Chips items={startingQuestions} onAsk={(item) => void ask(item)} disabled={pending} />
        </div>}
        {turns.map((turn) => <TurnView key={turn.id} turn={turn} busy={pending} onAsk={(item) => void ask(item)} apply={apply} />)}
        {pending && <div className="dock-progress" role="status">
          <p>{draft || phase + "…"}</p>
          {steps.length > 0 && <ul>{steps.map((step, index) => <li key={index}>{step}</li>)}</ul>}
        </div>}
      </div>
      <footer className="dock-footer">
        {!pending && <Chips items={followUps} onAsk={(item) => void ask(item)} disabled={pending} />}
        <form className="question-form" onSubmit={submit}>
          <label className="sr-only" htmlFor="question">Question</label>
          <input id="question" ref={input} value={question} maxLength={700} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask a logistics question…" autoComplete="off" />
          {pending ? <button className="secondary" type="button" onClick={stop}><Square size={14} /> Stop</button>
            : <button className="primary" type="submit" disabled={question.trim().length < 2} aria-label="Ask"><ArrowUp size={18} /></button>}
        </form>
      </footer>
    </section>
  </>;
}
