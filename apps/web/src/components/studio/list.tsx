import { ChevronLeft } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A list of rows separated by hairlines. Put `StudioListRow`s in it.
 */
export function StudioList({ children, className, ...props }: { children: ReactNode; className?: string; "data-testid"?: string }) {
  return (
    <ul className={cn("divide-studio-rule divide-y", className)} {...props}>
      {children}
    </ul>
  );
}

/**
 * One row: something at the start (an initial, a cover), a title with a quieter line under it,
 * something at the end (an amount, a chip), and a chevron when the row goes somewhere.
 *
 * With `href` the whole row is a link; with `onClick`, a button; with neither, plain text. The
 * `trailing` slot never shrinks and never truncates: it is where money goes.
 */
export function StudioListRow({
  href,
  onClick,
  leading,
  title,
  meta,
  trailing,
  label,
  className,
  ...props
}: {
  href?: string;
  onClick?: () => void;
  leading?: ReactNode;
  title: ReactNode;
  meta?: ReactNode;
  trailing?: ReactNode;
  /** The accessible name when the visible text is not enough ("Review order ORD-000012"). */
  label?: string;
  className?: string;
  "data-testid"?: string;
}) {
  const interactive = href !== undefined || onClick !== undefined;
  const body = (
    <>
      {leading}
      <span className="min-w-0 flex-1 text-start">
        <span className="text-studio-ink group-hover:text-studio-blue-ink block text-sm leading-[1.6] font-bold [overflow-wrap:anywhere]">
          {title}
        </span>
        {meta && <span className="text-studio-muted block text-[13px] leading-[1.7] [overflow-wrap:anywhere]">{meta}</span>}
      </span>
      {trailing && <span className="text-studio-ink shrink-0 text-sm font-bold whitespace-nowrap">{trailing}</span>}
      {interactive && <ChevronLeft className="text-studio-subtle group-hover:text-studio-blue size-[18px] shrink-0 ltr:rotate-180" aria-hidden />}
    </>
  );
  const classes = cn(
    "flex min-h-14 w-full items-center gap-3 py-3",
    interactive && "group studio-focus studio-press rounded-[6px]",
    className,
  );

  return (
    <li {...props}>
      {href !== undefined ? (
        <Link href={href} aria-label={label} className={classes}>
          {body}
        </Link>
      ) : onClick !== undefined ? (
        <button type="button" onClick={onClick} aria-label={label} className={classes}>
          {body}
        </button>
      ) : (
        <div className={classes}>{body}</div>
      )}
    </li>
  );
}

/** A person, as the first letter of their name in a round tint. Decorative: the name is beside it. */
export function StudioInitial({ name, tone = "blue", className }: { name: string; tone?: "blue" | "warm"; className?: string }) {
  const letter = Array.from(name.trim())[0] ?? "";
  return (
    <span
      aria-hidden
      className={cn(
        "flex size-10 shrink-0 items-center justify-center rounded-full text-[17px] font-extrabold",
        tone === "blue" ? "bg-studio-tint text-studio-blue-ink" : "bg-studio-wait-tint text-studio-wait",
        className,
      )}
    >
      {letter.toUpperCase()}
    </span>
  );
}
