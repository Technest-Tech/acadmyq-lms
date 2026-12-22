import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A state, in a pill: text on its own tint, with a dot unless `dot={false}`.
 *
 *  - `ok`       done, live, paid
 *  - `wait`     waiting on someone: a receipt under review, a draft
 *  - `bad`      refused, ended, over a limit
 *  - `info`     a count or a neutral highlight in the studio's blue
 *  - `neutral`  everything else
 *
 * The words carry the meaning; the colour only repeats it.
 */
export type StudioTone = "ok" | "wait" | "bad" | "info" | "neutral";

const CHIP: Record<StudioTone, string> = {
  ok: "bg-studio-ok-tint text-studio-ok",
  wait: "bg-studio-wait-tint text-studio-wait",
  bad: "bg-studio-bad-tint text-studio-bad",
  info: "bg-studio-tint text-studio-blue-ink",
  neutral: "bg-studio-sunken text-studio-subtle",
};

export function StudioChip({
  tone = "neutral",
  dot = true,
  children,
  className,
}: {
  tone?: StudioTone;
  dot?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <span
      data-tone={tone}
      className={cn(
        "inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs leading-[1.5] font-bold whitespace-nowrap",
        CHIP[tone],
        className,
      )}
    >
      {dot && <span className="size-[7px] shrink-0 rounded-full bg-current" aria-hidden />}
      {children}
    </span>
  );
}

/**
 * A number in a small square: the sidebar's waiting count, a tab's total. `label` is what a
 * screen reader hears instead of the bare number.
 */
export function StudioCount({ value, label, className }: { value: number; label: string; className?: string }) {
  return (
    <span
      aria-label={label}
      className={cn(
        "bg-studio-tint text-studio-blue-ink inline-flex h-[21px] min-w-[21px] shrink-0 items-center justify-center rounded-[7px] px-1 text-xs leading-none font-semibold tabular-nums",
        className,
      )}
    >
      {value > 99 ? "99+" : value}
    </span>
  );
}

/**
 * What a list shows when it has nothing: one line saying so, one saying what to do, and the action
 * that does it. Never a drawing, never an invented number.
 */
export function StudioEmpty({
  icon: Icon,
  title,
  hint,
  action,
  compact = false,
  className,
}: {
  icon?: LucideIcon;
  title: string;
  hint?: ReactNode;
  action?: ReactNode;
  /** Inside a card that has its own heading: less air, start-aligned. */
  compact?: boolean;
  className?: string;
}) {
  return (
    <div
      data-testid="studio-empty"
      className={cn(
        "grid grid-cols-1",
        compact ? "justify-items-start gap-2 py-3 text-start" : "justify-items-center gap-[15px] px-2 py-12 text-center",
        className,
      )}
    >
      {Icon && <Icon className={cn("text-studio-blue", compact ? "size-6" : "size-[42px]")} aria-hidden strokeWidth={1.6} />}
      <p className={cn("text-studio-ink font-bold", compact ? "text-sm" : "font-studio text-[17px] font-[650]")}>{title}</p>
      {hint && <p className="text-studio-muted max-w-[34em] text-sm leading-[1.9]">{hint}</p>}
      {action}
    </div>
  );
}

/**
 * A notice inside the page: a tinted box with an optional icon. `info` explains, `wait` warns that
 * something is close, `bad` says something stopped. `role="status"` so it is announced once.
 */
export function StudioNote({
  tone = "info",
  icon: Icon,
  children,
  action,
  className,
  ...props
}: {
  tone?: "info" | "wait" | "bad";
  icon?: LucideIcon;
  children: ReactNode;
  action?: ReactNode;
  className?: string;
  "data-testid"?: string;
  "data-state"?: string;
}) {
  return (
    <div
      role="status"
      className={cn(
        "rounded-studio-control flex flex-wrap items-center gap-x-3 gap-y-2 px-[15px] py-[13px] text-sm leading-[1.8]",
        tone === "info" && "bg-studio-tint text-studio-blue-ink",
        tone === "wait" && "bg-studio-wait-tint text-studio-wait",
        tone === "bad" && "bg-studio-bad-tint text-studio-bad",
        className,
      )}
      {...props}
    >
      {Icon && <Icon className="size-5 shrink-0" aria-hidden strokeWidth={1.85} />}
      <p className="min-w-0 flex-1 basis-[16em]">{children}</p>
      {action}
    </div>
  );
}

/**
 * A used-of-limit bar. `value` and `max` in the same unit; the bar turns amber from `warnAt`
 * (a share, default 0.8) and red at the limit. Pass the readable sentence as `label`: the bar
 * alone says nothing to a screen reader.
 *
 * `goal` is for progress, where the end is the aim and not a limit: blue on the way, green when done.
 */
export function StudioMeter({
  value,
  max,
  label,
  warnAt = 0.8,
  goal = false,
  className,
}: {
  value: number;
  max: number;
  label: string;
  warnAt?: number;
  goal?: boolean;
  className?: string;
}) {
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)}
      className={cn("bg-studio-sunken h-1.5 w-full overflow-hidden rounded-full", className)}
    >
      <div
        className={cn(
          "h-full rounded-full",
          goal
            ? share >= 1
              ? "bg-studio-ok"
              : "bg-studio-blue"
            : share >= 1
              ? "bg-studio-bad"
              : share >= warnAt
                ? "bg-studio-wait"
                : "bg-studio-blue",
        )}
        style={{ width: `${share * 100}%` }}
      />
    </div>
  );
}

/** A grey block standing in for content that is on its way. Decorative. */
export function StudioSkeleton({ className }: { className?: string }) {
  return <div aria-hidden className={cn("bg-studio-sunken animate-pulse rounded-md", className)} />;
}
