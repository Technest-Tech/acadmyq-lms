"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from "react";
import type { FxTable } from "@/lib/dashboard-money";
import { formatNumber } from "@/lib/money";
import { dayText, moneyParts, moneyText } from "../format";
import { PfPanel, PfSelect } from "../parts";
import type { FinanceLedgerRow } from "../types";
import { HOME, RANGES, scaleTop, stepsOf, sumSteps, type Range } from "./performance";

const WIDTH = 540;
const HEIGHT = 168;
/** The curve and the area under it, over the design's 540 × 168 box, from a zero line that never moves. */
const curve = (values: readonly number[], top: number) => {
  const dx = WIDTH / (values.length - 1);
  const y = (value: number) => HEIGHT - (value * HEIGHT) / top;
  return values
    .map((value, i) => {
      if (i === 0) return `M0 ${y(value)}`;
      const x = i * dx;
      return `C${x - dx * 0.61} ${y(values[i - 1]!)} ${x - dx * 0.39} ${y(value)} ${x} ${y(value)}`;
    })
    .join(" ");
};

/** «حركة التحصيل»: what came in over a stretch of time, beside the stretch before it. */
export function Trend({
  payments,
  fx,
  today,
  range,
  onRange,
}: {
  /** Of the scope looked at; null until they are read. */
  payments: readonly FinanceLedgerRow[] | null;
  fx: FxTable | null;
  today: string;
  range: Range;
  onRange: (range: Range) => void;
}) {
  const t = useTranslations("platform.performance.trend");
  const locale = useLocale();
  const fill = useId();
  const [over, setOver] = useState<number | null>(null);
  const [compare, setCompare] = useState(true);
  const steps = useMemo(() => stepsOf(range, today), [range, today]);
  const [current, before] = useMemo(() => [sumSteps(steps.now, payments ?? [], fx), sumSteps(steps.before, payments ?? [], fx)], [steps, payments, fx]);

  const last = current.length - 1;
  const at = Math.min(over ?? last, last);
  const top = scaleTop(Math.max(...current, ...before));
  const line = curve(current, top);
  const egp = (minor: number) => ({ currency: HOME, minor });
  const { amount, unit } = moneyParts(egp(current.reduce((sum, v) => sum + v, 0)), locale);
  const months = range === "months";
  const name = (i: number, long = false) => dayText(steps.now[i]!.to, locale, months ? { month: "long", ...(long ? { year: "numeric" } : {}) } : { day: "numeric", month: locale === "ar" ? "long" : "short" });
  const said = (i: number) => (months || steps.now[i]!.from === steps.now[i]!.to ? name(i, true) : t("until", { day: name(i) }));
  const place = (i: number) => (100 * i) / last;

  const point = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    setOver(Math.max(0, Math.min(last, Math.round(((e.clientX - box.left) / box.width) * last))));
  };
  // The time runs from left to right in either language, so an arrow goes the way it points.
  const move = (e: KeyboardEvent) => {
    const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
    if (by === 0) return;
    e.preventDefault();
    setOver(Math.max(0, Math.min(last, at + by)));
  };

  return (
    <PfPanel
      title={t("title")}
      className="pf-trend"
      action={
        <PfSelect
          aria-label={t("range")}
          value={range}
          onChange={(e) => {
            setOver(null);
            onRange(e.target.value as Range);
          }}
          data-testid="trend-range"
        >
          {RANGES.map((key) => (
            <option key={key} value={key}>
              {t(`ranges.${key}`)}
            </option>
          ))}
        </PfSelect>
      }
      data-testid="trend"
    >
      <div className="pf-totals">
        <strong data-testid="trend-total">
          {payments === null ? (
            "—"
          ) : (
            <>
              {amount} <em>{unit}</em>
            </>
          )}
        </strong>
        <button type="button" className="pf-legend" aria-pressed={compare} onClick={() => setCompare((on) => !on)} data-testid="trend-compare">
          <span>
            <i />
            {t("now")}
          </span>
          <span className={compare ? undefined : "pf-off"}>
            <i />
            {t("before")}
          </span>
        </button>
      </div>
      <div className="pf-plot" dir="ltr">
        <div className="pf-axis" aria-hidden>
          {[4, 3, 2, 1, 0].map((step) => (
            <span key={step}>{formatNumber((top * step) / 400, locale)}</span>
          ))}
        </div>
        <div
          className="pf-lines"
          tabIndex={0}
          role="group"
          aria-label={t("title")}
          onPointerMove={point}
          onPointerDown={point}
          onPointerLeave={() => setOver(null)}
          onBlur={() => setOver(null)}
          onKeyDown={move}
          data-testid="trend-lines"
        >
          <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio="none" aria-hidden>
            <defs>
              <linearGradient id={fill} x1="0" x2="0" y1="0" y2="1">
                <stop stopColor="var(--pf-trend)" stopOpacity=".22" />
                <stop offset="1" stopColor="var(--pf-trend)" stopOpacity=".015" />
              </linearGradient>
            </defs>
            {payments !== null && (
              <>
                <path fill={`url(#${fill})`} d={`${line}L${WIDTH} ${HEIGHT}H0Z`} />
                {compare && <path d={curve(before, top)} stroke="var(--pf-trend-before)" fill="none" strokeWidth="2" strokeDasharray="5 5" data-testid="trend-before" />}
                <path d={line} stroke="var(--pf-trend)" strokeWidth="3" fill="none" />
              </>
            )}
          </svg>
          {payments !== null && <div className="pf-marker" style={{ left: `${place(at)}%`, top: `${(1 - current[at]! / top) * 100}%` }} />}
          {payments !== null && over !== null && (
            <div className="pf-tooltip" role="status" dir="auto" style={{ left: `${Math.max(19, Math.min(81, place(at)))}%` }} data-testid="trend-tip">
              {said(at)}
              <b>{moneyText([egp(current[at]!)], locale)}</b>
              {compare && <small>{t("beforeWas", { amount: moneyText([egp(before[at]!)], locale) })}</small>}
            </div>
          )}
          <div className="pf-ticks" aria-hidden>
            {steps.now.map((step, i) => (
              <span key={step.to} style={{ left: `${place(i)}%` }}>
                {name(i)}
              </span>
            ))}
          </div>
        </div>
      </div>
      {payments !== null && (
        <table className="sr-only" data-testid="trend-table">
          <caption>{t("title")}</caption>
          <thead>
            <tr>
              <th scope="col">{t("range")}</th>
              <th scope="col">{t("now")}</th>
              <th scope="col">{t("before")}</th>
            </tr>
          </thead>
          <tbody>
            {steps.now.map((step, i) => (
              <tr key={step.to}>
                <th scope="row">{said(i)}</th>
                <td>{moneyText([egp(current[i]!)], locale)}</td>
                <td>{moneyText([egp(before[i]!)], locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </PfPanel>
  );
}
