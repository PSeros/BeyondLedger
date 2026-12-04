// Type-only: budgetSmartMatch imports Prisma, and this module is also loaded on the client.
import type {FacetGroup, FacetSelection} from "@/features/budget/db/budgetSmartMatch";
import {monthKey, parseMonthAnchor} from "@/features/budget/period";

// The Insights page state, all of it in the URL (shared by the page, the table/export API routes and,
// later, saved views). Neutral module: no "use client", so Server Components get real values.
//
// Signed id lists: `?ic=3,-7` includes item category 3 and excludes 7 — the budget tri-state, flat.

// "both" (kept as the URL value so saved views survive) shows every series side by side.
export const INSIGHTS_DOMAINS = ["expense", "income", "saving", "both"] as const;
export type InsightsDomain = (typeof INSIGHTS_DOMAINS)[number];

export const INSIGHTS_SERIES = ["expense", "income", "saving"] as const;
export type InsightsSeries = (typeof INSIGHTS_SERIES)[number];

export const seriesOf = (domain: InsightsDomain): InsightsSeries[] =>
  domain === "both" ? [...INSIGHTS_SERIES] : [domain];

// The time window: one calendar month, quarter or year (picked as a year plus a month / quarter and
// carried as a month anchor ?at inside it, stepped by the navigator), all time, or a date range
// (?from/?to, inclusive).
export const WINDOW_TYPES = ["month", "quarter", "year", "all", "range"] as const;
export type WindowType = (typeof WINDOW_TYPES)[number];
export const DEFAULT_WINDOW_TYPE: WindowType = "month";

// Older links and saved views carry the budget period types.
const LEGACY_WINDOW_TYPES: Record<string, WindowType> = {
  MONTHLY: "month",
  QUARTERLY: "quarter",
  YEARLY: "year",
  MONTH_OF_YEAR: "month",
  RANGE: "range",
  OPEN: "all",
};

export type InsightsWindow = {
  type: WindowType;
  anchor: string; // YYYY-MM, a month inside the month / quarter / year
  from: string | null;
  to: string | null;
};

// What one value is: the total of one day / week / month / quarter / year of the window (empty ones
// count as 0). Drives the time chart's bars, the share card's averages, the KPIs, the spread and the
// distribution. Ordered small to large.
export const STAT_UNITS = ["day", "week", "month", "quarter", "year"] as const;
export type StatUnit = (typeof STAT_UNITS)[number];

// A unit larger than the window would be one partial value, so a window offers units up to its own size.
const LARGEST_UNIT: Record<WindowType, StatUnit> = {month: "month", quarter: "quarter", year: "year", all: "year", range: "year"};

export const unitsForWindow = (type: WindowType): StatUnit[] =>
  STAT_UNITS.slice(0, STAT_UNITS.indexOf(LARGEST_UNIT[type]) + 1);

// The unit until one is picked (?u): about 6–40 values for the window.
export function defaultUnitFor(window: InsightsWindow): StatUnit {
  if (window.type === "month") return "day";
  if (window.type === "quarter") return "week";
  if (window.type === "range" && window.from && window.to) {
    const days = (Date.parse(window.to) - Date.parse(window.from)) / 86_400_000 + 1;
    if (days <= 31) return "day";
    if (days <= 190) return "week";
    if (days <= 366 * 4) return "month";
    return "year";
  }
  return "month";
}

export const STAT_KEYS = ["count", "sum", "mean", "median", "min", "max", "stdDev", "variance", "p90"] as const;
export type StatKey = (typeof STAT_KEYS)[number];

export const BREAKDOWN_DIMENSIONS = ["weekday", "category", "counterparty", "tag"] as const;
export type BreakdownDimension = (typeof BREAKDOWN_DIMENSIONS)[number];

export type SignedIds = {include: number[]; exclude: number[]};

export type IncomeSelection = {categoryIds: SignedIds; sourceIds: SignedIds};

