import {addDays, baselineOf, dateKey, utcDate} from "@/features/expense/shared/db/cumulativeChart";
import type {BaselineMetric} from "@/features/settings/lookback";
import type {InsightsRow} from "@/features/insights/db/insightsRows";
import type {BreakdownDimension, StatKey, StatUnit} from "@/features/insights/params";

// Pure stats over Insights rows. Calculated in TS because SQLite has no stddev/percentiles, and the
// row counts here are personal-finance sized.

export type StatValues = Record<StatKey, number | null>;

function quantile(sorted: number[], q: number): number {
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function computeStats(samples: number[]): StatValues {
  const count = samples.length;
  if (!count) {
    return {count: 0, sum: 0, mean: null, median: null, min: null, max: null, stdDev: null, variance: null, p90: null};
  }
  const sorted = [...samples].sort((a, b) => a - b);
  const sum = samples.reduce((acc, value) => acc + value, 0);
  const mean = sum / count;
  // Sample variance (n − 1); undefined for a single sample.
  const variance = count > 1 ? samples.reduce((acc, value) => acc + (value - mean) ** 2, 0) / (count - 1) : null;
  return {
    count,
    sum,
    mean,
    median: quantile(sorted, 0.5),
    min: sorted[0],
    max: sorted[count - 1],
    stdDev: variance == null ? null : Math.sqrt(variance),
    variance,
    p90: quantile(sorted, 0.9),
  };
}

// Monday of the ISO week containing `date`.
function weekStart(date: Date): Date {
  return addDays(date, -((date.getUTCDay() + 6) % 7));
}

function bucketStart(date: Date, unit: StatUnit): Date {
  const year = date.getUTCFullYear();
  if (unit === "week") return weekStart(date);
  if (unit === "month") return utcDate(year, date.getUTCMonth(), 1);
  if (unit === "quarter") return utcDate(year, Math.floor(date.getUTCMonth() / 3) * 3, 1);
  if (unit === "year") return utcDate(year, 0, 1);
  return date;
}

// A bucket's key is its first day (yyyy-mm-dd), whatever the unit.
function bucketKey(day: string, unit: StatUnit): string {
  if (unit === "day") return day;
  if (unit === "month") return `${day.slice(0, 7)}-01`;
  if (unit === "year") return `${day.slice(0, 4)}-01-01`;
  return dateKey(bucketStart(new Date(`${day}T00:00:00Z`), unit));
}

function nextBucket(date: Date, unit: StatUnit): Date {
  if (unit === "day") return addDays(date, 1);
  if (unit === "week") return addDays(date, 7);
  if (unit === "month") return utcDate(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
  if (unit === "quarter") return utcDate(date.getUTCFullYear(), date.getUTCMonth() + 3, 1);
  return utcDate(date.getUTCFullYear() + 1, 0, 1);
}

// Totals per bucket for every bucket touching [start, end), in order, keyed by the bucket's first
// day; empty buckets are 0.
export function bucketTotals(rows: InsightsRow[], unit: StatUnit, span: {start: Date; end: Date}): Map<string, number> {
  const totals = new Map<string, number>();
  for (let cursor = bucketStart(span.start, unit); cursor < span.end; cursor = nextBucket(cursor, unit)) {
    totals.set(bucketKey(dateKey(cursor), unit), 0);
  }
  for (const row of rows) {
    const key = bucketKey(row.date, unit);
    if (totals.has(key)) totals.set(key, (totals.get(key) ?? 0) + row.amount);
  }
  return totals;
}

// The samples for `unit`: one total per bucket of the span, empty ones as 0.
export function samplesFor(rows: InsightsRow[], unit: StatUnit, span: {start: Date; end: Date}): number[] {
  return [...bucketTotals(rows, unit, span).values()];
}

export type BreakdownRow = {label: string; amount: number; count: number; isOther: boolean; isUntagged: boolean};

const UNTAGGED = "\u0000untagged";
const OTHER = "\u0000other";

const weekdayOf = (row: InsightsRow) => (new Date(`${row.date}T00:00:00Z`).getUTCDay() + 6) % 7; // Mon = 0

// The group key(s) of a row. An entry with several tags belongs to each of them.
function groupKeys(row: InsightsRow, by: BreakdownDimension, weekdayNames: string[]): string[] {
  if (by === "weekday") return [weekdayNames[weekdayOf(row)]];
  if (by === "tag") return row.tags.length ? row.tags : [UNTAGGED];
  return [by === "category" ? row.category : row.counterparty];
}

function groupRows(rows: InsightsRow[], by: BreakdownDimension, weekdayNames: string[]): Map<string, InsightsRow[]> {
  const groups = new Map<string, InsightsRow[]>();
  for (const row of rows) {
    for (const key of groupKeys(row, by, weekdayNames)) groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  return groups;
}

const sumOf = (rows: InsightsRow[]) => rows.reduce((sum, row) => sum + row.amount, 0);

// Totals per group, biggest first (weekdays in calendar order), folded to `max` plus "Other". Tag
// totals can sum to more than the total (several tags per entry). Groups netting to ≤ 0 (bottle-
// deposit returns) have no share to draw and are dropped.
export function breakdown(rows: InsightsRow[], by: BreakdownDimension, weekdayNames: string[], max = 10): BreakdownRow[] {
  const groups = [...groupRows(rows, by, weekdayNames).entries()]
    .map(([key, list]) => ({key, amount: sumOf(list), count: list.length}))
    .filter((group) => group.amount > 0);
  if (by === "weekday") groups.sort((a, b) => weekdayNames.indexOf(a.key) - weekdayNames.indexOf(b.key));
  else groups.sort((a, b) => b.amount - a.amount);
  const kept = by === "weekday" || groups.length <= max + 1 ? groups : groups.slice(0, max);
  const rest = groups.slice(kept.length);
  if (rest.length) {
    kept.push({key: OTHER, amount: rest.reduce((s, g) => s + g.amount, 0), count: rest.reduce((s, g) => s + g.count, 0)});
  }
  return kept.map((group) => ({
    label: group.key === UNTAGGED || group.key === OTHER ? "" : group.key,
    amount: group.amount,
    count: group.count,
    isOther: group.key === OTHER,
    isUntagged: group.key === UNTAGGED,
  }));
}

// One period the baseline is built from: the stretch it covers and its rows.
export type Reference = {span: {start: Date; end: Date}; rows: InsightsRow[]};

// Splits rows fetched for all reference periods into one Reference per stretch. Like the dashboard's
// Ø line, a period only counts once it overlaps the data (the earliest row): weeks before the first
// entry are not zeros.
export function referencesFrom(
  spans: {period: {start: Date; end: Date}; stretch: {start: Date; end: Date}}[],
  rows: InsightsRow[],
  earliest: string | null,
): Reference[] {
  if (earliest == null) return [];
  const dataStart = new Date(`${earliest}T00:00:00Z`);
  return spans
    .filter(({period}) => period.end > dataStart)
    .map(({stretch}) => {
      const from = dateKey(stretch.start);
      const to = dateKey(stretch.end);
      return {span: stretch, rows: rows.filter((row) => row.date >= from && row.date < to)};
    });
}

export type ChangeRow = {label: string; now: number; baseline: number; delta: number; isOther: boolean; isUntagged: boolean};

// How each group's total compares with its baseline (the median / mean of its totals over the
// reference periods, 0 where it had none), the biggest differences first (weekdays in calendar
// order), folded to `max` plus "Other". Groups on their baseline are dropped.
export function changeByGroup(
  rows: InsightsRow[],
  references: InsightsRow[][],
  by: BreakdownDimension,
  weekdayNames: string[],
  metric: BaselineMetric,
  max = 8,
): ChangeRow[] {
  const totals = (list: InsightsRow[]) => new Map([...groupRows(list, by, weekdayNames)].map(([key, group]) => [key, sumOf(group)]));
  const now = totals(rows);
  const before = references.map(totals);
  const groups = [...new Set([...now.keys(), ...before.flatMap((map) => [...map.keys()])])]
    .map((key) => ({key, now: now.get(key) ?? 0, baseline: baselineOf(before.map((map) => map.get(key) ?? 0), metric) ?? 0}))
    .filter((group) => Math.abs(group.now - group.baseline) >= 0.005);
  if (by === "weekday") groups.sort((a, b) => weekdayNames.indexOf(a.key) - weekdayNames.indexOf(b.key));
  else groups.sort((a, b) => Math.abs(b.now - b.baseline) - Math.abs(a.now - a.baseline));
  const kept = by === "weekday" || groups.length <= max + 1 ? groups : groups.slice(0, max);
  const rest = groups.slice(kept.length);
  if (rest.length) {
    kept.push({key: OTHER, now: rest.reduce((s, g) => s + g.now, 0), baseline: rest.reduce((s, g) => s + g.baseline, 0)});
  }
  return kept.map((group) => ({
    label: group.key === UNTAGGED || group.key === OTHER ? "" : group.key,
    now: group.now,
    baseline: group.baseline,
    delta: group.now - group.baseline,
    isOther: group.key === OTHER,
    isUntagged: group.key === UNTAGGED,
  }));
}

export type BoxStats = {
  label: string;
  n: number;
  outOf?: number; // weekday boxes: how many such weekdays the span has (n = the ones with entries)
  mean: number;
  min: number;
  q1: number;
  median: number;
  q3: number;
  max: number;
  outliers: number[];
};

// Box-and-whisker for one group (Tukey: whiskers reach the furthest value within 1.5 × IQR, the rest
// are outliers).
export function boxFrom(label: string, values: number[]): BoxStats {
  const sorted = [...values].sort((a, b) => a - b);
  const q1 = quantile(sorted, 0.25);
  const q3 = quantile(sorted, 0.75);
  const fence = 1.5 * (q3 - q1);
  const inside = sorted.filter((v) => v >= q1 - fence && v <= q3 + fence);
  return {
    label,
    n: sorted.length,
    mean: sorted.reduce((sum, v) => sum + v, 0) / sorted.length,
    min: inside[0] ?? sorted[0],
    q1,
    median: quantile(sorted, 0.5),
    q3,
    max: inside[inside.length - 1] ?? sorted[sorted.length - 1],
    outliers: sorted.filter((v) => v < q1 - fence || v > q3 + fence),
  };
}

// The box samples of one group: the totals of the buckets that HAVE entries for this group (with
// sparse spending the empty ones would pin every median to 0). Only positive values — refunds have no
// place on a spend spread.
function groupSamples(rows: InsightsRow[], unit: StatUnit, span: {start: Date; end: Date}): number[] {
  return samplesFor(rows, unit, span).filter((value) => value > 0);
}

// One box per group (the `groups` biggest by total; weekdays in calendar order). Units above a day
// make no sense inside a weekday, so weekdays always use daily totals; `outOf` keeps how many of
// that weekday the span has.
export function boxesFor(
  rows: InsightsRow[],
  by: BreakdownDimension,
  unit: StatUnit,
  span: {start: Date; end: Date},
  weekdayNames: string[],
  groups = 8,
): BoxStats[] {
  const grouped = [...groupRows(rows, by, weekdayNames).entries()].filter(([key]) => key !== UNTAGGED);
  if (by === "weekday") {
    const daysPerWeekday = Array(7).fill(0);
    for (let day = span.start; day < span.end; day = addDays(day, 1)) daysPerWeekday[(day.getUTCDay() + 6) % 7] += 1;
    return grouped
      .sort((a, b) => weekdayNames.indexOf(a[0]) - weekdayNames.indexOf(b[0]))
      .map(([key, list]) => ({values: groupSamples(list, "day", span), key}))
      .filter(({values}) => values.length)
      .map(({key, values}) => ({...boxFrom(key, values), outOf: daysPerWeekday[weekdayNames.indexOf(key)]}));
  }
  return grouped
    .sort((a, b) => sumOf(b[1]) - sumOf(a[1]))
    .slice(0, groups)
    .map(([key, list]) => ({key, values: groupSamples(list, unit, span)}))
    .filter(({values}) => values.length)
    .map(({key, values}) => boxFrom(key, values));
}
