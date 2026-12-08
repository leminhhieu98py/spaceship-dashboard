"use client";

import { ArrowUpRight } from "lucide-react";
import { metricLabels, type Analysis, type Query } from "@/core/analytics";
import type { Citation } from "@/core/citations";
import { formatMetric, number } from "./format";

export function describeScope(query: Query) {
  const active = [query.carrier, query.region, query.category, query.sku, query.warehouse, query.status, query.destination, query.origin, query.client].filter(Boolean);
  const bounds = [query.limit ? "top " + query.limit : null, query.minSample ? "at least " + query.minSample + " per group" : null].filter(Boolean);
  return [
    query.start + " through " + query.end + " · " + (query.dateField === "deliveryDate" ? "Delivery date" : "Order date"),
    (active.length ? active.join(" / ") : "All available filters") + (bounds.length ? " · " + bounds.join(", ") : ""),
  ];
}

export function AnalysisEvidence({ result }: { result: Analysis }) {
  const { query, rows } = result;
  return <div className="evidence">
    <p>{result.definition}</p>
    <p>Metric <strong>{metricLabels[query.metric]}</strong> · Dimension <strong>{query.group === "none" ? "Total" : query.group}</strong></p>
    <div className="table-scroll"><table aria-label="Underlying data">
      <thead><tr><th scope="col">Group</th><th scope="col" className="numeric">Value</th><th scope="col" className="numeric">Numerator</th><th scope="col" className="numeric">Denominator</th></tr></thead>
      <tbody>{rows.map(({ label, value, numerator, denominator, partial }) => <tr key={label}>
        <th scope="row">{label}{partial && <span className="tag">partial</span>}</th>
        <td className="numeric">{formatMetric(value, query.metric)}</td><td className="numeric">{number.format(numerator)}</td><td className="numeric">{denominator === null ? "—" : number.format(denominator)}</td>
      </tr>)}</tbody>
    </table></div>
    {!rows.length && <p>No underlying rows are available.</p>}
    {result.truncated && <p>The table is limited to the first 60 groups. Narrow the date range or change the dimension for more detail.</p>}
  </div>;
}

export function Citations({ links }: { links: Citation[] }) {
  if (!links.length) return null;
  return <nav aria-label="Cited evidence" className="citation-row">
    {links.map(({ title, href }, index) => <a key={href} href={href}>
      <span aria-hidden="true">{index + 1}</span>{title}<ArrowUpRight size={13} />
    </a>)}
  </nav>;
}
