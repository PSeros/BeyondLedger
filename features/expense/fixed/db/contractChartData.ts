import {client} from "@/lib/prisma";
import {buildContractWhere, type ContractFilters} from "@/features/expense/fixed/db/contractWhere";
import {
  addMonths,
  buildMonthView,
  buildYearView,
  dateKey,
  earliestDay,
  projectionEnd,
  type ChartMode,
  utcDate,
} from "@/features/expense/shared/db/cumulativeChart";
import {fitsGranularity, forEachOccurrence} from "@/features/expense/shared/db/recurrence";
import {getBaseline} from "@/features/settings/db/appSettings";
import type {ContractChartData} from "@/features/expense/fixed/types";

// The chart projects every contract over its own [startDate, endDate] span, so the status filter is
// not applicable here.
type GetFixedExpenseChartDataInput = Omit<ContractFilters, "status">;

export async function getFixedExpenseChartData(
  filters: GetFixedExpenseChartDataInput = {},
  offset = 0,
  mode: ChartMode = "cumulative",
): Promise<ContractChartData> {
  const [contracts, baseline] = await Promise.all([
    client.contract.findMany({
      where: buildContractWhere(filters),
      include: {frequency: true},
    }),
    getBaseline(),
  ]);

  const now = new Date();
  const today = utcDate(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  // Through this year's Dec 31, or the period the navigator was stepped forward to (#9).
  const projectUntil = projectionEnd(today, offset);

  // Every record, ended and future ones included: forEachOccurrence emits only the dates inside its own
  // [startDate, endDate] span, so an ended one keeps the payments it made (a yearly one ended a week
  // after its start still paid on that start) and a future one only feeds the upcoming line.

  // Contracts have no per-occurrence record (unlike Bill's `date`) — only a recurring amount +
  // frequency. Project the billing dates so they feed the same cumulative-sum machinery as the Bill
  // chart; occurrences past today go into `upcomingTotalsByDay` to drive the "upcoming" line.
  //
  // Built per granularity because fitsGranularity excludes a contract whose interval is longer than
  // the view's period — a quarterly contract hits 1 month in 3, which makes the Ø line describe no
  // real month. Such a contract shows up in 1Y instead.
  const streamFor = (granularity: "1M" | "1Y") => {
    const totalsByDay = new Map<string, number>();
    const upcomingTotalsByDay = new Map<string, number>();
    for (const contract of contracts) {
      if (!fitsGranularity(contract.frequency, granularity)) continue;
      const amount = Number(contract.totalAmount);
      forEachOccurrence(
        {startDate: contract.startDate, endDate: contract.endDate, frequency: contract.frequency},
        contract.startDate,
        projectUntil,
        (occurrence) => {
          const key = dateKey(occurrence);
          const target = occurrence <= today ? totalsByDay : upcomingTotalsByDay;
          target.set(key, (target.get(key) ?? 0) + amount);
        },
      );
    }
    // Horizon = the first projected billing date of the contracts that actually feed this view, so a
    // rent contract running since 2019 legitimately extends the baseline back that far.
    return {totalsByDay, upcomingTotalsByDay, dataStart: earliestDay(totalsByDay)};
  };

  const month = streamFor("1M");
  const year = streamFor("1Y");

  return {
    "1M": buildMonthView(month.totalsByDay, addMonths(today, offset), {
      lookback: baseline.lookback.months,
      metric: baseline.metric,
      start: baseline.start,
      mode,
      dataStart: month.dataStart,
      futureTotalsByDay: month.upcomingTotalsByDay,
      today,
    }),
    "1Y": buildYearView(year.totalsByDay, utcDate(today.getUTCFullYear() + offset, 0, 1), {
      lookback: baseline.lookback.years,
      metric: baseline.metric,
      start: baseline.start,
      mode,
      dataStart: year.dataStart,
      futureTotalsByDay: year.upcomingTotalsByDay,
      today,
    }),
  };
}
