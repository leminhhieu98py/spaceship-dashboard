import { test } from "node:test";
import assert from "node:assert/strict";
import { evidenceCsv } from "../src/core/export";

test("CSV evidence preserves numeric cells and neutralizes spreadsheet formulas in labels", () => {
  assert.equal(evidenceCsv([
    { label: '=HYPERLINK("https://example.com","link")', value: 2 / 7, numerator: 2, denominator: 7 },
    { label: " Paris, France ", value: null, numerator: 0, denominator: null },
  ]), 'group,value,numerator,denominator\r\n"\'=HYPERLINK(""https://example.com"",""link"")",0.2857142857142857,2,7\r\n" Paris, France ",,0,\r\n');
});
