"use client";

import {useFormatter, useTranslations} from "next-intl";
import {Button, ListBox, Popover, RangeCalendar} from "@heroui/react";
import {parseDate} from "@internationalized/date";
import {LuChevronDown, LuChevronLeft, LuChevronRight, LuRotateCcw} from "react-icons/lu";
import {parseMonthAnchor} from "@/features/budget/period";
import {addDays, dateKey, utcDate} from "@/features/expense/shared/db/cumulativeChart";
import {WINDOW_TYPES, type InsightsWindow, type WindowType} from "@/features/insights/params";
import {anchorParam, isCalendarWindow, resolveWindow, stepAnchor} from "@/features/insights/window";

// `‹ [ Monat · Oktober 2026 ▾ ] ›` — one control for the time window. The popover lists the window
// types as rows; month / quarter / year add a year switcher below them, with a month or quarter grid
// under it, and a range adds an inline calendar. The arrows step by one month / quarter / year and
// disappear for all time / range.
export default function InsightsPeriodPicker({
  window,
  onChange,
}: {
  window: InsightsWindow;
  onChange: (patch: Record<string, string | null>) => void;
}) {
  const t = useTranslations("insights");
  const tNav = useTranslations("periodNavigator");
  const format = useFormatter();

  const anchor = parseMonthAnchor(window.anchor);
  const year = anchor.getUTCFullYear();
  const month = anchor.getUTCMonth(); // 0–11
  const quarter = Math.floor(month / 3); // 0–3
  const monthName = (m: number, style: "long" | "short") =>
    format.dateTime(new Date(Date.UTC(2000, m, 1)), {month: style, timeZone: "UTC"});

  const now = new Date();
  const resolved = resolveWindow(window);
  const steps = isCalendarWindow(window.type);
  const isCurrent = !steps || (resolved.start != null && resolved.end != null && resolved.start <= now && now < resolved.end);

  const value: Record<WindowType, string> = {
    month: format.dateTime(anchor, {month: "long", year: "numeric", timeZone: "UTC"}),
    quarter: t("quarterLabel", {quarter: quarter + 1, year}),
    year: String(year),
    all: t("allTimeValue"),
    range: window.from && window.to
      ? format.dateTimeRange(new Date(window.from), new Date(window.to), {dateStyle: "medium", timeZone: "UTC"})
      : t("windowPickRange"),
  };

  // Moves the anchor; the current period drops ?at.
  const pick = (date: Date) => onChange({at: anchorParam(window.type, date, now)});

  function step(delta: -1 | 1) {
    const next = stepAnchor(window, delta);
    if (next) pick(parseMonthAnchor(next));
  }

  // The anchor (?at) stays, so the year and month / quarter carry over between month, quarter and
  // year, even via all time. A range starts as the period shown before, so it only needs adjusting.
  function pickType(next: WindowType) {
    const patch: Record<string, string | null> = {p: next === "month" ? null : next, m: null};
    if (next === "range" && !(window.from && window.to) && resolved.start && resolved.end) {
      patch.from = dateKey(resolved.start);
      patch.to = dateKey(addDays(resolved.end, -1));
    }
    onChange(patch);
  }

  const range = window.from && window.to ? {start: parseDate(window.from), end: parseDate(window.to)} : null;

  return (
    <div className="flex items-center gap-1">
      {steps ? (
        <Button variant="tertiary" size="sm" isIconOnly aria-label={tNav("prev")} onPress={() => step(-1)}>
          <LuChevronLeft className="size-4"/>
        </Button>
      ) : null}
      <Popover>
        <Button variant="tertiary" size="sm" className="min-w-44 justify-between gap-2">
          <span className="flex min-w-0 items-baseline gap-1.5">
            {window.type !== "all" ? <span className="hidden text-xs text-muted sm:inline">{t(`window.${window.type}`)}</span> : null}
            <span className="truncate font-medium">{value[window.type]}</span>
          </span>
          <LuChevronDown className="size-4 shrink-0 text-muted"/>
        </Button>
        <Popover.Content placement="bottom">
          <Popover.Dialog className="flex w-72 max-w-[calc(100vw-2rem)] flex-col gap-2 p-2">
            <ListBox
              aria-label={t("windowLabel")}
              selectionMode="single"
              disallowEmptySelection
              selectedKeys={new Set([window.type])}
              onSelectionChange={(keys) => {
                const next = [...(keys as Set<string>)][0] as WindowType | undefined;
                if (next && next !== window.type) pickType(next);
              }}
            >
              {WINDOW_TYPES.map((type) => (
                <ListBox.Item key={type} id={type} textValue={t(`window.${type}`)}>
                  {t(`window.${type}`)}
                  <ListBox.ItemIndicator/>
                </ListBox.Item>
              ))}
            </ListBox>

            {steps ? (
              <div className="flex flex-col gap-2 border-t border-[var(--border)] pt-2">
                <div className="flex items-center justify-between">
                  <Button variant="ghost" size="sm" isIconOnly aria-label={t("prevYear")} onPress={() => pick(utcDate(year - 1, month, 1))}>
                    <LuChevronLeft className="size-4"/>
                  </Button>
                  <span className="text-sm font-medium tabular-nums">{year}</span>
                  <Button variant="ghost" size="sm" isIconOnly aria-label={t("nextYear")} onPress={() => pick(utcDate(year + 1, month, 1))}>
                    <LuChevronRight className="size-4"/>
                  </Button>
                </div>

                {window.type === "month" ? (
                  <div className="grid grid-cols-4 gap-1">
                    {Array.from({length: 12}, (_, m) => (
                      <Button key={m} size="sm" variant={m === month ? "secondary" : "ghost"} aria-label={monthName(m, "long")} onPress={() => pick(utcDate(year, m, 1))}>
                        {monthName(m, "short")}
                      </Button>
                    ))}
                  </div>
                ) : null}

                {window.type === "quarter" ? (
                  <div className="grid grid-cols-4 gap-1">
                    {Array.from({length: 4}, (_, q) => (
                      <Button key={q} size="sm" variant={q === quarter ? "secondary" : "ghost"} onPress={() => pick(utcDate(year, q * 3, 1))}>
                        {`Q${q + 1}`}
                      </Button>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}

            {window.type === "range" ? (
              <div className="border-t border-[var(--border)] pt-2">
                <RangeCalendar
                  aria-label={t("window.range")}
                  value={range}
                  onChange={(next) => next && onChange({from: next.start.toString(), to: next.end.toString()})}
                >
                  <RangeCalendar.Header>
                    <RangeCalendar.NavButton slot="previous"/>
                    <RangeCalendar.Heading/>
                    <RangeCalendar.NavButton slot="next"/>
                  </RangeCalendar.Header>
                  <RangeCalendar.Grid>
                    <RangeCalendar.GridHeader>
                      {(day) => <RangeCalendar.HeaderCell>{day}</RangeCalendar.HeaderCell>}
                    </RangeCalendar.GridHeader>
                    <RangeCalendar.GridBody>
                      {(date) => <RangeCalendar.Cell date={date}/>}
                    </RangeCalendar.GridBody>
                  </RangeCalendar.Grid>
                </RangeCalendar>
              </div>
            ) : null}
          </Popover.Dialog>
        </Popover.Content>
      </Popover>
      {steps ? (
        <Button variant="tertiary" size="sm" isIconOnly aria-label={tNav("next")} onPress={() => step(1)}>
          <LuChevronRight className="size-4"/>
        </Button>
      ) : null}
      {!isCurrent ? (
        <Button variant="ghost" size="sm" isIconOnly aria-label={tNav("current")} onPress={() => onChange({at: null})}>
          <LuRotateCcw className="size-4"/>
        </Button>
      ) : null}
    </div>
  );
}
