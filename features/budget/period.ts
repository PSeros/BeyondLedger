// Pure, client-safe period math for budgets. Given a budget's period configuration and "now",
// resolves the active time window ([start, end), UTC; nulls = unbounded for OPEN) plus a stable
// periodKey used to look up per-instance overrides. Kept free of the Prisma client so both the
// server (actuals) and the client (period label) can use it.

import {countOccurrences, forEachPaidSpan} from "@/features/expense/shared/db/recurrence";

export type BudgetPeriodType = "MONTHLY" | "QUARTERLY" | "YEARLY" | "MONTH_OF_YEAR" | "RANGE" | "OPEN";

export const BUDGET_PERIOD_TYPES: BudgetPeriodType[] = [
  "MONTHLY",
  "QUARTERLY",
  "YEARLY",
  "MONTH_OF_YEAR",
  "RANGE",
  "OPEN",
];

export type PeriodInput = {
  periodType: BudgetPeriodType;
  anchorMonth: number | null;
  startDate: string | Date | null;
  endDate: string | Date | null;
};

export type ActivePeriod = {
  start: Date | null; // inclusive; null = unbounded (OPEN)
  end: Date | null; // exclusive; null = unbounded (OPEN)
  key: string;
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function toDate(value: string | Date | null): Date | null {
  if (value == null) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

// A month anchor key `YYYY-MM` (UTC). The budget period navigator carries it in the URL (?at=) and
// each card resolves the period *containing* this month against its own periodType.
export function monthKey(date: Date): string {
  return `${date.getUTCFullYear()}-${pad2(date.getUTCMonth() + 1)}`;
}

// Parse a `YYYY-MM` anchor into the UTC first-of-month it names; fall back to `fallback`'s month when
// the value is absent or malformed. Kept pure/client-safe so the server page and the client navigator
// derive the same anchor.
export function parseMonthAnchor(value: string | null | undefined, fallback: Date = new Date()): Date {
  if (value && /^\d{4}-\d{2}$/.test(value)) {
    const [year, month] = value.split("-").map(Number);
    if (month >= 1 && month <= 12) {
      return new Date(Date.UTC(year, month - 1, 1));
    }
  }
  return new Date(Date.UTC(fallback.getUTCFullYear(), fallback.getUTCMonth(), 1));
}

export function resolveActivePeriod(input: PeriodInput, now: Date = new Date()): ActivePeriod {
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth(); // 0–11

  switch (input.periodType) {
    case "MONTHLY":
      return {
        start: new Date(Date.UTC(year, month, 1)),
        end: new Date(Date.UTC(year, month + 1, 1)),
        key: `${year}-${pad2(month + 1)}`,
      };
    case "QUARTERLY": {
      const q = Math.floor(month / 3);
      return {
        start: new Date(Date.UTC(year, q * 3, 1)),
        end: new Date(Date.UTC(year, q * 3 + 3, 1)),
        key: `${year}-Q${q + 1}`,
      };
    }
    case "YEARLY":
      return {
        start: new Date(Date.UTC(year, 0, 1)),
        end: new Date(Date.UTC(year + 1, 0, 1)),
        key: `${year}`,
      };
    case "MONTH_OF_YEAR": {
      const m = input.anchorMonth && input.anchorMonth >= 1 && input.anchorMonth <= 12 ? input.anchorMonth : 1;
      return {
        start: new Date(Date.UTC(year, m - 1, 1)),
        end: new Date(Date.UTC(year, m, 1)),
        key: `${year}-${pad2(m)}`,
      };
    }
    case "RANGE": {
      const start = toDate(input.startDate);
      const endInclusive = toDate(input.endDate);
      // endDate is an inclusive day → the exclusive window end is the following midnight.
      const end = endInclusive ? new Date(endInclusive.getTime() + MS_PER_DAY) : null;
      return {start, end, key: "range"};
    }
    case "OPEN":
    default:
      return {start: null, end: null, key: "open"};
  }
}

// Whether a budget should surface for the month the navigator is pointing at (`anchorMonthStart` =
// the UTC first-of-month from parseMonthAnchor). Periodic types resolve a window for the anchor month
// and OPEN never ends, so they always show; only RANGE is a fixed window that can sit wholly outside
// the viewed month — it surfaces solely in the months its span actually overlaps. An incomplete range
// (missing start or end) is never hidden.
// Does a budget surface for the half-open viewing window [windowStart, windowEnd)? Only RANGE (a
// fixed span) can sit wholly outside the window; periodic types resolve a window for the anchor and
// OPEN never ends, so they always show. An incomplete range (missing start or end) is never hidden.
// The dashboard passes its selected period window here so a range that falls anywhere inside, say, the
// viewed year still surfaces — not only in the anchor month.
export function isBudgetActiveInWindow(input: PeriodInput, windowStart: Date, windowEnd: Date): boolean {
  if (input.periodType !== "RANGE") return true;

  const start = toDate(input.startDate);
  const endInclusive = toDate(input.endDate);
  if (!start || !endInclusive) return true;

  // endDate is an inclusive day → the exclusive end is the following midnight (matches resolveActivePeriod).
  const endExclusive = new Date(endInclusive.getTime() + MS_PER_DAY);
  // Half-open interval overlap: [start, endExclusive) intersects [windowStart, windowEnd).
  return start < windowEnd && endExclusive > windowStart;
}

export function isBudgetActiveInMonth(input: PeriodInput, anchorMonthStart: Date): boolean {
  const monthStart = new Date(Date.UTC(anchorMonthStart.getUTCFullYear(), anchorMonthStart.getUTCMonth(), 1));
  const monthEnd = new Date(Date.UTC(anchorMonthStart.getUTCFullYear(), anchorMonthStart.getUTCMonth() + 1, 1));
  return isBudgetActiveInWindow(input, monthStart, monthEnd);
}

const AVG_DAYS_PER_MONTH = 365.25 / 12;

function addUTCMonths(date: Date, months: number): Date {
  return new Date(
    Date.UTC(
      date.getUTCFullYear(),
      date.getUTCMonth() + months,
      date.getUTCDate(),
      date.getUTCHours(),
      date.getUTCMinutes(),
      date.getUTCSeconds(),
      date.getUTCMilliseconds(),
    ),
  );
}

function daysBetween(a: Date, b: Date): number {
  return (b.getTime() - a.getTime()) / MS_PER_DAY;
}

// The length of a budget window in months — used to decide whether a contract's payment cycle fits
// inside the window (count real payments) or is longer than it (amortize a slice). Periodic types
// use their exact month count so the amortized fraction stays clean (e.g. a yearly contract in a
// monthly budget = exactly 1/12); RANGE is measured from its span; OPEN is unbounded (always count).
export function windowMonthsFor(periodType: BudgetPeriodType, start: Date | null, end: Date | null): number {
  switch (periodType) {
    case "MONTHLY":
    case "MONTH_OF_YEAR":
      return 1;
    case "QUARTERLY":
      return 3;
    case "YEARLY":
      return 12;
    case "RANGE":
      return start && end ? daysBetween(start, end) / AVG_DAYS_PER_MONTH : 1;
    case "OPEN":
    default:
      return Number.POSITIVE_INFINITY;
  }
}

export type ContractForContribution = {
  startDate: Date;
  endDate: Date | null;
  totalAmount: number;
  frequencyValue: number; // payments per year: Monthly 12, Quarterly 4, Yearly 1, One-time 1
  isRecurring: boolean;
};

// Calendar months from `a` to `b`, each day counting as 1/(days in its month): a whole calendar month
// is exactly 1 whatever its length, and 15.03. to 15.03. a year later is exactly 12.
function calendarMonths(a: Date, b: Date): number {
  const position = (date: Date) => {
    const year = date.getUTCFullYear();
    const month = date.getUTCMonth();
    const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
    const intoMonth = (date.getTime() - Date.UTC(year, month, 1)) / MS_PER_DAY;
    return year * 12 + month + intoMonth / daysInMonth;
  };
  return position(b) - position(a);
}

// How much a single contract contributes to a budget window. Two regimes, both clamped to the
// contract's active span [startDate, endDate]:
//   • cycle fits inside the window (periodMonths ≤ windowMonths) → COUNT the real payment dates in
//     the window, projected by recurrence.ts like everywhere else (weekly steps in days, a monthly
//     contract started on the 31st pays on Feb 28). Bounded windows forecast the WHOLE window (so a
//     fresh yearly budget already shows its monthly contracts filling up); OPEN has no end, so it
//     counts only up to `now`.
//   • cycle longer than the window → AMORTIZE: each payment is spread evenly over the span it pays
//     for, and the window gets the part of that span inside it. The span runs from the payment to
//     the next due date, cut short by the contract's endDate (see forEachPaidSpan). An ongoing yearly
//     contract thus puts exactly 1/12 into every whole month; one billed on 01.09. for the rest of
//     the year and ended on 31.12. puts 1/4 into each of Sep–Dec; one ended a week after its start
//     puts its whole amount into that week. What is spread always adds up to what was paid.
// Non-recurring (One-time) contracts, and a frequency below once a year, are a single dated charge:
// the amount if their startDate lands in the window, else 0. `windowMonths` comes from
// windowMonthsFor(); pass the budget's own `now`.
export function computeContractContribution(
  contract: ContractForContribution,
  window: {start: Date | null; end: Date | null},
  windowMonths: number,
  now: Date = new Date(),
): number {
  const {startDate, endDate, totalAmount, frequencyValue, isRecurring} = contract;

  // Bounded windows forecast to their end; OPEN (end == null) caps at today.
  const winEnd = window.end ?? now;
  // Lower bound: the later of the window start (unbounded for OPEN) and the contract's start.
  const lower = window.start != null && window.start > startDate ? window.start : startDate;
  // Upper bound: the earlier of the window end and the day after the contract's (inclusive) endDate.
  const endExclusive = endDate != null ? new Date(endDate.getTime() + MS_PER_DAY) : null;
  const upper = endExclusive != null && endExclusive < winEnd ? endExclusive : winEnd;

  if (lower >= upper) return 0;

  // One-time: a single charge on its startDate. A recurring frequency below 1/year is read the same
  // way, as recurrence.ts does.
  if (!isRecurring || !(frequencyValue >= 1)) {
    return startDate >= lower && startDate < upper ? totalAmount : 0;
  }

  const periodMonths = 12 / frequencyValue;
  const record = {startDate, endDate, frequency: {value: frequencyValue, isRecurring}};

  if (periodMonths <= windowMonths) {
    return countOccurrences(record, lower, upper) * totalAmount;
  }

  // Amortize. This branch is only reached when windowMonths is finite (periodMonths is finite and
  // strictly smaller windows land here), so window.start is non-null.
  const windowStart = window.start as Date;
  let total = 0;
  forEachPaidSpan(record, windowStart, winEnd, (spanStart, spanEnd) => {
    const from = spanStart > windowStart ? spanStart : windowStart;
    const to = spanEnd < winEnd ? spanEnd : winEnd;
    if (to > from) total += (totalAmount * calendarMonths(from, to)) / calendarMonths(spanStart, spanEnd);
  });
  return total;
}

export type Window = {start: Date | null; end: Date | null}; // [start, end), null = unbounded

// Intersect two half-open windows; null on either side means unbounded. Returns null when they
// don't overlap.
export function intersectWindows(a: Window, b: Window): Window | null {
  const start = a.start == null ? b.start : b.start == null ? a.start : a.start > b.start ? a.start : b.start;
  const end = a.end == null ? b.end : b.end == null ? a.end : a.end < b.end ? a.end : b.end;
  if (start != null && end != null && start >= end) return null;
  return {start, end};
}

// When does a budget CLAIM its selectors, as seen from another budget's window (`within`)?
//
// A claim is what an inverse/catch-all budget has to subtract (see budgetInverse.ts), and it is
// time-scoped: MONTHLY / QUARTERLY / YEARLY instances tile time completely and OPEN never ends, so
// those claim everywhere — returned as `null`, meaning "unbounded, no date filter needed". The two
// bounded types return concrete windows, already intersected with `within`: RANGE its own span,
// MONTH_OF_YEAR its month in each year `within` covers. An empty array means the budget claims
// nothing inside `within` at all (a vacation range in a different month, December in a June window).
//
// The one deliberate inaccuracy: MONTH_OF_YEAR against an UNBOUNDED `within` (an OPEN inverse
// budget) has no year list to enumerate, so it is treated as claiming always. An all-time budget
// therefore reads an annual claimer as permanent — it under-counts that one combination rather
// than enumerating every year that ever had data.
// The budget's own period instances overlapping `window`, each as the FRACTION of that instance
// that lies inside it. Distributing a budget's target over a foreign window is exactly this sum:
// a monthly 600 € budget seen from a year is twelve full instances (12 × 600), seen from one month
// is one full instance (600) and seen from an 8-day range is 0.26 of one (158). A yearly budget
// seen from a month is the 31/365 slice of a single instance. The bounded types stay honest the
// same way: a December-only budget contributes nothing to a July window, and a one-off range only
// the part of itself that falls inside.
//
// OPEN has no instances to distribute, and neither has an unbounded window to distribute them into,
// so both return nothing.
export function periodInstancesWithin(input: PeriodInput, window: Window): number[] {
  if (window.start == null || window.end == null || input.periodType === "OPEN") return [];

  const fractions: number[] = [];
  const add = (instanceStart: Date, instanceEnd: Date) => {
    const overlap = intersectWindows({start: instanceStart, end: instanceEnd}, window);
    const span = daysBetween(instanceStart, instanceEnd);
    if (!overlap?.start || !overlap.end || span <= 0) return;
    fractions.push(daysBetween(overlap.start, overlap.end) / span);
  };

  if (input.periodType === "RANGE") {
    const {start, end} = resolveActivePeriod(input);
    if (start && end) add(start, end);
    return fractions;
  }

  if (input.periodType === "MONTH_OF_YEAR") {
    const month = input.anchorMonth && input.anchorMonth >= 1 && input.anchorMonth <= 12 ? input.anchorMonth : 1;
    const lastYear = new Date(window.end.getTime() - 1).getUTCFullYear();
    for (let year = window.start.getUTCFullYear(); year <= lastYear; year++) {
      add(new Date(Date.UTC(year, month - 1, 1)), new Date(Date.UTC(year, month, 1)));
    }
    return fractions;
  }

  // MONTHLY / QUARTERLY / YEARLY: walk the calendar instances, starting from the one containing
  // `window.start` (aligned to its own boundary, so a mid-month window still measures whole months).
  const step = input.periodType === "MONTHLY" ? 1 : input.periodType === "QUARTERLY" ? 3 : 12;
  const year = window.start.getUTCFullYear();
  const month = Math.floor(window.start.getUTCMonth() / step) * step;
  for (let cursor = new Date(Date.UTC(year, month, 1)); cursor < window.end; cursor = addUTCMonths(cursor, step)) {
    add(cursor, addUTCMonths(cursor, step));
  }
  return fractions;
}

export function claimWindowsWithin(input: PeriodInput, within: Window): Window[] | null {
  switch (input.periodType) {
    case "RANGE": {
      const {start, end} = resolveActivePeriod(input);
      const overlap = intersectWindows({start, end}, within);
      return overlap ? [overlap] : [];
    }
    case "MONTH_OF_YEAR": {
      if (within.start == null || within.end == null) return null;
      const month = input.anchorMonth && input.anchorMonth >= 1 && input.anchorMonth <= 12 ? input.anchorMonth : 1;
      const firstYear = within.start.getUTCFullYear();
      // `end` is exclusive, so a window ending exactly at Jan 1 doesn't reach into that year.
      const lastYear = new Date(within.end.getTime() - 1).getUTCFullYear();
      const windows: Window[] = [];
      for (let year = firstYear; year <= lastYear; year++) {
        const overlap = intersectWindows(
          {start: new Date(Date.UTC(year, month - 1, 1)), end: new Date(Date.UTC(year, month, 1))},
          within,
        );
        if (overlap) windows.push(overlap);
      }
      return windows;
    }
    default: // MONTHLY, QUARTERLY, YEARLY, OPEN — always claiming
      return null;
  }
}
