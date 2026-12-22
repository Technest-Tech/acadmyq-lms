import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A switch between a few views of the same thing (7 days / 30 days, grid / list). Two to four
 * options; more than that is a tab row or a select.
 *
 * A group of toggle buttons (`aria-pressed`), named by `label`. Each option is 40px tall.
 */
export function StudioSegmented<T extends string | number>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: T;
  onChange: (value: T) => void;
  options: readonly { value: T; label: ReactNode }[];
  /** What is being switched, for a screen reader ("Period"). */
  label: string;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn("bg-studio-sunken inline-flex shrink-0 items-center gap-[3px] rounded-[9px] p-1", className)}
    >
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={String(option.value)}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(option.value)}
            className={cn(
              "studio-focus studio-press min-h-8 rounded-[7px] px-3.5 text-[13px] font-bold whitespace-nowrap",
              // The track adds 4px above and below: the target is 40px.
              "relative before:absolute before:-inset-y-1 before:inset-x-0",
              on
                ? "bg-studio-surface text-studio-blue-ink shadow-[0_1px_4px_#17254416]"
                : "text-studio-muted hover:text-studio-blue-ink",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