export type SavingSelection = {targetIds: SignedIds};

export type InsightsQuery = {
  domain: InsightsDomain;
  window: InsightsWindow;
  unit: StatUnit;
  by: BreakdownDimension;
  // Expense selectors; its tagIds also filter income and savings.
  expense: FacetSelection;
  income: IncomeSelection;
  saving: SavingSelection;
};

// URL key per selector. Tags (`t`) are shared by every domain.
export const EXPENSE_PARAM_KEYS: Record<keyof FacetGroup, string> = {
  itemCategoryIds: "ic",
  contractCategoryIds: "cc",
  supplierCategoryIds: "sc",
  supplierIds: "s",
  tagIds: "t",
};
export const INCOME_PARAM_KEYS: Record<keyof IncomeSelection, string> = {
  categoryIds: "inc",
  sourceIds: "src",
};
export const SAVING_PARAM_KEYS: Record<keyof SavingSelection, string> = {
  targetIds: "tg",
};

type ParamSource = URLSearchParams | Record<string, string | string[] | undefined>;

function read(source: ParamSource, key: string): string | null {
  if (source instanceof URLSearchParams) return source.get(key);
  const value = source[key];
  return Array.isArray(value) ? (value[0] ?? null) : (value ?? null);
}

export function parseSignedIds(value: string | null): SignedIds {
  const include: number[] = [];
  const exclude: number[] = [];
  for (const part of (value ?? "").split(",")) {
    const n = Number(part);
    if (!Number.isInteger(n) || n === 0) continue;
    const target = n > 0 ? include : exclude;
    if (!target.includes(Math.abs(n))) target.push(Math.abs(n));
  }
  // A value can't be both; include wins.
  return {include, exclude: exclude.filter((id) => !include.includes(id))};
}

export function serializeSignedIds({include, exclude}: SignedIds): string {
  return [...include.map(String), ...exclude.map((id) => `-${id}`)].join(",");
}

function isIsoDate(value: string | null): value is string {
  return value != null && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(value));
}

export function parseInsightsQuery(source: ParamSource): InsightsQuery {
  const rawDomain = read(source, "dom");
  const domain = (INSIGHTS_DOMAINS as readonly string[]).includes(rawDomain ?? "") ? (rawDomain as InsightsDomain) : "expense";

  const rawType = read(source, "p") ?? "";
  const type = (WINDOW_TYPES as readonly string[]).includes(rawType) ? (rawType as WindowType) : Object.hasOwn(LEGACY_WINDOW_TYPES, rawType) ? LEGACY_WINDOW_TYPES[rawType] : DEFAULT_WINDOW_TYPE;
  let anchor = parseMonthAnchor(read(source, "at"));
  // The old "specific month" (?m) was a month of the anchor's year.
  const legacyMonth = Number(read(source, "m"));
  if (rawType === "MONTH_OF_YEAR" && Number.isInteger(legacyMonth) && legacyMonth >= 1 && legacyMonth <= 12) {
    anchor = new Date(Date.UTC(anchor.getUTCFullYear(), legacyMonth - 1, 1));
  }
  const from = read(source, "from");
  const to = read(source, "to");
  const window: InsightsWindow = {
    type,
    anchor: monthKey(anchor),
    from: isIsoDate(from) ? from : null,
    to: isIsoDate(to) ? to : null,
  };

  const empty = (): FacetGroup => ({itemCategoryIds: [], contractCategoryIds: [], supplierCategoryIds: [], supplierIds: [], tagIds: []});
  const include = empty();
  const exclude = empty();
  for (const [field, key] of Object.entries(EXPENSE_PARAM_KEYS) as [keyof FacetGroup, string][]) {
    const ids = parseSignedIds(read(source, key));
    include[field] = ids.include;
    exclude[field] = ids.exclude;
  }

  // A unit too large for the window falls back to the window's own size; the old entry units
  // ("item" / "bill") to the default.
  const rawUnit = read(source, "u");
  const units = unitsForWindow(type);
  const unit = !(STAT_UNITS as readonly string[]).includes(rawUnit ?? "") ? defaultUnitFor(window)
    : units.includes(rawUnit as StatUnit) ? (rawUnit as StatUnit) : units[units.length - 1];

  const rawBy = read(source, "by");
  const parsedBy = (BREAKDOWN_DIMENSIONS as readonly string[]).includes(rawBy ?? "") ? (rawBy as BreakdownDimension) : "category";
  // A saving's counterparty is its pot, the same as its category.
  const by = domain === "saving" && parsedBy === "counterparty" ? "category" : parsedBy;

  return {
    domain,
    unit,
    by,
    window,
    expense: {include, exclude},
    income: {
      categoryIds: parseSignedIds(read(source, INCOME_PARAM_KEYS.categoryIds)),
      sourceIds: parseSignedIds(read(source, INCOME_PARAM_KEYS.sourceIds)),
    },
    saving: {
      targetIds: parseSignedIds(read(source, SAVING_PARAM_KEYS.targetIds)),
    },
  };
}

