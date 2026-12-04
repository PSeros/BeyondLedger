import type {InsightsSeries} from "@/features/insights/params";

// Series colours: one per domain, the same whether it is shown alone or beside the others.
const DOMAIN_COLORS: Record<InsightsSeries, string> = {
  expense: "var(--danger)",
  income: "var(--success)",
  saving: "var(--accent)",
};

export function seriesColor(key: InsightsSeries): string {
  return DOMAIN_COLORS[key];
}

// `insights.*` message key per series.
export const SERIES_LABEL_KEYS: Record<InsightsSeries, "domainExpense" | "domainIncome" | "domainSaving"> = {
  expense: "domainExpense",
  income: "domainIncome",
  saving: "domainSaving",
};
