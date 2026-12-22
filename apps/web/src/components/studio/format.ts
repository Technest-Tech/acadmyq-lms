import { numeralLocale } from "@/lib/numerals";

const UNITS = {
  en: ["B", "KB", "MB", "GB", "TB"],
  ar: ["بايت", "كيلوبايت", "ميجابايت", "جيجابايت", "تيرابايت"],
} as const;

/**
 * A file size a person can read ("10.4 GB"), in the workspace's own digits and the page's own
 * language: a Latin "GB" inside an Arabic sentence reorders the numbers around it. Binary units,
 * one decimal at most.
 */
export function formatBytes(bytes: number, locale: string): string {
  const units = locale.startsWith("ar") ? UNITS.ar : UNITS.en;
  let value = Math.max(0, bytes);
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const digits = new Intl.NumberFormat(numeralLocale(locale), { maximumFractionDigits: unit === 0 ? 0 : 1 }).format(value);

  return `${digits} ${units[unit]}`;
}

/** The first word of a person's name, for a greeting. Empty when there is no name. */
export function firstName(fullName: string | null | undefined): string {
  return (fullName ?? "").trim().split(/\s+/)[0] ?? "";
}
