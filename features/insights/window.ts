import {addDays, utcDate} from "@/features/expense/shared/db/cumulativeChart";
import {monthKey, parseMonthAnchor} from "@/features/budget/period";
import type {InsightsWindow, WindowType} from "@/features/insights/params";

export type ResolvedWindow = {start: Date | null; end: Date | null}; // [start, end), null = unbounded

type CalendarWindow = "month" | "quarter" | "year";

const MONTHS: Record<CalendarWindow, number> = {month: 1, quarter: 3, year: 12};

export const isCalendarWindow = (type: WindowType): type is CalendarWindow => type in MONTHS;

// The calendar month / quarter / year containing `date`.
function calendarPeriod(type: CalendarWindow, date: Date): {start: Date; end: Date} {
  const month = date.getUTCMonth();
  const first = type === "month" ? month : type === "quarter" ? Math.floor(month / 3) * 3 : 0;
  return {start: utcDate(date.getUTCFullYear(), first, 1), end: utcDate(date.getUTCFullYear(), first + MONTHS[type], 1)};
}

export function resolveWindow(window: InsightsWindow): ResolvedWindow {
  if (window.type === "all") return {start: null, end: null};
  if (window.type === "range") {
    // ?to is an inclusive day, so the window ends the following midnight.
    return {
      start: window.from ? new Date(`${window.from}T00:00:00Z`) : null,
      end: window.to ? addDays(new Date(`${window.to}T00:00:00Z`), 1) : null,
    };
  }
  return calendarPeriod(window.type, parseMonthAnchor(window.anchor));
}

// The ?at value for the `type` period around `date`: omitted when that period is the current one,
// so the URL stays clean and the navigator knows it is on "now".
export function anchorParam(type: WindowType, date: Date, now: Date = new Date()): string | null {
  if (!isCalendarWindow(type)) return monthKey(date);
  const {start, end} = calendarPeriod(type, date);
  return start <= now && now < end ? null : monthKey(date);
}

// Contracts and income only count payments that already happened: the window is capped at today.
export function realizedBounds(window: ResolvedWindow, now: Date = new Date()): {start: Date; end: Date} {
  const tomorrow = addDays(utcDate(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()), 1);
  return {
    start: window.start ?? new Date(0),
    end: window.end && window.end < tomorrow ? window.end : tomorrow,
  };
}

// Step the anchor by one month / quarter / year; all time and ranges don't step.
export function stepAnchor(window: InsightsWindow, delta: -1 | 1): string | null {
  if (!isCalendarWindow(window.type)) return null;
  const anchor = parseMonthAnchor(window.anchor);
  return monthKey(utcDate(anchor.getUTCFullYear(), anchor.getUTCMonth() + delta * MONTHS[window.type], 1));
}

export type Span = {start: Date; end: Date};

// Quarters have no lookback setting of their own: they compare with the year before.
const QUARTER_LOOKBACK = 4;

// The periods the baseline compares with, newest first, each with the same stretch of it as has
// elapsed of the window (Oct 1–11 compares with Sep 1–11, Aug 1–11, …). Months and years look back as
// far as the lookback settings say, quarters a year; a range compares with the equally long range
// right before it; all time has nothing to compare with.
export function referenceSpans(
  window: InsightsWindow,
  span: Span,
  lookback: {months: number; years: number},
): {period: Span; stretch: Span}[] {
  const current = resolveWindow(window);
  if (current.start == null) return [];
  const windowStart = current.start;
  const elapsed = span.end.getTime() - windowStart.getTime();
  if (elapsed <= 0) return [];
  const sameStretch = (period: Span) => ({
    period,
    stretch: {start: period.start, end: new Date(Math.min(period.start.getTime() + elapsed, period.end.getTime()))},
  });
  if (window.type === "range") {
    const length = (current.end?.getTime() ?? span.end.getTime()) - windowStart.getTime();
    return [sameStretch({start: new Date(windowStart.getTime() - length), end: windowStart})];
  }
  if (!isCalendarWindow(window.type)) return [];
  const type = window.type;
  const count = {month: lookback.months, quarter: QUARTER_LOOKBACK, year: lookback.years}[type];
  return Array.from({length: count}, (_, i) =>
    sameStretch(calendarPeriod(type, utcDate(windowStart.getUTCFullYear(), windowStart.getUTCMonth() - (i + 1) * MONTHS[type], 1))));
}

// The span the per-period views run over: the period, capped at today; all time starts at the oldest
// row (rows arrive newest first).
// `notBefore` is the app-wide calculation start: empty periods before it don't count as zeros.
export function spanFor(window: ResolvedWindow, rows: {date: string}[], notBefore: Date | null = null): {start: Date; end: Date} {
  const paid = realizedBounds(window);
  const oldest = rows.at(-1);
  const start = window.start ?? (oldest ? new Date(`${oldest.date}T00:00:00Z`) : paid.end);
  return {start: notBefore && notBefore > start ? notBefore : start, end: paid.end};
}
