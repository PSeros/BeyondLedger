import type {BaselineMetric} from "@/features/settings/lookback";

const MONTH_LABELS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
const WEEKDAY_LABELS = ["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"];

const MS_PER_DAY = 24 * 60 * 60 * 1000;

export type ChartPoint = {
  label: string;
  current: number | null;
  /**
   * The rolling Ø baseline (mean or median, per the user's setting). `null` means "no baseline
   * exists yet" — every candidate period predates the user's first record — and is deliberately
   * distinct from 0 ("periods existed, they were empty"). Recharts leaves a gap for null
   * (connectNulls defaults to false), so the Ø line simply isn't drawn rather than flat-lining.
   */
  previous: number | null;
  upcoming?: number | null;
};

export type Granularity = "1W" | "1M" | "1Y";

export type DateWindow = {start: Date; end: Date};

/** How many preceding periods each granularity's Ø baseline is built from (an AppSettings preference). */
export type Lookback = {weeks: number; months: number; years: number};

/** The full Ø-baseline preference: how far back to sample, and how to reduce those samples. */
// `start` is the app-wide calculation start (AppSettings.startDate); null = from the first record.
export type Baseline = {lookback: Lookback; metric: BaselineMetric; start: Date | null};

/**
 * Which shape the series takes. "cumulative" is a running total across the period (how much has
 * left the account so far); "discrete" gives each bucket its own sum — a day for 1W/1M, a month for
 * 1Y. Discrete has to be built here rather than differenced on the client: that works for `current`
 * but not for the Ø line, since the median of differences is not the difference of medians.
 */
export type ChartMode = "cumulative" | "discrete";

/** Shared tail options for the three view builders. */
type ViewOptions = {
  /** Ceiling on how many preceding periods to sample; the data horizon may cut it shorter. */
  lookback: number;
  /** How those samples are reduced to the single Ø value. */
  metric: BaselineMetric;
  /**
   * The earliest date at which this view's streams hold any record (null = no data at all). A prior
   * period only counts toward the Ø if it overlaps this horizon, so a fresh install isn't averaged
   * against periods that never had a chance to contain anything. See db/dataHorizon.ts.
   */
  dataStart: Date | null;
  /** The realized/forecast boundary. Defaults to the view's own anchor. */
  today?: Date;
  /** Running total (default) or each bucket on its own. */
  mode?: ChartMode;
  /** App-wide calculation start: days before it are dropped and the horizon never precedes it. */
  start?: Date | null;
};

// Applies the app-wide start to a view's inputs.
function fromStart<T extends {dataStart: Date | null; start?: Date | null}>(
  totalsByDay: Map<string, number>,
  options: T,
): [Map<string, number>, T] {
  const {start} = options;
  if (!start) return [totalsByDay, options];
  const startKey = dateKey(start);
  const kept = new Map([...totalsByDay].filter(([key]) => key >= startKey));
  const dataStart = options.dataStart && options.dataStart > start ? options.dataStart : kept.size ? start : null;
  return [kept, {...options, dataStart}];
}

// Parse the ?cg param into a chart granularity. Anything unrecognized falls back to the monthly view.
export function parseGranularity(value: string | null | undefined): Granularity {
  return value === "1W" || value === "1Y" ? value : "1M";
}

// The later of a window start and the app-wide calculation start (null start = unbounded).
export function notBefore<T extends Date | null>(date: T, start: Date | null): T {
  if (!start) return date;
  return (date && date > start ? date : start) as T;
}

export function dateKey(date: Date): string {
  return date.toISOString().slice(0, 10);
}

// Parse the chart period-navigator's ?co param into a signed period offset (negative = past). Absent
// or non-integer → 0 (current period).
export function parseChartOffset(value: string | null | undefined): number {
  const parsed = Number(value);
  return Number.isInteger(parsed) ? parsed : 0;
}

// Parse the ?cm param into a chart mode. Anything unrecognized falls back to the cumulative view.
export function parseChartMode(value: string | null | undefined): ChartMode {
  return value === "sum" ? "discrete" : "cumulative";
}

export function utcDate(year: number, month: number, day: number): Date {
  return new Date(Date.UTC(year, month, day));
}

// ISO-8601 calendar week number (weeks start Monday; week 1 is the one containing the year's first
// Thursday). Used for the "KW 33" period-navigator label.
export function isoWeek(date: Date): number {
  const d = utcDate(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
  const dayNum = d.getUTCDay() || 7; // Mon=1 .. Sun=7
  d.setUTCDate(d.getUTCDate() + 4 - dayNum); // shift onto this week's Thursday
  const yearStart = utcDate(d.getUTCFullYear(), 0, 1);
  return Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
}

export function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * MS_PER_DAY);
}

