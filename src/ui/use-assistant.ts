"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AgentResult } from "@/core/agent";
import type { Query } from "@/core/analytics";
import { parseEvidenceHref, type Citation } from "@/core/citations";
import { readSse } from "@/core/sse";

type WithToken<T> = T extends { memory: unknown } ? Omit<T, "memory"> & { memory: string } : T;
export type AssistantResponse = WithToken<AgentResult> & { citations: Citation[]; dataset?: { version: string; asOf: string } };
export type Turn = { id: string; question: string; askedAt: number; result?: AssistantResponse; error?: string };

const storageKey = "spaceship.assistant.history.v1";
const maxTurns = 20;
const phases: Record<string, string> = {
  planning: "Interpreting your question",
  query_orders: "Querying the evidence through MCP",
  forecast_demand: "Fitting historical demand through MCP",
};

function load(): Turn[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? "[]");
    return Array.isArray(parsed) ? parsed.filter((turn): turn is Turn => typeof turn?.id === "string" && typeof turn?.question === "string").slice(-maxTurns) : [];
  } catch { return []; }
}

function save(turns: Turn[]) {
  try { window.localStorage.setItem(storageKey, JSON.stringify(turns.slice(-maxTurns))); } catch { /* storage unavailable: history stays in memory */ }
}

/** One conversation shared by the floating dock and the History view. Turns persist per browser. */
export function useAssistant(scope: Query) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [pending, setPending] = useState(false);
  const [phase, setPhase] = useState(phases.planning);
  const [draft, setDraft] = useState("");
  const [steps, setSteps] = useState<string[]>([]);
  const inFlight = useRef<AbortController | null>(null);

  useEffect(() => { setTurns(load()); }, []);
  useEffect(() => () => inFlight.current?.abort(), []);

  const update = useCallback((change: (turns: Turn[]) => Turn[]) => {
    setTurns((current) => {
      const next = change(current).slice(-maxTurns);
      save(next);
      return next;
    });
  }, []);

  const ask = useCallback(async (value: string) => {
    const question = value.trim();
    if (question.length < 2 || inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    const id = crypto.randomUUID();
    const memory = [...turns].reverse().find((turn) => turn.result && "memory" in turn.result)?.result;
    update((current) => [...current, { id, question, askedAt: Date.now() }]);
    setPending(true);
    setDraft("");
    setSteps([]);
    setPhase(phases.planning);
    try {
      const response = await fetch("/api/assistant", {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" },
        body: JSON.stringify({ question, scope, memory: memory && "memory" in memory ? memory.memory : undefined }),
        signal: controller.signal,
      });
      if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? "The question could not be answered.");
      if (!response.body || !response.headers.get("content-type")?.startsWith("text/event-stream")) throw new Error("A streaming response was expected.");
      let result: AssistantResponse | undefined;
      let completed = false;
      for await (const { event, data } of readSse(response.body)) {
        if (!data || typeof data !== "object") continue;
        if (event === "phase" && "step" in data && typeof data.step === "string") setPhase(phases[data.step] ?? phases.planning);
        else if (event === "plan" && "planner" in data) setSteps((list) => [...list, data.planner === "rules" ? "Planned with rules" : data.planner === "cache" ? "Reused a cached plan" : "Planned with the model"]);
        else if (event === "tool_result" && "tool" in data && "ms" in data) setSteps((list) => [...list, `${String(data.tool)} · ${String(data.ms)} ms${"cached" in data && data.cached ? " · cached" : ""}`]);
        else if (event === "text" && "text" in data && typeof data.text === "string") { const text = data.text; setDraft((previous) => previous + text); }
        else if (event === "result" && "kind" in data && "citations" in data && Array.isArray(data.citations)) {
          const citations = (data.citations as Citation[]).filter((citation) => typeof citation?.href === "string" && parseEvidenceHref(citation.href));
          result = { ...data, citations } as AssistantResponse;
        } else if (event === "failure" && "message" in data && typeof data.message === "string") throw new Error(data.message);
        else if (event === "done") completed = true;
      }
      if (!completed || !result) throw new Error("The answer stream ended before the evidence arrived. Try again.");
      const settled = result;
      update((current) => current.map((turn) => turn.id === id ? { ...turn, result: settled } : turn));
    } catch (error) {
      const message = controller.signal.aborted ? "Stopped." : error instanceof Error ? error.message : "The question could not be answered.";
      update((current) => current.map((turn) => turn.id === id ? { ...turn, error: message } : turn));
    } finally {
      setPending(false);
      setDraft("");
      inFlight.current = null;
    }
  }, [scope, turns, update]);

  return {
    turns, pending, phase, draft, steps, ask,
    stop: () => inFlight.current?.abort(),
    clear: () => { inFlight.current?.abort(); update(() => []); },
  };
}
export type Assistant = ReturnType<typeof useAssistant>;
