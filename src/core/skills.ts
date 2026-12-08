export const toolNames = ["analytics", "forecast", "draftReport", "clarify"] as const;

export const skillGuidance = [
  "Analytics compares observed aggregates. To investigate why a count changed, request comparePrevious and a useful breakdown. Treat contributions as descriptive evidence, never causality.",
  "Forecast estimates future order quantities. Use only the requested category or SKU, preserve authorized filters, and choose a horizon of 1 to 12 months.",
  "Draft report summarizes evidence from the active query scope. Use it when the user asks to prepare a draft. External delivery and publishing are outside the tool catalog.",
  "Clarify when the question is ambiguous, unrelated to logistics analytics, or outside the operation scope.",
] as const;
