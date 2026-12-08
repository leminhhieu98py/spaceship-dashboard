"use client";

import { useEffect, useRef, useState } from "react";
import { Box, CircleHelp, Database, History, LayoutGrid, PanelLeftClose, PanelLeftOpen, Sparkles, TrendingUp } from "lucide-react";
import type { Driver } from "driver.js";
import { type Overview, type Query } from "@/core/analytics";
import type { Catalog, Dataset } from "@/server/warehouse";
import { post } from "./api";
import { AssistantDock } from "./assistant-dock";
import { DataView } from "./data";
import { EvidenceView } from "./evidence";
import { displayDate } from "./format";
import { HistoryView } from "./history";
import { ForecastView } from "./predictions";
import { OverviewView } from "./overview";
import { useAssistant } from "./use-assistant";

const views = [
  { value: "overview", label: "Overview", icon: LayoutGrid },
  { value: "forecast", label: "Forecast", icon: TrendingUp },
  { value: "history", label: "History", icon: History },
  { value: "data", label: "Data sources", icon: Database },
] as const;
type View = (typeof views)[number]["value"];
const viewFor = (hash: string): View | "evidence" => hash.startsWith("#evidence?")
  ? "evidence" : views.find(({ value }) => "#" + value === hash)?.value ?? "overview";

export function OperationsConsole({ initial, dataset, catalog, mode, model }: {
  initial: Overview; dataset: Dataset; catalog: Catalog; mode: "demo" | "postgres"; model: boolean;
}) {
  const [hash, setHash] = useState("#overview");
  const view = viewFor(hash);
  const [collapsed, setCollapsed] = useState(false);
  const [scope, setScope] = useState(initial.scope);
  const [overview, setOverview] = useState(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [dockOpen, setDockOpen] = useState(false);
  const overviewRequest = useRef<AbortController | null>(null);
  const tour = useRef<Driver | null>(null);
  const pageMain = useRef<HTMLElement | null>(null);
  const firstRender = useRef(true);
  const validatedScope = error ? overview.scope : scope;
  const assistant = useAssistant(validatedScope);

  useEffect(() => {
    const update = () => {
      setHash(window.location.hash);
      if (window.location.hash === "#ask") setDockOpen(true);
    };
    update();
    window.addEventListener("hashchange", update);
    return () => {
      window.removeEventListener("hashchange", update);
      overviewRequest.current?.abort();
      tour.current?.destroy();
    };
  }, []);

  useEffect(() => {
    if (firstRender.current) firstRender.current = false;
    else pageMain.current?.focus({ preventScroll: true });
  }, [view]);

  function navigate(next: View) {
    if (next !== view) window.history.pushState(null, "", "#" + next);
    setHash("#" + next);
  }

  async function change(next: Query) {
    overviewRequest.current?.abort();
    setScope(next);
    setError("");
    setPending(false);
    if (next.start > next.end) {
      setError("The start date must be on or before the end date.");
      return;
    }
    const controller = new AbortController();
    overviewRequest.current = controller;
    setPending(true);
    try {
      const result = await post<Overview>("/api/insights", { operation: "overview", scope: next }, controller.signal);
      if (!controller.signal.aborted) setOverview(result);
    } catch (error) {
      if (!controller.signal.aborted) setError(error instanceof Error ? error.message : "Could not refresh the overview.");
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  async function startTour() {
    navigate("overview");
    setDockOpen(false);
    const { driver } = await import("driver.js");
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    tour.current?.destroy();
    const steps = [
      { element: "#tour-kpis", popover: { title: "Check service performance", description: "The five indicators follow the date, carrier, region, and warehouse filters." } },
      { element: "#tour-evidence", popover: { title: "Inspect the denominators", description: "Compare the late count and the completed count before deciding which carrier to investigate." } },
      { element: "#assistant-launcher", popover: { title: "Ask in plain language", description: "The assistant is available on every screen. It answers with a computed chart or number, shows how it was computed, and links to the rows behind it." } },
      { element: "#nav-forecast", popover: { title: "Plan demand", description: "Forecast compares several models on historical months and recommends a quantity with safety stock." } },
      { element: "#nav-history", popover: { title: "Revisit questions", description: "History keeps your questions in this browser so you can re-run them or reopen the evidence." } },
    ].filter(({ element }) => Boolean(document.querySelector(element)));
    if (!steps.length) return;
    tour.current = driver({
      steps, showProgress: true, allowClose: true,
      animate: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      doneBtnText: "Finish", overlayColor: "#181b23", overlayOpacity: 0.48,
      popoverClass: "logistics-tour",
    });
    tour.current.drive();
  }

  return <div className={"console" + (collapsed ? " console--collapsed" : "")}>
    <a className="skip-link" href="#content" onClick={(event) => {
      event.preventDefault();
      pageMain.current?.focus();
      pageMain.current?.scrollIntoView();
    }}>Skip to content</a>
    <aside className="sidebar">
      <div className="brand"><span className="brand-mark"><Box size={22} strokeWidth={1.9} /></span><div className="brand-name"><strong>Spaceship</strong><span>Logistics intelligence</span></div></div>
      <div className="nav-section">
        <p className="nav-heading">Workspace</p>
        <nav aria-label="Workspace">
          {views.map(({ value, label, icon: Icon }) => <a key={value} href={"#" + value} id={"nav-" + value} title={label} aria-current={view === value ? "page" : undefined}
            onClick={(event) => { event.preventDefault(); navigate(value); }}><Icon size={17} /><span>{label}</span></a>)}
          <a href="#ask" id="nav-ask" title="Ask AI" onClick={(event) => { event.preventDefault(); setDockOpen(true); }}><Sparkles size={17} /><span>Ask AI</span></a>
        </nav>
      </div>
      <div className="sidebar-footer">
        <div className="source-summary"><span className="source-dot" /><div><strong>{mode === "demo" ? "Demo workspace" : "Postgres workspace"}</strong><span>Snapshot · {displayDate(dataset.coverage.asOf)}</span></div></div>
        <button className="text-button collapse-button" aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"} onClick={() => setCollapsed(!collapsed)}>
          {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}<span>Collapse sidebar</span>
        </button>
      </div>
    </aside>
    <div className={"app-body" + (dockOpen ? " app-body--dock" : "")}>
      <div className="topbar"><div className="breadcrumb"><span>Workspace</span><span aria-hidden="true">/</span><strong>{view === "evidence" ? "Analysis evidence" : views.find(({ value }) => value === view)?.label}</strong></div>
        <button className="text-button tour-button" onClick={() => void startTour()}><CircleHelp size={17} /> Quick tour</button>
      </div>
      <main id="content" ref={pageMain} tabIndex={-1} className="workspace">
        {view === "overview" && <OverviewView result={overview} scope={scope} catalog={catalog} pending={pending} error={error} change={(next) => void change(next)}
          reset={() => void change(initial.scope)} ask={() => setDockOpen(true)} />}
        {view === "forecast" && <ForecastView catalog={catalog} scope={validatedScope} />}
        {view === "history" && <HistoryView assistant={assistant} rerun={(question) => { setDockOpen(true); void assistant.ask(question); }} />}
        {view === "data" && <DataView dataset={dataset} mode={mode} />}
        {view === "evidence" && <EvidenceView key={hash} hash={hash} />}
      </main>
    </div>
    <AssistantDock assistant={assistant} open={dockOpen} setOpen={setDockOpen} model={model}
      apply={(query) => { void change({ ...query, group: "none", metric: "orders", limit: null, minSample: null, chart: "auto" }); navigate("overview"); }} />
  </div>;
}
