"use client";

import { History, Play, Trash2 } from "lucide-react";
import { summarize } from "./assistant-dock";
import { Citations } from "./insights";
import type { Assistant } from "./use-assistant";

const time = new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" });
const plannerLabels = { rules: "Rules", model: "AI model", cache: "Cached plan" } as const;

export function HistoryView({ assistant, rerun }: { assistant: Assistant; rerun: (question: string) => void }) {
  const turns = [...assistant.turns].reverse();
  return <>
    <header className="page-heading"><div><h1>Query history</h1><p>Questions asked in this browser, how each was interpreted, and links back to the evidence.</p></div>
      <button className="secondary" onClick={assistant.clear} disabled={!turns.length}><Trash2 size={15} /> Clear history</button>
    </header>
    <section className="surface panel">
      {!turns.length ? <div className="question-empty"><span className="feature-icon"><History size={22} /></span><h3>No questions yet</h3>
        <p>Open the assistant with “Ask AI” and your questions will be listed here.</p></div>
        : <ul className="history-list" aria-label="Previous questions">
          {turns.map((turn) => <li key={turn.id} data-testid="history-item">
            <div className="history-meta">
              <time dateTime={new Date(turn.askedAt).toISOString()}>{time.format(turn.askedAt)}</time>
              {turn.result && <span className={"planner-badge planner-badge--" + turn.result.trace.planner}>{plannerLabels[turn.result.trace.planner]}</span>}
              {turn.result && <span className="history-ms">{turn.result.trace.totalMs} ms</span>}
            </div>
            <strong>{turn.question}</strong>
            <p>{turn.result ? summarize(turn.result) : turn.error ?? "No answer was recorded."}</p>
            <div className="action-row">
              <button className="text-button" onClick={() => rerun(turn.question)} disabled={assistant.pending}><Play size={14} /> Re-run</button>
              {turn.result && <Citations links={turn.result.citations} />}
            </div>
          </li>)}
        </ul>}
    </section>
  </>;
}
