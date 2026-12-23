import { numeralLocale } from "@/lib/numerals";
import type { MoneyLine } from "./work";

/** An amount and its unit apart, as the design sets them: 76,971 large, ج.م small. Display only. */
export function moneyParts({ minor, currency }: MoneyLine, locale: string): { amount: string; unit: string } {
  const major = minor / 100;
  const parts = new Intl.NumberFormat(numeralLocale(locale), {
    style: "currency",
    currency,
    minimumFractionDigits: Number.isInteger(major) ? 0 : 2,
    maximumFractionDigits: Number.isInteger(major) ? 0 : 2,
  }).formatToParts(major);
  const amount = parts.filter((p) => p.type !== "currency" && p.type !== "literal").map((p) => p.value).join("");
  return {
    // Kept left to right: in an Arabic line the minus of a loss would move to the far side of its number.
    amount: minor < 0 ? `\u2066${amount}\u2069` : amount,
    // Intl writes "ج.م." between two direction marks; the design writes ج.م.
    unit: (parts.find((p) => p.type === "currency")?.value ?? currency).replace(/[\u200e\u200f]/g, "").replace(/\.$/, ""),
  };
}

/** "14,497 ج.م", and "14,497 ج.م + 50 US$" when the book holds more than one currency. */
export function moneyText(lines: readonly MoneyLine[], locale: string): string {
  return lines
    .map((line) => {
      const { amount, unit } = moneyParts(line, locale);
      return `${amount} ${unit}`;
    })
    .join(" + ");
}

/** A "YYYY-MM-DD" day, written out. Read as a plain calendar day: no timezone may move it. */
export function dayText(day: string, locale: string, options: Intl.DateTimeFormatOptions): string {
  return new Intl.DateTimeFormat(numeralLocale(locale === "ar" ? "ar-EG" : locale), { ...options, timeZone: "UTC" }).format(
    new Date(`${day}T12:00:00Z`),
  );
}

/** The calendar day of a moment in the business's own timezone (Cairo); a plain day stays the day it is. */
export function dayOf(moment: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(moment)) return moment;
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date(moment));
}

/** "28 ديسمبر 2026", from a day or a moment; a dash without one. */
export function longDay(moment: string | null | undefined, locale: string): string {
  return moment ? dayText(dayOf(moment), locale, { day: "numeric", month: "long", year: "numeric" }) : "—";
}

/** "22 ديسمبر، 2:30 م": a moment on Cairo's clock, from its ISO form or its Unix seconds. The year is said when it is another one. */
export function momentText(moment: string | number, locale: string, weekday = false): string {
  const at = new Date(typeof moment === "number" ? moment * 1000 : moment);
  const thisYear = dayOf(at.toISOString()).slice(0, 4) === dayOf(new Date().toISOString()).slice(0, 4);
  return new Intl.DateTimeFormat(numeralLocale(locale === "ar" ? "ar-EG" : locale), {
    timeZone: "Africa/Cairo",
    ...(weekday ? { weekday: "long" } : {}),
    day: "numeric",
    month: "long",
    ...(thisYear ? {} : { year: "numeric" }),
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  }).format(at);
}

/**
 * A name someone typed, kept in its own direction. Without it an Arabic name in an English line (or the other way
 * round) pulls the price or date after it to its wrong side.
 */
export function apart(name: string): string {
  return `\u2068${name}\u2069`;
}

/** The design's smooth line through a row of numbers, as an SVG path over a width × height box. */
export function smoothPath(values: readonly number[], width = 100, height = 37): string {
  const max = Math.max(...values);
  const min = Math.min(...values);
  const ys = values.map((x) => height - 3 - ((x - min) * (height - 6)) / (max - min || 1));
  if (ys.length === 1) return `M0 ${ys[0]}H${width}`;
  const dx = width / (ys.length - 1);
  return ys
    .map((y, i) => {
      if (i === 0) return `M0 ${y}`;
      const x = dx * i;
      return `C${x - dx * 0.6} ${ys[i - 1]} ${x - dx * 0.4} ${y} ${x} ${y}`;
    })
    .join(" ");
}
