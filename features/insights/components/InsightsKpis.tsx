import {getFormatter, getTranslations} from "next-intl/server";
import {Card, Chip} from "@heroui/react";
import {FiArrowDown, FiArrowUp} from "react-icons/fi";
import type {InsightsRow} from "@/features/insights/db/insightsRows";
import type {InsightsDomain, InsightsSeries, StatUnit} from "@/features/insights/params";
import {computeStats, samplesFor, type Reference} from "@/features/insights/stats";
import {baselineOf} from "@/features/expense/shared/db/cumulativeChart";
import type {BaselineMetric} from "@/features/settings/lookback";

type Tile = {
  key: string;
  label: string;
  value: number | null;
  previous: number | null;
  kind: "currency" | "count" | "percent";
  higherIsBetter: boolean;
  hint?: string;
};

type Span = {start: Date; end: Date};

// The headline strip, each tile with its change against the baseline: the median / mean (settings)
// of the same tile over the reference periods (see referenceSpans). One domain → sum / mean / median /
// count over the stats unit; all → income / expenses / saved (income − expenses) / savings rate
// (saved / income), as on the dashboard.
export default async function InsightsKpis({rows, references, metric, referenceLabel, domain, unit, span}: {
  rows: InsightsRow[];
  references: Reference[];
  metric: BaselineMetric;
  referenceLabel: string | null;
  domain: InsightsDomain;
  unit: StatUnit;
  span: Span;
}) {
  const t = await getTranslations("insights");
  const format = await getFormatter();

  const sumOf = (list: InsightsRow[], d: InsightsSeries) => list.filter((row) => row.domain === d).reduce((sum, row) => sum + row.amount, 0);
  // A tile's baseline: its value in each reference period, reduced by the setting's metric.
  const baseline = (value: (reference: Reference) => number | null) =>
    baselineOf(references.map(value).filter((v): v is number => v != null), metric);

  let tiles: Tile[];
  if (domain === "both") {
    const exp = sumOf(rows, "expense");
    const inc = sumOf(rows, "income");
    const rate = (i: number, e: number) => (i > 0 ? (i - e) / i : null);
    const ref = (list: InsightsRow[]) => ({inc: sumOf(list, "income"), exp: sumOf(list, "expense")});
    // Same four as the dashboard: Gespart is everything not spent (booked savings and Überschuss).
    tiles = [
      {key: "inc", label: t("domainIncome"), value: inc, previous: baseline((r) => ref(r.rows).inc), kind: "currency", higherIsBetter: true},
      {key: "exp", label: t("domainExpense"), value: exp, previous: baseline((r) => ref(r.rows).exp), kind: "currency", higherIsBetter: false},
      {key: "sav", label: t("saved"), value: inc - exp, previous: baseline((r) => ref(r.rows).inc - ref(r.rows).exp), kind: "currency", higherIsBetter: true},
      {key: "rate", label: t("savingsRate"), value: rate(inc, exp), previous: baseline((r) => rate(ref(r.rows).inc, ref(r.rows).exp)), kind: "percent", higherIsBetter: true},
    ];
  } else {
    const d = domain;
    const mine = (list: InsightsRow[]) => list.filter((row) => row.domain === d);
    const now = computeStats(samplesFor(mine(rows), unit, span));
    const before = references.map((r) => computeStats(samplesFor(mine(r.rows), unit, r.span)));
    const better = d !== "expense";
    const per = t(`unit.${unit}`);
    const base = (key: "sum" | "mean" | "median" | "count") =>
      baselineOf(before.map((stats) => stats[key]).filter((v): v is number => v != null), metric);
    tiles = [
      {key: "sum", label: t("stat.sum"), value: now.sum, previous: base("sum"), kind: "currency", higherIsBetter: better},
      {key: "mean", label: t("kpiPer", {stat: t("stat.mean"), unit: per}), value: now.mean, previous: base("mean"), kind: "currency", higherIsBetter: better},
      {key: "median", label: t("kpiPer", {stat: t("stat.median"), unit: per}), value: now.median, previous: base("median"), kind: "currency", higherIsBetter: better},
      {key: "count", label: t("kpiCount", {unit: per}), value: now.count, previous: base("count"), kind: "count", higherIsBetter: better},
    ];
  }

  const show = (tile: Tile, value: number | null) => {
    if (value == null) return "–";
    if (tile.kind === "count") return format.number(value);
    if (tile.kind === "percent") return format.number(value, {style: "percent", maximumFractionDigits: 1});
    return format.number(value, "currency");
  };

  return (
    <div className="grid h-full grid-cols-2 gap-2 sm:gap-4 lg:grid-cols-4">
      {tiles.map((tile) => {
        const hasDelta = tile.value != null && tile.previous != null && tile.previous !== 0;
        // Percent-point change for a rate; relative change for everything else.
        const delta = !hasDelta ? null
          : tile.kind === "percent" ? (tile.value! - tile.previous!) * 100
            : ((tile.value! - tile.previous!) / Math.abs(tile.previous!)) * 100;
        const isUp = (delta ?? 0) >= 0;
        const color = delta == null || Math.abs(delta) < 0.05 ? "default" : isUp === tile.higherIsBetter ? "success" : "danger";
        return (
          <Card key={tile.key} className="flex h-full flex-col justify-between gap-1 p-3 sm:p-4">
            <span className="shrink-0 truncate text-xs text-muted sm:text-sm">{tile.label}</span>
            {/* Wraps the chip under the amount on phones (taller tiles); one line from lg, where the
                6rem tile has no room for a second line, with a smaller amount until 2xl. */}
            <div className="flex flex-wrap items-end justify-between gap-x-2 gap-y-1 lg:flex-nowrap">
              <span className="min-w-0 truncate text-lg font-semibold sm:text-2xl lg:text-xl 2xl:text-2xl">
                {show(tile, tile.value)}
              </span>
              {delta != null ? (
                <Chip
                  variant="soft"
                  color={color}
                  size="sm"
                  className="shrink-0"
                  title={referenceLabel ? t("vsReference", {reference: referenceLabel, value: show(tile, tile.previous)}) : undefined}
                >
                  {isUp ? <FiArrowUp/> : <FiArrowDown/>}
                  <Chip.Label>
                    {format.number(Math.abs(delta), {maximumFractionDigits: 1})}{tile.kind === "percent" ? " pp" : " %"}
                  </Chip.Label>
                </Chip>
              ) : null}
            </div>
          </Card>
        );
      })}
    </div>
  );
}