/**
 * Add `months` calendar months to `date` in UTC, normalized to midnight. Month overflow rolls the
 * year (Nov + 3 → Feb next year); a day past the target month's length clamps to its last day
 * (Jan 31 + 1 → Feb 28/29) via JS Date's own month-overflow, guarded here.
 */
export function addMonths(date: Date, months: number): Date {
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const day = date.getUTCDate();
  const lastDayOfTarget = daysInMonth(year, month + months);
  return utcDate(year, month + months, Math.min(day, lastDayOfTarget));
}

export function daysBetween(start: Date, endExclusive: Date): number {
  return Math.round((endExclusive.getTime() - start.getTime()) / MS_PER_DAY);
}

export function daysInMonth(year: number, month: number): number {
  return utcDate(year, month + 1, 0).getUTCDate();
}

export function average(values: number[]): number {
  return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0;
}

/**
 * Reduces the qualifying baseline samples to one Ø value, or `null` when there were none — never a
 * 0, which would be the dilution the data horizon exists to avoid.
 *
 * MEDIAN is the default because these views are cumulative: with a mean, one 2.500 € repair lifts
 * its day AND every later point of the period by amount/sampleCount, a step the line never comes
 * back down from. Applying it pointwise is safe — the median is order-preserving, so a pointwise
 * median of non-decreasing samples is itself non-decreasing.
 */
