"use client";

import { useState, type FormEvent } from "react";
import { TrendingUp } from "lucide-react";
import type { Query } from "@/core/analytics";
import { methodLabels, type Forecast } from "@/core/forecast";
import type { Catalog } from "@/server/warehouse";
import { DemandChart } from "./charts";
import { number } from "./format";
import { SelectFilter } from "./overview";
import { post } from "./api";

function modelName({ method, window, alpha, beta }: Extract<Forecast, { kind: "forecast" }>["scores"][number]) {
  if (method === "movingAverage") return `${methodLabels[method]} (${window} months)`;
  if (method === "exponential") return `${methodLabels[method]} (α ${alpha})`;
  if (method === "holt") return `${methodLabels[method]} (α ${alpha}, β ${beta})`;
  return methodLabels[method];
}

export function ForecastResult({ result, anchorEvidence = false }: { result: Forecast; anchorEvidence?: boolean }) {
  if (result.kind === "insufficient") return <div>
    <p role="status" className="notice">{result.message}</p>
    {result.history.length > 0 && <details className="metric-details" id={anchorEvidence ? "proof-table" : undefined} tabIndex={anchorEvidence ? -1 : undefined} open={anchorEvidence || undefined}>
      <summary>Historical demand</summary>
      <div className="table-scroll"><table aria-label="Historical demand"><thead><tr><th scope="col">Month</th><th scope="col" className="numeric">Recorded units</th></tr></thead>
        <tbody>{result.history.map(({ month, units }) => <tr key={month}><th scope="row">{month}</th><td className="numeric">{number.format(units)}</td></tr>)}</tbody>
      </table></div>
    </details>}
  </div>;
  const series = result.input.sku || result.input.category || "All product categories";
  return <div className="forecast-result">
    <div className="forecast-summary">
      <div><span>Recommended plan</span><strong>{number.format(result.recommendedUnits)} <small>units</small></strong><span>{series} · {result.input.horizon} month{result.input.horizon === 1 ? "" : "s"}</span></div>
      <div><span>Forecast demand + safety stock</span><strong>{number.format(result.planningUnits)} <small>+ {number.format(result.safetyStock)}</small></strong><span>{Math.round(result.serviceLevel * 100)}% service level</span></div>
      <div><span>Selected model</span><strong className="model-name">{modelName(result.scores[0])}</strong><span>Lowest rolling validation error</span></div>
    </div>
    <div className="forecast-scope">Monthly order quantities · {result.input.region ?? "All regions"} / {result.input.carrier ?? "All carriers"} / {result.input.warehouse ?? "All warehouses"}</div>
    <div id={anchorEvidence ? "proof-chart" : undefined} tabIndex={anchorEvidence ? -1 : undefined}><DemandChart forecast={result} /></div>
    <div className="forecast-tables">
      <section id={anchorEvidence ? "proof-table" : undefined} tabIndex={anchorEvidence ? -1 : undefined}><h3>Projected demand</h3><div className="table-scroll"><table aria-label="Projected demand"><thead><tr><th scope="col">Month</th><th scope="col" className="numeric">Units</th><th scope="col" className="numeric">80% range</th></tr></thead>
        <tbody>{result.values.map(({ month, units, low, high }) => <tr key={month}><th scope="row">{month}</th><td className="numeric">{number.format(units)}</td><td className="numeric">{number.format(low)}–{number.format(high)}</td></tr>)}</tbody>
      </table></div></section>
      <section><h3>Validation scores</h3><div className="table-scroll"><table aria-label="Validation scores"><thead><tr><th scope="col">Model</th><th scope="col" className="numeric">MAE</th><th scope="col" className="numeric">RMSE</th><th scope="col" className="numeric">Folds</th></tr></thead>
        <tbody>{result.scores.map((score) => <tr key={modelName(score)}><th scope="row">{modelName(score)}</th><td className="numeric">{number.format(score.mae)}</td><td className="numeric">{number.format(score.rmse)}</td><td className="numeric">{score.folds}</td></tr>)}</tbody>
      </table></div></section>
    </div>
    <p className="panel-footnote">{result.note} Backtests fit on earlier months and score later months only.</p>
  </div>;
}

export function ForecastView({ catalog, scope }: { catalog: Catalog; scope: Query }) {
  const [category, setCategory] = useState(scope.category);
  const [sku, setSku] = useState(scope.sku ?? "");
  const [horizon, setHorizon] = useState(4);
  const [result, setResult] = useState<Forecast>();
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function run(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    setResult(undefined);
    setError("");
    setPending(true);
    try {
      const selection = { horizon, category: sku.trim() ? null : category, sku: sku.trim() || null, region: scope.region, carrier: scope.carrier, warehouse: scope.warehouse };
      setResult(await post<Forecast>("/api/insights", { operation: "forecast", selection }));
    } catch (error) {
      setError(error instanceof Error ? error.message : "The forecast could not be completed.");
    } finally { setPending(false); }
  }

  return <>
    <header className="page-heading"><div><h1>Demand forecast</h1><p>Estimate upcoming order quantities using recorded demand and a measured baseline.</p></div></header>
    <section className="surface panel">
      <div className="panel-heading"><div><h2><TrendingUp size={18} /> Forecast settings</h2><p>A specific SKU takes priority when supplied.</p></div></div>
      <form className="form-line" onSubmit={run}>
        <SelectFilter label="Category" values={catalog.category} value={category} onChange={setCategory} />
        <label className="field"><span>SKU</span><input value={sku} onChange={(event) => setSku(event.target.value)} placeholder="Optional SKU" maxLength={120} /></label>
        <label className="field"><span>Horizon</span><select value={horizon} onChange={(event) => setHorizon(Number(event.target.value))}>
          {Array.from({ length: 12 }, (_, index) => index + 1).map((month) => <option value={month} key={month}>{month} month{month === 1 ? "" : "s"}</option>)}
        </select></label>
        <button type="submit" className="primary" disabled={pending}>{pending ? "Fitting models…" : "Run forecast"}</button>
      </form>
      {error && <p role="alert" className="notice notice--error">{error}</p>}
    </section>
    {result && <section className="surface panel section-gap" data-testid="forecast-result"><div className="panel-heading"><div><h2>Forecast results</h2><p>Historical demand and projected planning quantities</p></div></div><ForecastResult result={result} /></section>}
  </>;
}
