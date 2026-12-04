import {Suspense} from "react";
import {getTranslations} from "next-intl/server";
import {client} from "@/lib/prisma";
import InsightsControls, {type InsightsFilterOptions} from "@/features/insights/components/InsightsControls";
import InsightsKpis from "@/features/insights/components/InsightsKpis";
import InsightsTimeChart, {type TimePoint} from "@/features/insights/components/InsightsTimeChart";
import InsightsDonut, {type DonutPanel} from "@/features/insights/components/InsightsDonut";
import InsightsBoxPlot, {type BoxPanel} from "@/features/insights/components/InsightsBoxPlot";
import InsightsChange, {type ChangePanel} from "@/features/insights/components/InsightsChange";
import InsightsTable from "@/features/insights/components/InsightsTable";
import {boxesFor, breakdown, bucketTotals, changeByGroup, referencesFrom} from "@/features/insights/stats";
import {getInsightsRows} from "@/features/insights/db/insightsRows";
import {getSavedViews} from "@/features/insights/db/views";
import {parseInsightsQuery, seriesOf, type InsightsSeries} from "@/features/insights/params";
import {groupKey} from "@/features/insights/labels";
import {referenceSpans, resolveWindow, spanFor} from "@/features/insights/window";
import {getActiveWorkspaceId, getAnalysisStart, getBaseline, getLocale} from "@/features/settings/db/appSettings";

async function getFilterOptions(): Promise<InsightsFilterOptions> {
  const byName = {select: {id: true, name: true}, orderBy: {name: "asc"}} as const;
  const [itemCategories, contractCategories, supplierCategories, suppliers, tags, incomeCategories, incomeSources, savingTargets] = await Promise.all([
    client.itemCategory.findMany(byName),
    client.contractCategory.findMany(byName),
    client.supplierCategory.findMany(byName),
    client.supplier.findMany(byName),
    client.tag.findMany(byName),
    client.incomeCategory.findMany(byName),
    client.incomeSource.findMany(byName),
    client.savingTarget.findMany(byName),
  ]);
  return {itemCategories, contractCategories, supplierCategories, suppliers, tags, incomeCategories, incomeSources, savingTargets};
}

// Insights: free-form analysis of expenses, income and savings over a budget-style period. All state is in the URL
// (see features/insights/params.ts); the rows come from the budget matcher plus payment expansion.
export default async function InsightsPage({searchParams}: {searchParams: Promise<Record<string, string | string[] | undefined>>}) {
  const query = parseInsightsQuery(await searchParams);
  const window = resolveWindow(query.window);
  const [workspaceId, options, t, locale, analysisStart, baseline] = await Promise.all([
    getActiveWorkspaceId(),
    getFilterOptions(),
    getTranslations("insights"),
    getLocale(),
    getAnalysisStart(),
    getBaseline(),
  ]);
  const [rows, views] = await Promise.all([getInsightsRows(query, window, workspaceId), getSavedViews(options)]);
  const span = spanFor(window, rows, analysisStart);

  const series = seriesOf(query.domain);
  const of = (domain: InsightsSeries) => rows.filter((row) => row.domain === domain);

  // The baseline (settings: metric and lookback) that KPIs and the change card compare with: the same
  // stretch of each earlier period, fetched in one go and split up; periods before the data don't count.
  const spans = referenceSpans(query.window, span, baseline.lookback);
  const referenceRows = spans.length
    ? await getInsightsRows(query, {start: spans[spans.length - 1].period.start, end: spans[0].period.end}, workspaceId)
    : [];
  const references = referencesFrom(spans, referenceRows, referenceRows.at(-1)?.date ?? rows.at(-1)?.date ?? null);
  const referenceLabel = !references.length ? null
    : query.window.type === "range" ? t("reference.range")
      : t(`reference.${query.window.type}`, {metric: t(`referenceMetric.${baseline.metric}`), count: references.length});

  const totals = series.map((domain) => bucketTotals(of(domain), query.unit, span));
  const points: TimePoint[] = [...(totals[0]?.keys() ?? [])].map((key) => ({
    key,
    ...Object.fromEntries(series.map((domain, i) => [domain, totals[i].get(key) ?? 0])),
  }));
  const weekdayNames = Array.from({length: 7}, (_, i) =>
    new Intl.DateTimeFormat(locale, {weekday: "short", timeZone: "UTC"}).format(new Date(Date.UTC(2024, 0, 1 + i))));
  const unitLabel = t(`unit.${query.unit}`);
  // The share card shows the average per unit: each group's total over the span's buckets (empty
  // ones included, as in the KPIs). With one bucket (unit = window) that is simply the total.
  const buckets = Math.max(points.length, 1);
  const donutPanels: DonutPanel[] = series.map((domain) => ({
    key: domain,
    rows: breakdown(of(domain), query.by, weekdayNames, 6).map((row) => ({...row, amount: row.amount / buckets})),
  }));
  const boxPanels: BoxPanel[] = series.map((domain) => ({
    key: domain,
    boxes: boxesFor(of(domain), query.by, query.unit, span, weekdayNames),
  }));
  const groupLabel = t(groupKey(query.by, query.domain));

  const changePanels: ChangePanel[] = series.map((domain) => ({
    key: domain,
    changes: references.length
      ? changeByGroup(of(domain), references.map((reference) => reference.rows.filter((row) => row.domain === domain)), query.by, weekdayNames, baseline.metric)
      : null,
  }));

  return (
    // Below lg the toolbar wraps to several rows, so the whole page scrolls instead of pinning it.
    <div className="flex h-full min-h-0 flex-col overflow-y-auto lg:overflow-hidden">
      <Suspense>
        <InsightsControls options={options} views={views}/>
      </Suspense>

      <div className="mt-4 lg:min-h-0 lg:flex-1 lg:overflow-y-auto lg:[scrollbar-gutter:stable]">
        {rows.length === 0 ? (
          <p className="text-muted py-16 text-center text-sm">{t("noResults")}</p>
        ) : (
          <div className="flex flex-col gap-4 pb-8">
            {/* Bento like the dashboard: a fixed row grid, tiles fill their cells (h-full). */}
            <div className="grid grid-flow-row-dense auto-rows-[6rem] grid-cols-2 gap-4 lg:grid-cols-6">
              <div className="col-span-2 row-span-2 lg:col-span-6 lg:row-span-1">
                <InsightsKpis
                  rows={rows}
                  references={references}
                  metric={baseline.metric}
                  referenceLabel={referenceLabel}
                  domain={query.domain}
                  unit={query.unit}
                  span={span}
                />
              </div>
              <div className="col-span-2 row-span-4 lg:col-span-4">
                <InsightsTimeChart points={points} unit={query.unit} series={[...series]}/>
              </div>
              <div className="col-span-2 row-span-4 lg:col-span-2">
                <InsightsDonut panels={donutPanels} groupLabel={groupLabel} perUnit={buckets > 1 ? unitLabel : null}/>
              </div>
              <div className="col-span-2 row-span-4 lg:col-span-3">
                <InsightsChange panels={changePanels} title={t("changeTitle", {group: groupLabel})} referenceLabel={referenceLabel}/>
              </div>
              <div className="col-span-2 row-span-4 lg:col-span-3">
                <InsightsBoxPlot panels={boxPanels} title={t("boxTitle", {group: groupLabel})}/>
              </div>
            </div>
            <Suspense>
              <InsightsTable activeWorkspaceId={workspaceId}/>
            </Suspense>
          </div>
        )}
      </div>
    </div>
  );
}
