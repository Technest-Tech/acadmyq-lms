import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The top of a studio page: its name, an optional line under it, and at most one main action.
 * The page's only `<h1>`. No banner, no icon tile, no gradient: the title is the hierarchy.
 */
export function StudioPageHeader({
  title,
  subtitle,
  action,
  className,
}: {
  title: string;
  subtitle?: ReactNode;
  /** The page's main action, usually one `<StudioButton kind="primary" size="lg">`. */
  action?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("mb-[17px] flex flex-wrap items-center justify-between gap-x-4 gap-y-3 md:mb-6", className)}>
      <div className="min-w-0">
        <h1 className="font-studio text-studio-ink text-[22px] leading-[1.55] font-[650] tracking-[-0.45px] [overflow-wrap:anywhere] md:text-[27px]">
          {title}
        </h1>
        {subtitle && <p className="text-studio-muted text-[13px] leading-[1.7]">{subtitle}</p>}
      </div>
      {action && <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{action}</div>}
    </header>
  );
}

/**
 * The studio's card: a white surface with a hairline and a 15px corner, flat. Give it a `title`
 * and it draws the heading row (an `<h2>`), with `aside` at the far end of that row (a count, a
 * period switch, a "manage" link). Everything else is yours.
 *
 * `flush` drops the padding for content that runs edge to edge (a table).
 */
export function StudioPanel({
  title,
  aside,
  children,
  flush = false,
  className,
  ...props
}: {
  title?: string;
  aside?: ReactNode;
  children: ReactNode;
  flush?: boolean;
  className?: string;
  id?: string;
  "data-testid"?: string;
  "aria-busy"?: boolean;
}) {
  return (
    <section
      className={cn(
        "bg-studio-surface border-studio-rule rounded-studio min-w-0 border",
        !flush && "p-4 md:p-6",
        className,
      )}
      {...props}
    >
      {(title !== undefined || aside) && (
        <div className={cn("flex items-center justify-between gap-3", flush ? "px-4 pt-4 md:px-6 md:pt-6" : "", "mb-3")}>
          {title !== undefined && <StudioHeading>{title}</StudioHeading>}
          {aside && <div className="flex shrink-0 items-center gap-2">{aside}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

/** A card's or a section's heading (`<h2>`), in the heading face. */
export function StudioHeading({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <h2 className={cn("font-studio text-studio-ink min-w-0 text-[17px] leading-[1.6] font-[650] [overflow-wrap:anywhere] md:text-[18px]", className)}>
      {children}
    </h2>
  );
}
