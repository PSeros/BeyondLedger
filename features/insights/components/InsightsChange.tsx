"use client";

import {useState} from "react";
import {useFormatter, useTranslations} from "next-intl";
import {Button, ButtonGroup, Card} from "@heroui/react";
import type {ChangeRow} from "@/features/insights/stats";
import {SERIES_LABEL_KEYS} from "@/features/insights/colors";
import {tooltipStyle} from "@/features/insights/components/InsightsDonut";
import type {InsightsSeries} from "@/features/insights/params";

// `changes` is null when there is nothing to compare with (all time, or no earlier data).
export type ChangePanel = {key: InsightsSeries; changes: ChangeRow[] | null};

// Each group (page-wide ?by) against its baseline, as diverging bars around a zero line: right = more
// than usual, left = less. Colour says whether that is good (more income / savings, less spending) or
// bad. Hover or focus a row for the amounts, in the same info box as the spread card. With several
// domains a small switch picks which one is shown.
export default function InsightsChange({panels, title, referenceLabel}: {
  panels: ChangePanel[];
  title: string;
  referenceLabel: string | null;
}) {
  const t = useTranslations("insights");
  const format = useFormatter();
  const [shown, setShown] = useState(0);
  const [hovered, setHovered] = useState<number | null>(null);
  const panel = panels[Math.min(shown, panels.length - 1)];
  const rows = panel.changes;
  const better = panel.key !== "expense";

  const name = (row: ChangeRow) => (row.isOther ? t("other") : row.isUntagged ? t("untagged") : row.label);
  const money = (value: number) => format.number(value, "currency");
  const signed = (value: number) => `${value > 0 ? "+" : ""}${money(value)}`;
  const maxAbs = Math.max(0, ...(rows ?? []).map((row) => Math.abs(row.delta)));

  return (
    <Card className="flex h-full min-h-0 flex-col gap-3 p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="text-sm">{title}</p>
        {panels.length > 1 ? (
          <ButtonGroup size="sm">
            {panels.map((p, i) => (
              <Button key={p.key} variant={i === shown ? "secondary" : "tertiary"} onPress={() => setShown(i)}>
                {t(SERIES_LABEL_KEYS[p.key])}
              </Button>
            ))}
          </ButtonGroup>
        ) : null}
      </div>

      {rows == null || rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted">{t(rows == null ? "changeNoReference" : "changeNone")}</p>
      ) : (
        <ul className="flex min-h-0 flex-1 flex-col justify-center gap-0.5">
          {rows.map((row, i) => {
            const tone = row.delta > 0 === better ? "var(--success)" : "var(--danger)";
            const width = `max(2px, ${(Math.abs(row.delta) / maxAbs) * 50}%)`;
            const isActive = hovered === i;
            return (
              <li
                key={i}
                tabIndex={0}
                aria-label={`${name(row)}: ${signed(row.delta)}`}
                onMouseEnter={() => setHovered(i)}
                onMouseLeave={() => setHovered(null)}
                onFocus={() => setHovered(i)}
                onBlur={() => setHovered(null)}
                className={`grid grid-cols-[minmax(0,8rem)_minmax(0,1fr)_6rem] items-center gap-3 rounded-md px-1 py-1 text-sm outline-none transition-colors ${
                  isActive ? "bg-[var(--default)]/50" : ""
                }`}
              >
                <span className={`truncate ${row.isOther || row.isUntagged ? "text-muted" : ""}`}>{name(row)}</span>
                <div className="relative h-4">
                  <div className="absolute -inset-y-1 left-1/2 w-px bg-[var(--border)]"/>
                  <div
                    className="absolute inset-y-0.5 rounded-sm"
                    style={row.delta >= 0 ? {left: "50%", width, background: tone} : {right: "50%", width, background: tone}}
                  />
                  {isActive ? (
                    // Beside the bar, never over it: in the other half, opening away from the edge
                    // the row is closer to.
                    <div
                      className={`pointer-events-none absolute z-10 w-max px-3 py-2 text-xs ${
                        row.delta >= 0 ? "right-1/2 me-2" : "left-1/2 ms-2"
                      } ${i < rows.length / 2 ? "top-0" : "bottom-0"}`}
                      style={tooltipStyle}
                    >
                      <p className="mb-1 text-sm font-semibold">{name(row)}</p>
                      <dl className="grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5 tabular-nums">
                        <dt className="text-muted">{t("changeNow")}</dt><dd className="text-end">{money(row.now)}</dd>
                        <dt className="text-muted">{referenceLabel}</dt><dd className="text-end">{money(row.baseline)}</dd>
                        <dt className="text-muted">{t("changeDelta")}</dt>
                        <dd className="text-end font-semibold" style={{color: tone}}>{signed(row.delta)}</dd>
                      </dl>
                    </div>
                  ) : null}
                </div>
                <span className="text-end tabular-nums" style={{color: tone}}>{signed(row.delta)}</span>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
