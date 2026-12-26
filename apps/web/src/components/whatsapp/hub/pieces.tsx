"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useId, type ReactNode } from "react";
import { academyTimeZone } from "@/lib/academy-clock";
import type { LessonRemindersOverview } from "@/lib/lesson-reminders-api";
import type { Desk, DesksHome, HubHome, HubLoad, NumberKind, WatchPage } from "@/lib/whatsapp-desks-api";
import { cn } from "@/lib/utils";
import css from "./hub.module.css";

export type HubTab = "today" | Desk | "settings";

/** Which number a "link" dialog is for: the academy's own, or one of the desks' numbers. */
export type LinkTarget = { own: true; name: string } | { own: false; kind: NumberKind; id: string; name: string };

/** Everything the page loaded, and what its parts may ask of the shell. */
export interface HubData {
  home: DesksHome;
  hub: HubHome;
  /** null while it loads, or when the review cannot be read. */
  watch: WatchPage | null;
  /** Asked of the gateway after the page is up: null until it answers. */
  load: HubLoad | null;
  /** The lesson reminders, for an academy that has them. */
  reminders: LessonRemindersOverview | null;
  refresh: () => Promise<void>;
  /** The line at the bottom of the page; `undo` puts a "take it back" button beside it. */
  say: (text: string, undo?: () => Promise<void>) => void;
  link: (target: LinkTarget) => void;
  addNumber: (kind: NumberKind, desk?: Desk) => void;
  destinations: (desk: Desk) => void;
  goTo: (tab: HubTab) => void;
}

/** Arabic words with the page's own digits: some browsers write "ar" times in Arabic-Indic numerals. */
export const useDateLocale = (): string => {
  const locale = useLocale();
  return locale === "ar" ? "ar-u-nu-latn" : locale;
};

export const ownLinked = (home: DesksHome): boolean => home.own.linked && home.own.state === "CONNECTED";

/** The mock's switch: a button that says on or off. */
export function Sw({ on, label, disabled, onChange, testId }: { on: boolean; label: string; disabled?: boolean; onChange: (on: boolean) => void; testId?: string }) {
  return (
    <button type="button" role="switch" className={css.sw} aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} data-testid={testId}>
      <i />
    </button>
  );
}

/** A labelled control inside a job's form. */
export function Field({ label, wide, children }: { label: string; wide?: boolean; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className={wide ? css.wide : undefined}>
      <label className={css.lab} htmlFor={id}>
        {label}
      </label>
      {children(id)}
    </div>
  );
}

/** A row of ticks under one heading. */
export function Ticks<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: T; label: string }[];
  value: T[];
  onChange: (next: T[]) => void;
}) {
  return (
    <fieldset className={css.wide}>
      <legend className={css.lab}>{label}</legend>
      <div className={css.ticks}>
        {options.map((o) => (
          <label key={o.value}>
            <input
              type="checkbox"
              className={css.box}
              checked={value.includes(o.value)}
              onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((x) => x !== o.value))}
            />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Tag({ tone, children }: { tone?: "bad" | "ok" | "gold"; children: ReactNode }) {
  return <span className={cn(css.tag, tone && css[tone])}>{children}</span>;
}

/** "اليوم 1:12 م", "أمس 6:40 م", or the date: a moment on the academy's clock. */
export function useWhen(): (iso: string) => string {
  const t = useTranslations("whatsappHub");
  const locale = useDateLocale();
  return useCallback(
    (iso: string) => {
      const zone = academyTimeZone();
      const at = new Date(iso);
      const day = (d: Date) => new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
      const time = new Intl.DateTimeFormat(locale, { timeZone: zone, hour: "numeric", minute: "2-digit" }).format(at);
      if (day(at) === day(new Date())) return t("when.today", { time });
      if (day(at) === day(new Date(Date.now() - 86_400_000))) return t("when.yesterday", { time });
      return `${new Intl.DateTimeFormat(locale, { timeZone: zone, day: "numeric", month: "short" }).format(at)} ${time}`;
    },
    [t, locale],
  );
}

/** "9:00 م" for "21:00". */
export function useClock(): (hhmm: string) => string {
  const locale = useDateLocale();
  return useCallback(
    (hhmm: string) => {
      const [h, m] = hhmm.split(":").map(Number);
      return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 0, 1, h ?? 0, m ?? 0)));
    },
    [locale],
  );
}
