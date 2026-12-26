"use client";

import { useTranslations } from "next-intl";
import { fieldClass } from "@/components/admin/field";
import { academyInput, academyInstant, academyNow } from "@/lib/academy-clock";
import { cn } from "@/lib/utils";

/** What a datetime-local input holds, on the academy's clock; "" = no time, the task waits now. */
export type When = string;

export const whenOf = (iso: string | null): When => (iso === null ? "" : academyInput(iso));

export const isoOf = (when: When): string | null => {
  const [day, hm] = when.split("T");
  return day && hm ? academyInstant(day, hm).toISOString() : null;
};

const HOUR = 3_600_000;
const shifted = (ms: number) => academyInput(new Date(academyNow().getTime() + ms));
/** `days` from today at 10:00, the academy's time. */
const morning = (days: number) => `${shifted(days * 24 * HOUR).slice(0, 10)}T10:00`;

const PRESETS = [
  { key: "now", at: (): When => "" },
  { key: "hour", at: (): When => shifted(HOUR) },
  { key: "tomorrow", at: (): When => morning(1) },
  { key: "week", at: (): When => morning(7) },
] as const;

/** When the task should come back up: now, a usual later time in one press, or any day and hour. */
export function WhenPicker({ value, onChange }: { value: When; onChange: (when: When) => void }) {
  const t = useTranslations("tasks.when");
  return (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("label")}>
      {PRESETS.map((preset) => {
        const on = value === preset.at();
        return (
          <button
            key={preset.key}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(preset.at())}
            className={cn(
              "h-9 rounded-lg border px-3 text-xs font-medium transition-colors sm:h-8",
              on ? "border-primary bg-primary/10 text-primary" : "border-input text-muted-foreground hover:text-foreground",
            )}
          >
            {t(preset.key)}
          </button>
        );
      })}
      <input
        type="datetime-local"
        aria-label={t("pick")}
        title={t("pick")}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(fieldClass, "min-w-0 basis-full tabular-nums sm:h-8 sm:w-auto sm:basis-auto")}
      />
    </div>
  );
}
