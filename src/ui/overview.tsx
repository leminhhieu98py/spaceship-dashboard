"use client";

import { ArrowDownRight, ArrowUpRight, Box, CalendarDays, CheckCheck, Clock3, PackageCheck, RotateCcw, TriangleAlert } from "lucide-react";
import { useId } from "react";
import { RELIABLE_SAMPLE, type Overview, type Query } from "@/core/analytics";
import type { Catalog } from "@/server/warehouse";
import { Composition, DataChart, PerformanceChart } from "./charts";
import { displayDate, number, percent } from "./format";

export function SelectFilter({ label, values, value, onChange }: { label: string; values: string[]; value: string | null; onChange: (value: string | null) => void }) {
  const id = useId();
  return <div className="field"><label htmlFor={id}>{label}</label>
    <select id={id} value={value ?? ""} onChange={(event) => onChange(event.target.value || null)}>
      <option value="">All {label === "Category" ? "categories" : label.toLowerCase() + "s"}</option>
      {value && !values.includes(value) && <option value={value}>{value}</option>}
      {values.map((option) => <option key={option} value={option}>{option}</option>)}
    </select>
  </div>;
}

export function OverviewView({ result, scope, catalog, pending, error, change, reset, ask }: {
  result: Overview; scope: Query; catalog: Catalog; pending: boolean; error: string; change: (next: Query) => void; reset: () => void; ask: () => void;
}) {
  const k = result.kpis;
  const available = result.coverage !== "outside";
  const byDelivery = result.scope.dateField === "deliveryDate";
  const tiles = [
    { id: "orders", label: "Total orders", value: number.format(k.orders), note: "Orders in selected range", icon: Box, tone: "neutral" },
    { id: "delivered", label: "Delivered orders", value: number.format(k.completed), note: number.format(k.delivered) + " marked on time", icon: PackageCheck, tone: "neutral" },
    { id: "delayed", label: "Delayed orders", value: number.format(k.delayed), note: "Completed late deliveries", icon: TriangleAlert, tone: "warning" },
    { id: "on-time", label: "On-time delivery", value: k.onTimeRate === null ? "—" : percent.format(k.onTimeRate), note: "Of completed deliveries", icon: CheckCheck, tone: "highlight" },
    { id: "average", label: "Avg. delivery time", value: k.averageDays === null ? "—" : number.format(k.averageDays), unit: k.averageDays === null ? "" : "days", note: "Order to delivery", icon: Clock3, tone: "neutral" },
  ];
  const openedRange = displayDate(result.scope.start) + " – " + displayDate(result.scope.end);
  return <>
    <header className="page-heading">
      <div><h1 id="tour-overview">Operations overview</h1><p>Monitor order volume, delivery performance, and carrier reliability.</p></div>
      <button className="primary" onClick={ask}>Investigate with AI <ArrowUpRight size={16} /></button>
    </header>
    <div className="surface filters" id="tour-filters">
      <label className="field"><span>From</span><input type="date" aria-label="From" value={scope.start} onChange={(event) => event.target.value && change({ ...scope, start: event.target.value })} /></label>
      <label className="field"><span>Through</span><input type="date" aria-label="Through" value={scope.end} onChange={(event) => event.target.value && change({ ...scope, end: event.target.value })} /></label>
      <SelectFilter label="Carrier" values={catalog.carrier} value={scope.carrier} onChange={(carrier) => change({ ...scope, carrier })} />
      <SelectFilter label="Region" values={catalog.region} value={scope.region} onChange={(region) => change({ ...scope, region })} />
      <SelectFilter label="Warehouse" values={catalog.warehouse} value={scope.warehouse} onChange={(warehouse) => change({ ...scope, warehouse })} />
      <button className="text-button reset-button" onClick={reset}><RotateCcw size={15} /> Reset filters</button>
    </div>
    {error && <p role="alert" className="notice notice--error">{error}</p>}
    {pending && <p className="sr-only" role="status">Refreshing overview</p>}
    <div className="section-caption"><span><CalendarDays size={15} /> {openedRange}</span>
      <label className="basis-control"><span className="sr-only">Date basis</span>
        <select value={scope.dateField} onChange={(event) => change({ ...scope, dateField: event.target.value as Query["dateField"] })}>
          <option value="orderDate">By order date</option><option value="deliveryDate">By delivery date</option>
        </select>
      </label>
    </div>
    {(scope.category || scope.sku) && <div className="scope-chips">
      {scope.category && <button className="text-button" onClick={() => change({ ...scope, category: null })} aria-label="Clear category filter">Category · {scope.category} ×</button>}
      {scope.sku && <button className="text-button" onClick={() => change({ ...scope, sku: null })} aria-label="Clear SKU filter">SKU · {scope.sku} ×</button>}
    </div>}
    {result.coverage !== "full" && <p className="notice">{result.coverage === "outside" ? "The selected period is outside source coverage." : "Part of this range is outside source coverage."}</p>}
    <section className="kpi-grid" id="tour-kpis" aria-label="Delivery performance indicators" aria-busy={pending}>
      {tiles.map(({ id, label, value, unit, note, icon: Icon, tone }) =>
        <article className={"surface kpi kpi--" + tone} key={id} data-testid={"kpi-" + id}>
          <div className="kpi-title"><span>{label}</span><span className="kpi-icon"><Icon size={16} aria-hidden="true" /></span></div>
          <p className="kpi-value">{available ? value : "—"}{available && unit && <small>{unit}</small>}</p>
          <p className="kpi-note">{note}</p>
        </article>)}
    </section>
    <div className="dashboard-grid">
      <section className="surface panel volume-panel">
        <div className="panel-heading"><div><h2>Order volume</h2><p>{byDelivery ? "Orders with delivery dates per month" : "Orders placed per month"}</p></div><span className="chart-key"><i /> Orders</span></div>
        <DataChart rows={result.volume} chart="line" metric="orders" />
        {result.volume.length > 0 && <details className="metric-details">
          <summary>View monthly counts</summary>
          <div className="table-scroll"><table aria-label="Monthly order counts">
            <thead><tr><th scope="col">Month</th><th scope="col" className="numeric">Orders</th></tr></thead>
            <tbody>{result.volume.map(({ label, value }) => <tr key={label}><th scope="row">{label}</th><td className="numeric">{value === null ? "—" : number.format(value)}</td></tr>)}</tbody>
          </table></div>
        </details>}
      </section>
      <section className="surface panel delivery-panel">
        <div className="panel-heading"><div><h2>Delivery status</h2><p>All orders in the selected range</p></div></div>
        <Composition rows={result.breakdown} />
      </section>
      <section className="surface panel performance-panel">
        <div className="panel-heading"><div><h2>Delivery performance</h2><p>Completed deliveries per delivery month, on time vs late</p></div>
          <div className="key-group"><span className="chart-key"><i /> On time</span><span className="chart-key chart-key--late"><i /> Late</span></div></div>
        <PerformanceChart rows={result.performance} />
      </section>
      <section className="surface panel carrier-panel" id="tour-evidence">
        <div className="panel-heading"><div><h2>Carrier reliability</h2><p>Ranked by the share of completed deliveries that arrived late</p></div><span className="chart-key"><ArrowDownRight size={15} /> Lower is better</span></div>
        {result.carriers.length ? <div className="table-scroll"><table aria-label="Carrier reliability">
          <thead><tr><th scope="col">Carrier</th><th scope="col" className="numeric">Completed</th><th scope="col" className="numeric">Late</th><th scope="col" className="rate-cell">Delay rate</th></tr></thead>
          <tbody>{result.carriers.map((row) => <tr key={row.label}><th scope="row">{row.label}{(row.denominator ?? 0) < RELIABLE_SAMPLE && <span className="tag" title={"Fewer than " + RELIABLE_SAMPLE + " completed deliveries"}>small sample</span>}</th><td className="numeric">{number.format(row.denominator ?? 0)}</td><td className="numeric">{number.format(row.numerator)}</td><td>
            <div className="rate"><div className="rate-track"><span style={{ width: Math.min((row.value ?? 0) * 100, 100) + "%" }} /></div><strong>{row.value === null ? "—" : percent.format(row.value)}</strong></div>
          </td></tr>)}</tbody>
        </table></div> : <p className="chart-empty">No carriers match this scope.</p>}
        <p className="panel-footnote">Completed deliveries require a delivery date and a delivered or delayed status. Exceptions are shown separately. Rates from fewer than {RELIABLE_SAMPLE} completed deliveries are marked as small samples.</p>
      </section>
    </div>
  </>;
}
