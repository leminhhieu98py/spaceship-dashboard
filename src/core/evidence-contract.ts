import { z } from "zod";
import { dateFields, groupNames, metricNames, querySchema } from "./analytics";
import { forecastSchema } from "./forecast";

export const focusSchema = z.enum(["chart", "table"]);
export const snapshotVersion = z.string().min(1).max(128).regex(/^[a-zA-Z0-9_-]+$/);
export const evidenceSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("analytics"), version: snapshotVersion, focus: focusSchema, query: querySchema }),
  z.strictObject({ kind: z.literal("forecast"), version: snapshotVersion, focus: focusSchema, selection: forecastSchema }),
]);
export type EvidenceRequest = z.output<typeof evidenceSchema>;

const value = z.strictObject({
  label: z.string().max(120),
  value: z.number().nullable(),
  numerator: z.number(),
  denominator: z.number().nullable(),
  partial: z.literal(true).optional(),
});
export const analysisResultSchema = z.strictObject({
  query: querySchema, coverage: z.enum(["full", "partial", "outside"]),
  rows: z.array(value).max(60), chart: z.enum(["metric", "line", "column", "hbar", "donut", "table"]), chartNote: z.string().max(300).nullable(),
  truncated: z.boolean(), definition: z.string().max(500), cached: z.literal(true).optional(),
});

const month = z.strictObject({ month: z.string().regex(/^\d{4}-\d{2}$/), units: z.number().nonnegative() });
const method = z.enum(["naive", "movingAverage", "linear", "exponential", "holt"]);
const projected = z.strictObject({ month: z.string().regex(/^\d{4}-\d{2}$/), units: z.number().nonnegative(), low: z.number().nonnegative(), high: z.number().nonnegative() });
const parameter = z.number().min(0).max(1).nullable();
const forecastResultBase = { input: forecastSchema, history: z.array(month).max(36) };
export const forecastResultSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...forecastResultBase, kind: z.literal("insufficient"), activeMonths: z.number().int().nonnegative(), message: z.string().max(500),
  }),
  z.strictObject({
    ...forecastResultBase, kind: z.literal("forecast"), method, window: z.number().int().positive().nullable(), values: z.array(projected).max(12),
    scores: z.array(z.strictObject({
      method, window: z.number().positive().nullable(), alpha: parameter, beta: parameter,
      mae: z.number().nonnegative(), rmse: z.number().nonnegative(), folds: z.number().int().positive(), comparisons: z.number().int().positive(),
    })).max(8),
    planningUnits: z.number().int().nonnegative(), safetyStock: z.number().int().nonnegative(), serviceLevel: z.number().min(0).max(1),
    recommendedUnits: z.number().int().nonnegative(), note: z.string().max(500),
  }),
]);

const dimValues = z.array(z.string().max(120)).max(120);
export const snapshotCatalogSchema = z.strictObject({
  dataset: z.strictObject({
    name: z.string().max(120),
    count: z.number().int().positive(),
    version: snapshotVersion,
    coverage: z.strictObject({
      firstOrder: z.iso.date(), lastOrder: z.iso.date(), firstDelivery: z.iso.date().nullable(),
      lastDelivery: z.iso.date().nullable(), asOf: z.iso.date(), orderAsOf: z.iso.date().optional(),
    }),
  }),
  catalog: z.strictObject({ carrier: dimValues, region: dimValues, category: dimValues, warehouse: dimValues, destination: dimValues, origin: dimValues }),
  metrics: z.array(z.strictObject({ id: z.enum(metricNames), title: z.string(), definition: z.string() })),
  dimensions: z.array(z.enum(groupNames)),
  dateFields: z.array(z.enum(dateFields)),
});
