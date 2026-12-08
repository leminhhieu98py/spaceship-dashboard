"use client";

import { Area, Bar, CartesianGrid, Cell, ComposedChart, Line, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { Chart, Metric, QueryRow } from "@/core/analytics";
import type { Forecast } from "@/core/forecast";
import { displayLabel, formatMetric, number, statusColors } from "./format";

const color = "var(--chart-green)";
const axis = { fill: "var(--chart-axis)", fontSize: 11 };
const tooltipStyle = { backgroundColor: "var(--surface)", border: "1px solid var(--line)", borderRadius: 10 };

export function DataChart({ rows, chart, metric }: { rows: QueryRow[]; chart: Chart; metric: Metric }) {
  if (!rows.length || rows.every(({ value }) => value === null)) return <p className="chart-empty">No values are available in this scope.</p>;
  if (chart === "metric") return <p className="chart-value">{formatMetric(rows[0]?.value ?? null, metric)}</p>;
  if (chart === "donut") return <Composition rows={rows} />;
  const data = rows.map((row) => ({ ...row, name: displayLabel(row.label) }));
  if (chart === "table") return <div className="table-scroll"><table aria-label="Result values">
    <thead><tr><th scope="col">Group</th><th scope="col" className="numeric">Value</th></tr></thead>
    <tbody>{data.map(({ label, name, value }) => <tr key={label}><th scope="row">{name}</th><td className="numeric">{formatMetric(value, metric)}</td></tr>)}</tbody>
  </table></div>;
  if (chart === "hbar") return <div className="chart chart--ranking" role="img" aria-label="Values ranked by selected dimension" style={{ height: Math.max(160, data.length * 30 + 40) }}>
    <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 480, height: Math.max(160, data.length * 30 + 40) }}>
      <ComposedChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 4 }}>
        <CartesianGrid horizontal={false} stroke="var(--chart-grid)" strokeDasharray="3 4" />
        <XAxis type="number" tick={axis} tickLine={false} axisLine={false} tickFormatter={(v) => formatMetric(v, metric)} />
        <YAxis type="category" dataKey="name" tick={axis} tickLine={false} axisLine={false} width={112} interval={0} />
        <Tooltip formatter={(v) => formatMetric(Number(v), metric)} cursor={{ fill: "var(--chart-fill)" }} contentStyle={tooltipStyle} />
        <Bar dataKey="value" name="Value" fill={color} radius={[0, 4, 4, 0]} maxBarSize={22} isAnimationActive={false} />
      </ComposedChart>
    </ResponsiveContainer>
  </div>;
  return <div className="chart chart--trend" role="img" aria-label={chart === "line" ? "Trend over the selected period" : "Values by selected dimension"}>
    <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 480, height: 236 }}>
      <ComposedChart data={data} margin={{ top: 12, right: 10, left: -10, bottom: 3 }}>
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="3 4" />
        <XAxis dataKey="name" tick={axis} tickLine={false} axisLine={false} minTickGap={24} tickMargin={10} />
        <YAxis tick={axis} tickLine={false} axisLine={false} width={48} tickFormatter={(v) => formatMetric(v, metric)} />
        <Tooltip formatter={(v) => formatMetric(Number(v), metric)} cursor={{ fill: "var(--chart-fill)" }} contentStyle={tooltipStyle} />
        {chart === "line" ? <Area dataKey="value" name="Value" type="monotone" stroke={color} fill="var(--chart-fill)" strokeWidth={2.5} dot={{ r: 2, fill: color }} isAnimationActive={false} /> :
          <Bar dataKey="value" name="Value" fill={color} radius={[4, 4, 0, 0]} maxBarSize={34} isAnimationActive={false} />}
      </ComposedChart>
    </ResponsiveContainer>
  </div>;
}

export function Composition({ rows }: { rows: QueryRow[] }) {
  if (!rows.length) return <p className="chart-empty">No orders match these filters.</p>;
  const data = rows.filter(({ value }) => value && value > 0).map(({ label, value }) => ({ value, label, name: displayLabel(label) }));
  if (!data.length) return <p className="chart-empty">No orders match these filters.</p>;
  const total = data.reduce((sum, row) => sum + (row.value ?? 0), 0);
  return <div className="chart-composition">
    <div className="donut" role="img" aria-label={"Delivery status composition, " + total + " orders"}>
      <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 176, height: 176 }}>
        <PieChart><Pie data={data} dataKey="value" nameKey="name" innerRadius="72%" outerRadius="95%" paddingAngle={2} isAnimationActive={false}>
          {data.map(({ label }) => <Cell key={label} fill={statusColors[label] ?? color} />)}
        </Pie><Tooltip contentStyle={tooltipStyle} /></PieChart>
      </ResponsiveContainer>
      <div className="donut-label"><strong>{number.format(total)}</strong><span>orders</span></div>
    </div>
    <ul className="legend-list">
      {data.map(({ label, name, value }) => <li key={label}><i style={{ background: statusColors[label] ?? color }} /><span>{name}</span><strong>{number.format(value ?? 0)}</strong></li>)}
    </ul>
  </div>;
}

export function DemandChart({ forecast }: { forecast: Extract<Forecast, { kind: "forecast" }> }) {
  const last = forecast.history.at(-1)?.month;
  const rows = [
    ...forecast.history.map(({ month, units }) => ({ month: displayLabel(month) + " " + month.slice(2, 4), actual: units, projected: month === last ? units : null, range: month === last ? [units, units] : null })),
    ...forecast.values.map(({ month, units, low, high }) => ({ month: displayLabel(month) + " " + month.slice(2, 4), actual: null, projected: units, range: [low, high] })),
  ];
  return <>
    <div className="demand-legend" aria-label="Demand series">
      <span className="chart-key"><i /> Historical</span><span className="chart-key"><i /> Forecast</span><span className="chart-key chart-key--band"><i /> 80% range</span>
    </div>
    <div className="chart chart--forecast" role="img" aria-label="Historical and forecast demand in units by month">
    <ResponsiveContainer width="100%" height="100%" initialDimension={{ width: 600, height: 266 }}>
      <ComposedChart data={rows} margin={{ top: 10, right: 12, left: 0, bottom: 2 }}>
        <CartesianGrid vertical={false} stroke="var(--chart-grid)" strokeDasharray="3 4" />
        <XAxis dataKey="month" tick={axis} tickLine={false} axisLine={false} minTickGap={28} tickMargin={10} />
        <YAxis tick={axis} tickLine={false} axisLine={false} width={36} />
        <Area dataKey="range" name="80% range" stroke="none" fill="var(--chart-violet)" fillOpacity={0.14} isAnimationActive={false} />
        <Line dataKey="actual" name="Historical units" stroke={color} strokeWidth={2.5} dot={false} isAnimationActive={false} />
        <Line dataKey="projected" name="Forecast units" stroke="var(--chart-violet)" strokeWidth={2.5} strokeDasharray="6 4" dot={false} isAnimationActive={false} />
        <Tooltip contentStyle={tooltipStyle} />
      </ComposedChart>
    </ResponsiveContainer>
    </div>
  </>;
}
