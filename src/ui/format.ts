import { isCurrency, isPercentage, type Metric } from "@/core/analytics";

export const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });
export const percent = new Intl.NumberFormat("en-US", { style: "percent", maximumFractionDigits: 1 });
export const formatMetric = (value: number | null, metric: Metric) => {
  if (value === null) return "—";
  if (isPercentage(metric)) return percent.format(value);
  if (isCurrency(metric)) return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(value);
  if (metric === "averageDays") return number.format(value) + " d";
  return number.format(value);
};

export function displayDate(date: string, year = true) {
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: year ? "numeric" : undefined, timeZone: "UTC" }).format(new Date(date + "T00:00:00Z"));
}

export function displayMonth(month: string) {
  return new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" }).format(new Date(month + "-01T00:00:00Z"));
}

export function displayLabel(value: string) {
  if (/^\d{4}-\d{2}$/.test(value)) return displayMonth(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return displayDate(value, false);
  return statusLabels[value] ?? value;
}

export const statusLabels: Record<string, string> = {
  delivered: "Delivered on time",
  delayed: "Delivered late",
  in_transit: "In transit",
  exception: "Exception",
  canceled: "Canceled",
};

export const statusColors: Record<string, string> = {
  delivered: "var(--chart-green)",
  delayed: "var(--chart-amber)",
  in_transit: "var(--chart-blue)",
  exception: "var(--chart-violet)",
  canceled: "var(--chart-grey)",
};
