"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type KeyboardEvent, type PointerEvent } from "react";
import { formatMoney, formatNumber } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import type { StudioOverviewDay } from "@/lib/studio-api";
import { cn } from "@/lib/utils";

/** The drawing's own units: the SVG is stretched to its box, so only the proportions matter. */
const W = 600;
const H = 160;
const BASE = 155;
const RISE = 139;
const GRID = [15, 61, 108, 155] as const;

/**
 * Sales by day: one line with a wash under it, drawn by hand (the project carries no chart
 * library and this needs none).
 *
 * Time always runs left to right, in Arabic too: a chart's axis is not prose, and the product's
 * other time axes do the same. Everything around it follows the page's direction.
 *
 * The drawing is never the only way to a number. Pointing at (or touching) the chart, or focusing
 * it and pressing the arrow keys, picks the nearest day and shows its date, amount and order
 * count; a screen reader gets the same days as a real table.
 *
 * `series` is one entry per day, oldest first, zero days included (the server fills them in).
 * All amounts are in ONE currency; the caller keeps other currencies out.
 */
export function SalesChart({
  series,
  currency,
  className,
}: {
  series: readonly StudioOverviewDay[];
  currency: string;
  className?: string;
}) {
  const t = useTranslations("studio.overview.sales");
  const locale = useLocale();
  // React's ids carry colons; inside `url(#…)` plain letters are the safe spelling.
  const gradient = `studio-sales-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  const [active, setActive] = useState<number | null>(null);

  const n = series.length;
  const top = Math.max(1, ...series.map((day) => day.total_minor));
  const x = (i: number) => (n > 1 ? (i * W) / (n - 1) : W / 2);
  const y = (i: number) => BASE - ((series[i]?.total_minor ?? 0) / top) * RISE;

  // A smooth curve through every day. The control points sit level with their own ends, so the
  // curve never rises above the higher day nor dips below the lower one: no invented peaks.
  const line = series
    .map((_, i) => {
      if (i === 0) return `M${x(0)} ${y(0)}`;
      const mid = (x(i - 1) + x(i)) / 2;
      return `C${mid} ${y(i - 1)} ${mid} ${y(i)} ${x(i)} ${y(i)}`;
    })
    .join(" ");

  const money = (minor: number) => formatMoney({ amount: minor, currency }, locale, { trimZeroDecimals: true });
  const dayLabel = (i: number, long = false) => {
    if (i === n - 1) return t("today");
    const date = new Date(`${series[i]?.date}T00:00:00Z`);
    return new Intl.DateTimeFormat(numeralLocale(locale), {
      day: "numeric",
      month: long ? "long" : "short",
      timeZone: "UTC",
    }).format(date);
  };

  const nearest = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    if (box.width === 0 || n === 0) return;
    const share = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    setActive(Math.round(share * (n - 1)));
  };

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (n === 0) return;
    const from = active ?? n - 1;
    let next: number | null = null;
    // The axis is left to right whatever the page's direction, so the arrows are too.
    if (event.key === "ArrowLeft") next = Math.max(0, active === null ? n - 1 : from - 1);
    else if (event.key === "ArrowRight") next = Math.min(n - 1, active === null ? n - 1 : from + 1);
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = n - 1;
    else if (event.key === "Escape") {
      setActive(null);
      return;
    }
    if (next !== null) {
      event.preventDefault();
      setActive(next);
    }
  };

  // Every day's dot fits in a week; in a month only the days that sold get one, and the picked day.
  const dotted = (i: number) => n <= 7 || (series[i]?.total_minor ?? 0) > 0 || i === active;
  const ticks = n <= 7 ? [0, 2, 4, 6].filter((i) => i < n) : [0, 7, 14, 21, n - 1];
  const picked = active === null ? null : (series[active] ?? null);

  return (
    <div className={cn("min-w-0", className)} data-testid="studio-sales-chart">
      <div
        dir="ltr"
        role="group"
        tabIndex={0}
        aria-label={t("chartLabel")}
        aria-describedby={`${gradient}-hint`}
        onPointerMove={nearest}
        onPointerDown={nearest}
        onPointerLeave={() => setActive(null)}
        onBlur={() => setActive(null)}
        onKeyDown={onKey}
        className="studio-focus relative mx-[14px] h-[140px] touch-pan-y rounded-[6px] md:h-[155px]"
      >
        <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden className="size-full overflow-visible">
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="var(--studio-blue)" stopOpacity=".2" />
              <stop offset="1" stopColor="var(--studio-blue)" stopOpacity=".01" />
            </linearGradient>
          </defs>
          {GRID.map((gy) => (
            <path
              key={gy}
              d={`M0 ${gy}H${W}`}
              stroke="var(--studio-rule)"
              strokeDasharray="4 4"
              vectorEffect="non-scaling-stroke"
            />
          ))}
          <path d={`${line}L${x(n - 1)} ${BASE}H${x(0)}Z`} fill={`url(#${gradient})`} />
          <path
            d={line}
            fill="none"
            stroke="var(--studio-blue)"
            strokeWidth="3"
            strokeLinecap="round"
            strokeLinejoin="round"
            vectorEffect="non-scaling-stroke"
          />
        </svg>

        {/* The crosshair finds the day: nobody has to land on the line itself. */}
        {active !== null && (
          <span
            aria-hidden
            className="bg-studio-rule-strong pointer-events-none absolute inset-y-0 w-px -translate-x-1/2"
            style={{ left: `${(x(active) / W) * 100}%` }}
          />
        )}

        {series.map((day, i) =>
          dotted(i) ? (
            <span
              key={day.date}
              aria-hidden
              className={cn(
                "bg-studio-blue border-studio-surface pointer-events-none absolute size-2 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 md:size-[11px]",
                i === active && "shadow-[0_0_0_5px_color-mix(in_srgb,var(--studio-blue)_18%,transparent)]",
              )}
              style={{ left: `${(x(i) / W) * 100}%`, top: `${(y(i) / H) * 100}%` }}
            />
          ) : null,
        )}

        {active !== null && picked !== null && (
          <span
            dir={locale.startsWith("ar") ? "rtl" : "ltr"}
            data-testid="studio-sales-tip"
            className="bg-studio-ink text-studio-surface pointer-events-none absolute z-10 rounded-[7px] px-[9px] py-1.5 text-xs leading-[1.6] font-bold whitespace-nowrap"
            style={{
              left: `${(x(active) / W) * 100}%`,
              top: `${(y(active) / H) * 100}%`,
              // Kept inside the card at both ends of the axis.
              transform: `translate(${active === 0 ? "-12%" : active === n - 1 ? "-88%" : "-50%"}, -130%)`,
            }}
          >
            {money(picked.total_minor)}
            <span className="font-normal opacity-80">
              {" · "}
              {dayLabel(active)}
              {" · "}
              {t("orders", { count: picked.orders })}
            </span>
          </span>
        )}
      </div>

      <div dir="ltr" aria-hidden className="text-studio-muted relative mx-[14px] mt-2 h-5 text-[11px] md:text-[13px]">
        {ticks.map((i) => (
          <span
            key={i}
            className="absolute whitespace-nowrap"
            style={{
              left: `${n > 1 ? (i * 100) / (n - 1) : 50}%`,
              transform: `translateX(${i === 0 ? "-14px" : i === n - 1 ? "calc(-100% + 14px)" : "-50%"})`,
            }}
          >
            {dayLabel(i)}
          </span>
        ))}
      </div>

      <p id={`${gradient}-hint`} className="sr-only">
        {t("chartHint")}
      </p>
      <p className="sr-only" aria-live="polite">
        {active !== null && picked !== null
          ? `${dayLabel(active, true)}: ${money(picked.total_minor)}, ${t("orders", { count: picked.orders })}`
          : ""}
      </p>

      {/* The same days as a table, for anyone who does not see the drawing. */}
      <table className="sr-only" data-testid="studio-sales-table">
        <caption>{t("tableCaption")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("colDay")}</th>
            <th scope="col">{t("colSales")}</th>
            <th scope="col">{t("colOrders")}</th>
          </tr>
        </thead>
        <tbody>
          {series.map((day, i) => (
            <tr key={day.date}>
              <th scope="row">{dayLabel(i, true)}</th>
              <td>{money(day.total_minor)}</td>
              <td>{formatNumber(day.orders, locale)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
