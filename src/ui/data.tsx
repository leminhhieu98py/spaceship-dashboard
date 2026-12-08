"use client";

import { useState, type FormEvent } from "react";
import { Database, FileCheck2, TriangleAlert, UploadCloud } from "lucide-react";
import type { Coverage, DataIssue, Format, Order } from "@/core/orders";
import type { Dataset } from "@/server/warehouse";
import { displayDate, number, statusLabels } from "./format";
import { post, type RequestFailure } from "./api";

type Preview = { count: number; duplicates: number; coverage: Coverage; sample: Pick<Order, "orderId" | "orderDate" | "status" | "carrier" | "quantity">[] };
const FILE_LIMIT = 400_000;

export function DataView({ dataset, mode }: { dataset: Dataset; mode: "demo" | "postgres" }) {
  const [file, setFile] = useState<File>();
  const [format, setFormat] = useState<Format>("csv");
  const [mapping, setMapping] = useState("");
  const [preview, setPreview] = useState<Preview>();
  const [issues, setIssues] = useState<DataIssue[]>([]);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);

  async function validate(event: FormEvent) {
    event.preventDefault();
    setPreview(undefined);
    setError("");
    setIssues([]);
    if (!file || pending) return;
    if (file.size > FILE_LIMIT) { setError("The preview accepts files up to 400 kB. Use the managed import for larger files."); return; }
    let fieldMap: unknown;
    try { fieldMap = mapping.trim() ? JSON.parse(mapping) : undefined; }
    catch { setError("Field mapping must be a valid JSON object."); return; }
    setPending(true);
    try {
      const result = await post<Preview>("/api/datasets/preview", { format, content: await file.text(), mapping: fieldMap });
      setPreview(result);
    } catch (error) {
      const failure = error as RequestFailure;
      setError(failure.message || "Could not validate the file.");
      if (Array.isArray(failure.body?.issues)) setIssues(failure.body.issues as DataIssue[]);
    } finally { setPending(false); }
  }

  return <>
    <header className="page-heading"><div><h1>Data sources</h1><p>Inspect the active snapshot and validate incoming order files.</p></div></header>
    <section className="surface panel">
      <div className="panel-heading"><div><h2><Database size={18} /> Active dataset</h2><p>{mode === "demo" ? "Read-only demo snapshot" : "Read-only Postgres snapshot"}</p></div></div>
      <dl className="dataset-grid"><div><dt>Snapshot</dt><dd>{dataset.name}</dd></div><div><dt>Order records</dt><dd>{number.format(dataset.count)}</dd></div><div><dt>Coverage through</dt><dd>{displayDate(dataset.coverage.asOf)}</dd></div><div><dt>Version</dt><dd className="version">{dataset.version.slice(0, 12)}</dd></div></dl>
      <h3 className="caveat-heading"><TriangleAlert size={15} /> Data caveats behind every number</h3>
      <ul className="caveats">
        <li><strong>Late is a status, not an SLA.</strong> The source has no promised delivery date, so “delayed” status is the late proxy and on-time rate = delivered ÷ (delivered + delayed) with a delivery date.</li>
        <li><strong>Relative dates follow the data.</strong> “Last month” means the latest complete month in the snapshot ({displayDate(dataset.coverage.asOf)}), not today’s calendar.</li>
        <li><strong>Exceptions, in-transit and canceled orders</strong> are excluded from on-time rate and delivery time; canceled orders are excluded from demand.</li>
        <li><strong>Order value is recorded, not recognised revenue.</strong> In the demo file, promotional rows store quantity × unit price without the discount applied.</li>
        <li><strong>SKUs are sparse</strong> (most have one to three orders), so forecasts work at category level and SKU requests explain why they cannot be fitted.</li>
      </ul>
    </section>
    <section className="surface panel section-gap">
      <div className="panel-heading"><div><h2><UploadCloud size={18} /> Validate an input file</h2><p>Preview CSV, JSON, and NDJSON using the same normalized order fields. Validation leaves the active snapshot unchanged.</p></div></div>
      <form onSubmit={validate}>
        <div className="form-line">
          <label className="field"><span>File</span><input type="file" accept=".csv,.json,.ndjson,.jsonl" onChange={(event) => {
            const next = event.target.files?.[0];
            setFile(next);
            setError("");
            setIssues([]);
            setPreview(undefined);
            const suffix = next?.name.split(".").pop()?.toLowerCase();
            if (suffix === "json") setFormat("json");
            else if (suffix === "ndjson" || suffix === "jsonl") setFormat("ndjson");
            else setFormat("csv");
          }} /></label>
          <label className="field"><span>Format</span><select value={format} onChange={(event) => setFormat(event.target.value as Format)}><option value="csv">CSV</option><option value="json">JSON</option><option value="ndjson">NDJSON</option></select></label>
          <button className="primary" type="submit" disabled={!file || pending}>{pending ? "Validating…" : "Validate file"}</button>
        </div>
        <details className="mapping"><summary>Custom field mapping</summary><label className="field"><span>Map canonical fields to source columns</span><textarea value={mapping} onChange={(event) => setMapping(event.target.value)} placeholder={'{"orderId":"shipment_ref","quantity":"pieces"}'} rows={3} maxLength={2_000} /></label></details>
      </form>
      {(preview || error) && <div data-testid="input-preview" className="section-gap" aria-live="polite">
        {error && <p className="notice notice--error" role="alert">{error}</p>}
        {issues.length > 0 && <ul className="issue-list">{issues.map(({ row, message }, index) => <li key={index}>{row > 0 ? "Row " + row + ": " : ""}{message}</li>)}</ul>}
        {preview && <>
          <h3 className="inline-heading"><FileCheck2 size={17} /> {number.format(preview.count)} valid order{preview.count === 1 ? "" : "s"}</h3>
          <p>{preview.duplicates} identical duplicates · Coverage through {displayDate(preview.coverage.asOf)}</p>
          <div className="table-scroll"><table aria-label="Validated order preview"><thead><tr><th scope="col">Order</th><th scope="col">Order date</th><th scope="col">Status</th><th scope="col">Carrier</th><th scope="col" className="numeric">Units</th></tr></thead>
            <tbody>{preview.sample.map((order, index) => <tr key={index}><th scope="row">{order.orderId}</th><td>{order.orderDate}</td><td>{statusLabels[order.status]}</td><td>{order.carrier}</td><td className="numeric">{order.quantity}</td></tr>)}</tbody>
          </table></div>
        </>}
      </div>}
    </section>
  </>;
}
