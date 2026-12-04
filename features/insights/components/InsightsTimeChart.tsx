"use client";

import {useFormatter, useTranslations} from "next-intl";
import {Card} from "@heroui/react";
import {Bar, BarChart, CartesianGrid, Tooltip, XAxis, YAxis} from "recharts";
import {isoWeek} from "@/features/expense/shared/db/cumulativeChart";
import {SERIES_LABEL_KEYS, seriesColor} from "@/features/insights/colors";
import type {InsightsSeries, StatUnit} from "@/features/insights/params";

export type TimePoint = {key: string} & Partial<Record<InsightsSeries, number>>;

// Totals per day / week / month / quarter / year (the page-wide ?u) across the period. Keys are each
// bucket's first day.
export default function InsightsTimeChart({points, unit, series}: {
  points: TimePoint[];
  unit: StatUnit;
  series: InsightsSeries[];
}) {
  const format = useFormatter();
  const t = useTranslations("insights");

  function label(key: string): string {
    const date = new Date(`${key}T00:00:00Z`);
    if (unit === "year") return key.slice(0, 4);
    if (unit === "quarter") return t("quarterLabel", {quarter: Math.floor(date.getUTCMonth() / 3) + 1, year: key.slice(0, 4)});
    if (unit === "month") return format.dateTime(date, {month: "short", year: "2-digit", timeZone: "UTC"});
    if (unit === "week") return t("weekLabel", {week: isoWeek(date)});
    return format.dateTime(date, {day: "2-digit", month: "2-digit", timeZone: "UTC"});
  }

  const meta = (key: InsightsSeries) => ({name: t(SERIES_LABEL_KEYS[key]), color: seriesColor(key)});

  return (
    <Card className="flex h-full min-h-0 flex-col">
      <Card.Header className="flex flex-row flex-wrap items-center gap-x-4 gap-y-1">
        <p className="text-sm">{t("timeChartTitle", {unit: t(`unit.${unit}`)})}</p>
        {series.length > 1
          ? series.map((key) => (
            <span key={key} className="flex items-center gap-1.5 text-sm text-muted">
              <span className="size-2.5 rounded-full" style={{background: meta(key).color}}/>
              {meta(key).name}
            </span>
          ))
          : null}
      </Card.Header>
      <Card.Content className="flex min-h-0 flex-1 flex-col pt-2">
        <div className="min-h-0 flex-1">
          <BarChart data={points} margin={{top: 8, right: 8, left: 0, bottom: 0}} width="100%" height="100%" barGap={2}>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeOpacity={0.6}/>
            <XAxis
              dataKey="key"
              tickFormatter={label}
              axisLine={false}
              tickLine={false}
              tickMargin={8}
              interval="preserveStartEnd"
              tick={{fontSize: "0.75rem", fill: "var(--muted)"}}
            />
            <YAxis
              axisLine={false}
              tickLine={false}
              tickMargin={8}
              tickFormatter={(value) => format.number(Number(value), "integer")}
              tick={{fontSize: "0.75rem", fill: "var(--muted)"}}
            />
            <Tooltip
              cursor={{fill: "var(--default)", fillOpacity: 0.4}}
              labelFormatter={(key) => label(String(key))}
              contentStyle={{
                borderRadius: "var(--radius)",
                border: "1px solid var(--default)",
                background: "var(--surface)",
                boxShadow: "0 8px 30px rgba(0,0,0,0.08)",
              }}
              formatter={(value) => format.number(Number(value), "currency")}
            />
            {series.map((key) => (
              <Bar key={key} dataKey={key} name={meta(key).name} fill={meta(key).color} radius={[4, 4, 0, 0]} maxBarSize={24}/>
            ))}
          </BarChart>
        </div>
      </Card.Content>
    </Card>
  );
}
