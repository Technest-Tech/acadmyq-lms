"use client";

import { CalendarDays, Check, ChevronDown } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { academyToday } from "@/lib/academy-clock";
import { formatNumber } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import { cn } from "@/lib/utils";
import css from "./leads.module.css";

const PRESETS = ["today", "yesterday", "7d", "30d", "90d", "month", "all"] as const;
type Preset = (typeof PRESETS)[number];
export type DayRange = { preset: Preset } | { preset: "custom"; from: string; to: string };

const shift = (day: string, by: number): string => new Date(Date.parse(day) + by * 86_400_000).toISOString().slice(0, 10);

/** The first and last day of a range, on the academy's calendar. */
export function rangeDays(range: DayRange): { from: string; to: string } | null {
  const today = academyToday();
  switch (range.preset) {
    case "all":
      return null;
    case "custom":
      return { from: range.from, to: range.to };
    case "today":
      return { from: today, to: today };
    case "yesterday":
      return { from: shift(today, -1), to: shift(today, -1) };
    case "month":
      return { from: `${today.slice(0, 8)}01`, to: today };
    default:
      return { from: shift(today, 1 - Number.parseInt(range.preset, 10)), to: today };
  }
}

/** The days the leads arrived in: a preset, or two dates. */
export function RangePicker({ value, onChange }: { value: DayRange; onChange: (range: DayRange) => void }) {
  const t = useTranslations("crm.page.range");
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [from, setFrom] = useState(() => shift(academyToday(), -6));
  const [to, setTo] = useState(academyToday);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => !ref.current?.contains(e.target as Node) && setOpen(false);
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);

  const name = (preset: Preset) => t(preset, { n: formatNumber(Number.parseInt(preset, 10) || 0, locale) });
  const short = new Intl.DateTimeFormat(numeralLocale(locale), { day: "numeric", month: "short", timeZone: "UTC" });
  const label = value.preset === "custom" ? `${short.format(Date.parse(value.from))} – ${short.format(Date.parse(value.to))}` : name(value.preset);

  return (
    <div className={css.picker} ref={ref}>
      <button type="button" className={cn(css.btn, css.ghost)} aria-expanded={open} aria-label={`${t("label")}: ${label}`} onClick={() => setOpen(!open)}>
        <CalendarDays size={16} aria-hidden />
        {label}
        <ChevronDown size={14} aria-hidden />
      </button>
      {open && (
        <div className={css.pickerMenu}>
          <div role="listbox" aria-label={t("label")}>
            {PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                role="option"
                aria-selected={value.preset === preset}
                className={css.pickerItem}
                onClick={() => {
                  onChange({ preset });
                  setOpen(false);
                }}
              >
                {name(preset)}
                {value.preset === preset && <Check size={16} aria-hidden />}
              </button>
            ))}
          </div>
          <form
            className={css.pickerDates}
            onSubmit={(e) => {
              e.preventDefault();
              if (!from || !to || from > to) return;
              onChange({ preset: "custom", from, to });
              setOpen(false);
            }}
          >
            <p>{t("custom")}</p>
            <label>
              {t("from")}
              <input type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
            </label>
            <label>
              {t("to")}
              <input type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
            </label>
            <button type="submit" className={cn(css.btn, css.primary, css.compactBtn)}>
              {t("apply")}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
