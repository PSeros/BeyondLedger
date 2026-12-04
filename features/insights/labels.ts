import {BREAKDOWN_DIMENSIONS, type BreakdownDimension, type InsightsDomain} from "@/features/insights/params";
import type {TableLevel} from "@/features/insights/table";

// Domain-aware labels for the grouping (?by) and the table level: "Belege" for expenses, "Zahlungen"
// for income, "Buchungen" for savings; "Lieferant" vs "Quelle"; a pot ("Sparziel") is both category
// and counterparty of a saving. Pure and client-safe; returns `insights.*` message keys.

// For savings, counterparty and category are the same thing (the pot), so only category is offered.
export const dimensionsFor = (domain: InsightsDomain): readonly BreakdownDimension[] =>
  domain === "saving" ? BREAKDOWN_DIMENSIONS.filter((dimension) => dimension !== "counterparty") : BREAKDOWN_DIMENSIONS;

// The table's level switch: "Positionen", "Belege" (per domain), "pro {unit}".
export function tableLevelKey(level: TableLevel, domain: InsightsDomain): string {
  return level === "bill" ? `tableLevel.bill.${domain}` : `tableLevel.${level}`;
}

// Capitalized label (selects, column headers).
export function dimensionKey(dimension: BreakdownDimension, domain: InsightsDomain): string {
  if (domain === "saving" && (dimension === "category" || dimension === "counterparty")) return "byTarget";
  if (dimension === "counterparty") return `byCounterpartyIn.${domain}`;
  return {weekday: "boxByWeekday", category: "byCategory", tag: "byTag"}[dimension];
}

// Lower-case form for running text ("Anteil nach Kategorie").
export function groupKey(dimension: BreakdownDimension, domain: InsightsDomain): string {
  if (domain === "saving" && (dimension === "category" || dimension === "counterparty")) return "groupTarget";
  if (dimension === "counterparty") return `groupCounterpartyIn.${domain}`;
  return `group.${dimension}`;
}
