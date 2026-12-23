import type { Locale } from "@/i18n/config";
import { ar } from "./ar";
import { en } from "./en";
import type { SiteCopy } from "./types";

export type * from "./types";

const COPY: Record<Locale, SiteCopy> = { ar, en };

/** The words of the public site (third design) in one language. */
export function siteCopy(locale: Locale): SiteCopy {
  return COPY[locale];
}
