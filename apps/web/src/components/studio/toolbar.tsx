import { Search, X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * What sits above a list: a row of tabs, a search, and the look of a field.
 */

/**
 * The states of one list, with how many are in each. More than a `StudioSegmented` can hold: on a
 * phone the row scrolls sideways inside itself. Toggle buttons (`aria-pressed`), named by `label`.
 * The row draws the hairline under itself, so put it at the top of a `flush` panel.
 */
export function StudioTabs<T extends string>({
  value,
  onChange,
  options,
  label,
  className,
}: {
  value: T | null;
  onChange: (value: T) => void;
  /** `count` is left out where the server's number does not describe what is listed. */
  options: readonly { value: T; label: string; count?: number }[];
  label: string;
  className?: string;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "border-studio-rule flex items-stretch gap-5 overflow-x-auto border-b px-4 [scrollbar-width:none] md:gap-6 md:px-6 [&::-webkit-scrollbar]:hidden",
        className,
      )}
    >
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(option.value)}
            className={cn(
              // The ring is drawn inside: the scrolling row would cut one drawn around it.
              "studio-focus studio-press relative inline-flex min-h-[51px] shrink-0 items-center gap-[7px] px-0.5 text-[13px] font-bold whitespace-nowrap focus-visible:-outline-offset-4! md:text-sm",
              "after:absolute after:inset-x-0 after:bottom-0 after:h-[3px] after:rounded-t-[3px]",
              on ? "text-studio-blue after:bg-studio-blue" : "text-studio-muted hover:text-studio-blue-ink",
            )}
          >
            {/* The space keeps the name and the number two words to a screen reader. */}
            {`${option.label} `}
            {option.count !== undefined && (
              <span
                className={cn(
                  "inline-flex h-[21px] min-w-[21px] items-center justify-center rounded-md px-1 text-xs leading-none font-semibold tabular-nums",
                  on ? "bg-studio-tint-strong text-studio-blue-ink" : "bg-studio-sunken text-studio-subtle",
                )}
              >
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** A search box. `label` is its accessible name; a filled one can be emptied with one press. */
export function StudioSearch({
  value,
  onChange,
  label,
  placeholder,
  className,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  className?: string;
}) {
  const t = useTranslations("studio.common");
  return (
    <div className={cn("relative min-w-0", className)}>
      <Search
        className="text-studio-subtle pointer-events-none absolute start-3 top-1/2 size-[18px] -translate-y-1/2"
        aria-hidden
        strokeWidth={1.85}
      />
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={cn(studioFieldClass, "ps-10 [&::-webkit-search-cancel-button]:hidden", value !== "" && "pe-11")}
      />
      {value !== "" && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label={t("clearSearch")}
          title={t("clearSearch")}
          className="studio-focus text-studio-subtle hover:text-studio-blue-ink absolute end-0 top-0 inline-flex size-[42px] items-center justify-center rounded-studio-control focus-visible:-outline-offset-4!"
        >
          <X className="size-4" aria-hidden />
        </button>
      )}
    </div>
  );
}

/** An input, a select or a textarea: 42px tall, the studio's ground, border and ring. */
export const studioFieldClass =
  "studio-focus bg-studio-field border-studio-rule-strong text-studio-ink placeholder:text-studio-muted rounded-studio-control min-h-[42px] w-full min-w-0 border px-3 text-sm leading-[1.6] disabled:opacity-60";

/** A field with its name above it and, when it needs one, a line under it. */
export function StudioField({
  label,
  hint,
  children,
  className,
}: {
  label: ReactNode;
  hint?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={cn("grid grid-cols-1 content-start gap-1.5", className)}>
      <span className="text-studio-ink text-sm font-bold">{label}</span>
      {children}
      {hint && <span className="text-studio-muted text-[13px] leading-[1.7]">{hint}</span>}
    </label>
  );
}

/** A choice with room to explain itself: the whole row is the target. */
export function StudioCheck({
  checked,
  onChange,
  label,
  hint,
  className,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  hint?: ReactNode;
  className?: string;
}) {
  return (
    <label
      className={cn(
        "border-studio-rule-strong rounded-studio-control hover:bg-studio-sunken has-checked:border-studio-blue has-checked:bg-studio-tint flex min-h-11 cursor-pointer items-start gap-3 border px-3 py-2.5",
        className,
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="studio-focus accent-studio-blue mt-[3px] size-[18px] shrink-0"
      />
      <span className="min-w-0">
        <span className="text-studio-ink block text-sm font-bold [overflow-wrap:anywhere]">{label}</span>
        {hint && <span className="text-studio-muted block text-[13px] leading-[1.7]">{hint}</span>}
      </span>
    </label>
  );
}