export function baselineOf(values: number[], metric: BaselineMetric): number | null {
  if (!values.length) return null;
  if (metric === "MEAN") return values.reduce((sum, value) => sum + value, 0) / values.length;

  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * Whether a prior period [start, end) is a usable baseline sample: it must overlap the span in which
 * the user actually has data. Overlap (not full coverage) is the chosen rule, so a period the user
 * only tracked part of still counts — and it is decided per period rather than per data point, which
 * keeps the divisor constant across the x-axis so the Ø line has no kink where a sample drops in.
 */
function hasData(periodEnd: Date, dataStart: Date | null): boolean {
  return dataStart !== null && periodEnd > dataStart;
}

// The half-open [start, end) calendar window for `granularity` at `offset` periods from `today`
// (negative = past). Anchored exactly like the chart views (buildWeek/Month/YearView) so the toolbar
// label, chart, KPIs and donuts all describe the same span.
export function chartWindow(granularity: Granularity, offset: number, today: Date): DateWindow {
  if (granularity === "1W") {
    const anchor = addDays(today, offset * 7);
    const anchorIndex = (anchor.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
    const start = addDays(anchor, -anchorIndex);
    return {start, end: addDays(start, 7)};
  }
  if (granularity === "1Y") {
    const year = today.getUTCFullYear() + offset;
    return {start: utcDate(year, 0, 1), end: utcDate(year + 1, 0, 1)};
  }
  const anchor = addMonths(today, offset);
  const start = utcDate(anchor.getUTCFullYear(), anchor.getUTCMonth(), 1);
  return {start, end: utcDate(anchor.getUTCFullYear(), anchor.getUTCMonth() + 1, 1)};
}

/**
 * Exclusive end up to which the chart builders project recurring records (contracts, fixed income,
 * savings plans) into upcoming occurrences: the end of the current calendar year, or of the period
 * the navigator has been stepped forward to. Every granularity shifts by the same `offset`, and for
 * offset > 0 the 1Y window always reaches furthest, so its end covers the 1W and 1M windows too.
 * Without this, stepping into next year showed no forecast at all (issue #9).
 */
export function projectionEnd(today: Date, offset: number): Date {
  return chartWindow("1Y", Math.max(0, offset), today).end;
}

/**
 * The earliest day present across one or more day-total maps — i.e. the realized data horizon of the
 * streams those maps were built from, used to stop a Ø baseline reaching back before any data
 * existed. Returns null for empty maps ("no baseline is possible yet").
 *
 * Preferred over querying the horizon separately wherever the caller already holds the full-history
 * maps: it costs nothing, and it inherits every filter that shaped them (account, supplier,
 * category, and the Active-only rule the chart builders apply to contracts).
 */
export function earliestDay(...totalsByDay: Map<string, number>[]): Date | null {
  let earliest: string | null = null;
  for (const map of totalsByDay) {
    for (const key of map.keys()) {
      // dateKey() is a zero-padded ISO yyyy-mm-dd, so lexical order is chronological order.
      if (earliest === null || key < earliest) earliest = key;
    }
  }
  return earliest === null ? null : new Date(`${earliest}T00:00:00.000Z`);
}

/** Sum of `totalsByDay` over `days` consecutive days starting at `start`. */
export function sumRange(totalsByDay: Map<string, number>, start: Date, days: number): number {
  let sum = 0;
  for (let i = 0; i < days; i++) {
    sum += totalsByDay.get(dateKey(addDays(start, i))) ?? 0;
  }
  return sum;
}

/**
 * Cumulative spend across the Mon–Sun week containing `anchor`, vs. the average cumulative pace of
 * the prior `lookback` weeks — counting only those weeks that overlap `dataStart`. `today` is the
 * realized/forecast boundary: a day is "current" (has a value) only up to and including `today`, so
 * the current week cuts off at today while a past week (anchor before today) fills entirely and a
 * future week shows nothing. Defaults `today` to `anchor` for the no-navigation case.
 */
export function buildWeekView(
  rawTotalsByDay: Map<string, number>,
  anchor: Date,
  rawOptions: ViewOptions,
): ChartPoint[] {
  const [totalsByDay, {lookback, metric, dataStart, today = anchor, mode = "cumulative"}] = fromStart(rawTotalsByDay, rawOptions);
  const anchorIndex = (anchor.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
  const weekStart = addDays(anchor, -anchorIndex);

  // Cumulative reads days 1..index; discrete reads only the one day at `index`.
  const bucket = (start: Date, index: number) =>
    mode === "discrete"
      ? totalsByDay.get(dateKey(addDays(start, index))) ?? 0
      : sumRange(totalsByDay, start, index + 1);

  return WEEKDAY_LABELS.map((label, index) => {
    const dayDate = addDays(weekStart, index);
    const current = dayDate <= today ? bucket(weekStart, index) : null;

    const historical: number[] = [];
    for (let w = 1; w <= lookback; w++) {
      const pastWeekStart = addDays(weekStart, -7 * w);
      if (!hasData(addDays(pastWeekStart, 7), dataStart)) continue;
      historical.push(bucket(pastWeekStart, index));
    }

    return {label, current, previous: baselineOf(historical, metric)};
  });
}

/**
 * Cumulative spend by day-of-month (1-31) for the month containing `anchor` vs. the average
 * cumulative pace of the last `lookback` months, counting only those overlapping `dataStart`.
 * Shorter historical months hold their final total for day positions past their actual length
 * (e.g. day 31 against a 30-day month), so the average line never has gaps.
 *
 * `today` is the realized/forecast boundary (defaults to `anchor`): within the anchor's month, days
 * are "current" only up to `today`. A month entirely before `today` fills completely; a month
 * entirely after shows no `current` (all forecast). When `futureTotalsByDay` is given (known future
 * occurrences, e.g. projected contract billing dates), an `upcoming` series is added: null before
 * the boundary, anchored to `current`'s value exactly at the boundary (so the two segments connect),
 * then continuing the cumulative sum through the rest of the month using the future data.
 */
export function buildMonthView(
  rawTotalsByDay: Map<string, number>,
  anchor: Date,
  rawOptions: ViewOptions & {futureTotalsByDay?: Map<string, number>},
): ChartPoint[] {
  const [totalsByDay, {lookback, metric, dataStart, futureTotalsByDay, today = anchor, mode = "cumulative"}] = fromStart(rawTotalsByDay, rawOptions);
  const year = anchor.getUTCFullYear();
  const month = anchor.getUTCMonth();
  const monthStart = utcDate(year, month, 1);
  const nextMonthStart = utcDate(year, month + 1, 1);
  const monthLength = daysInMonth(year, month);
  const discrete = mode === "discrete";

  // How many days of the anchor's month are realized as of `today`: the whole month once today is
  // past it, none while today is before it, else today's day-of-month.
  const realizedDay = today >= nextMonthStart ? monthLength : today < monthStart ? 0 : today.getUTCDate();
  const cumulativeAtBoundary = sumRange(totalsByDay, monthStart, realizedDay);

  // Cumulative reads days 1..day; discrete reads only day `day` itself.
  const bucket = (map: Map<string, number>, start: Date, day: number) =>
    discrete ? map.get(dateKey(addDays(start, day - 1))) ?? 0 : sumRange(map, start, day);

  return Array.from({length: 31}, (_, i) => {
    const day = i + 1;
    const current = day <= realizedDay ? bucket(totalsByDay, monthStart, day) : null;

    const historical: number[] = [];
    for (let m = 1; m <= lookback; m++) {
      const pastMonthStart = utcDate(year, month - m, 1);
      if (!hasData(utcDate(year, month - m + 1, 1), dataStart)) continue;
      const pastMonthLength = daysInMonth(pastMonthStart.getUTCFullYear(), pastMonthStart.getUTCMonth());
      // Cumulatively, a shorter month holds its final total past its own length so the Ø line has no
      // gap. Discretely there is no such day to report, so that month simply doesn't vote on it.
      if (discrete && day > pastMonthLength) continue;
      historical.push(bucket(totalsByDay, pastMonthStart, Math.min(day, pastMonthLength)));
    }

    let upcoming: number | null | undefined;
    if (futureTotalsByDay) {
      if (day > monthLength || day < realizedDay) {
        upcoming = null;
      } else if (discrete) {
        // Anchor on the boundary day with `current`'s own value, so the dashed segment starts exactly
        // where the realized line ends instead of jumping to that day's projected total.
        upcoming =
          day === realizedDay
            ? bucket(totalsByDay, monthStart, day)
            : bucket(futureTotalsByDay, monthStart, day);
      } else if (day === realizedDay) {
        upcoming = cumulativeAtBoundary;
      } else {
        upcoming = cumulativeAtBoundary + sumRange(futureTotalsByDay, addDays(monthStart, realizedDay), day - realizedDay);
      }
    }

    return {label: String(day), current, previous: baselineOf(historical, metric), upcoming};
  });
}

/**
 * Cumulative spend by month-of-year (Jan-Dec) for the year containing `anchor` vs. the average
 * cumulative pace of the last `lookback` years, counting only those overlapping `dataStart`.
 * `today` is the realized/forecast boundary (defaults to `anchor`). See {@link buildMonthView} for
 * the `futureTotalsByDay` / `upcoming` behavior.
 */
export function buildYearView(
  rawTotalsByDay: Map<string, number>,
  anchor: Date,
  rawOptions: ViewOptions & {futureTotalsByDay?: Map<string, number>},
): ChartPoint[] {
  const [totalsByDay, {lookback, metric, dataStart, futureTotalsByDay, today = anchor, mode = "cumulative"}] = fromStart(rawTotalsByDay, rawOptions);
  const year = anchor.getUTCFullYear();
  const yearStart = utcDate(year, 0, 1);
  const nextYearStart = utcDate(year + 1, 0, 1);
  const discrete = mode === "discrete";

  // The realized region within the anchor's year: whole year once today is past it (boundary = next
  // year's start), nothing while today is before it, else through the end of today.
  const realizedMonth = today >= nextYearStart ? 11 : today < yearStart ? -1 : today.getUTCMonth();
  const boundary = today >= nextYearStart ? nextYearStart : today < yearStart ? yearStart : addDays(today, 1);
  const cumulativeAtBoundary = sumRange(totalsByDay, yearStart, daysBetween(yearStart, boundary));

  // The 1Y bucket is a whole month. `endExclusive` lets the in-progress month stop at today.
  const bucket = (map: Map<string, number>, bucketYear: number, month: number, endExclusive: Date) => {
    const start = utcDate(bucketYear, month, 1);
    return discrete
      ? sumRange(map, start, daysBetween(start, endExclusive))
      : sumRange(map, utcDate(bucketYear, 0, 1), daysBetween(utcDate(bucketYear, 0, 1), endExclusive));
  };

  return MONTH_LABELS.map((label, month) => {
    const monthEnd = utcDate(year, month + 1, 1);
    const current =
      month <= realizedMonth
        ? bucket(totalsByDay, year, month, month === realizedMonth ? boundary : monthEnd)
        : null;

    const historical: number[] = [];
    for (let y = 1; y <= lookback; y++) {
      if (!hasData(utcDate(year - y + 1, 0, 1), dataStart)) continue;
      historical.push(bucket(totalsByDay, year - y, month, utcDate(year - y, month + 1, 1)));
    }

    let upcoming: number | null | undefined;
    if (futureTotalsByDay) {
      if (month < realizedMonth) {
        upcoming = null;
      } else if (discrete) {
        // Anchor on the boundary month with `current`'s own value (the part of it already realized),
        // so the dashed segment picks up exactly where the realized line stops.
        upcoming =
          month === realizedMonth
            ? bucket(totalsByDay, year, month, boundary)
            : bucket(futureTotalsByDay, year, month, monthEnd);
      } else if (month === realizedMonth) {
        upcoming = cumulativeAtBoundary;
      } else {
        upcoming = cumulativeAtBoundary + sumRange(futureTotalsByDay, boundary, daysBetween(boundary, monthEnd));
      }
    }

    return {label, current, previous: baselineOf(historical, metric), upcoming};
  });
}
