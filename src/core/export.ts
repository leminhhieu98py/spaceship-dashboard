import type { QueryRow } from "./analytics";

function spreadsheetCell(label: string) {
  const formulaLike = /^[\s\uFEFF]*[=+\-@]/u.test(label) || /^[\t\r\n]/u.test(label);
  const safe = formulaLike ? "'" + label : label;
  return '"' + safe.replace(/"/g, '""') + '"';
}

export function evidenceCsv(rows: QueryRow[]) {
  const body = rows.map(({ label, value, numerator, denominator }) => [spreadsheetCell(label), value ?? "", numerator, denominator ?? ""].join(","));
  return ["group,value,numerator,denominator", ...body, ""].join("\r\n");
}