// The canonical query string for a view: defaults omitted, the month anchor (?at) left out so the
// view always opens on the current period.
export function serializeViewQuery(query: InsightsQuery): string {
  const params = new URLSearchParams();
  const set = (key: string, value: string | null) => {
    if (value) params.set(key, value);
  };
  set("dom", query.domain === "expense" ? null : query.domain);
  set("p", query.window.type === DEFAULT_WINDOW_TYPE ? null : query.window.type);
  if (query.window.type === "range") {
    set("from", query.window.from);
    set("to", query.window.to);
  }
  for (const [field, key] of Object.entries(EXPENSE_PARAM_KEYS) as [keyof FacetGroup, string][]) {
    set(key, serializeSignedIds({include: query.expense.include[field], exclude: query.expense.exclude[field]}));
  }
  set(INCOME_PARAM_KEYS.categoryIds, serializeSignedIds(query.income.categoryIds));
  set(INCOME_PARAM_KEYS.sourceIds, serializeSignedIds(query.income.sourceIds));
  set(SAVING_PARAM_KEYS.targetIds, serializeSignedIds(query.saving.targetIds));
  set("u", query.unit === defaultUnitFor(query.window) ? null : query.unit);
  set("by", query.by === "category" ? null : query.by);
  return params.toString();
}

export type ValidIds = {
  itemCategoryIds: Set<number>;
  contractCategoryIds: Set<number>;
  supplierCategoryIds: Set<number>;
  supplierIds: Set<number>;
  tagIds: Set<number>;
  incomeCategoryIds: Set<number>;
  incomeSourceIds: Set<number>;
  savingTargetIds: Set<number>;
};

// Drops ids that no longer exist (a category deleted after a view was saved).
export function dropUnknownIds(query: InsightsQuery, valid: ValidIds): InsightsQuery {
  const keep = (ids: SignedIds, set: Set<number>): SignedIds => ({
    include: ids.include.filter((id) => set.has(id)),
    exclude: ids.exclude.filter((id) => set.has(id)),
  });
  const include = {...query.expense.include};
  const exclude = {...query.expense.exclude};
  for (const field of Object.keys(EXPENSE_PARAM_KEYS) as (keyof FacetGroup)[]) {
    const kept = keep({include: include[field], exclude: exclude[field]}, valid[field]);
    include[field] = kept.include;
    exclude[field] = kept.exclude;
  }
  return {
    ...query,
    expense: {include, exclude},
    income: {
      categoryIds: keep(query.income.categoryIds, valid.incomeCategoryIds),
      sourceIds: keep(query.income.sourceIds, valid.incomeSourceIds),
    },
    saving: {
      targetIds: keep(query.saving.targetIds, valid.savingTargetIds),
    },
  };
}
