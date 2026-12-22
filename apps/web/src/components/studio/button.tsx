import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ButtonHTMLAttributes, ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The studio's buttons. Five kinds, in order of weight:
 *
 *  - `primary`  the one action a screen is for (create, save, approve). One per view.
 *  - `outline`  a real action that is not the main one.
 *  - `soft`     a way onward that belongs to a card ("all orders").
 *  - `quiet`    the least: cancel, back, a link among text.
 *  - `danger`   an action that takes something away (reject, delete).
 *
 * With `href` it renders a link (an in-app `next/link`, or a plain anchor in a new tab with
 * `external`), otherwise a `<button type="button">`. Hit targets are 40px or more at every size.
 */
export type StudioButtonKind = "primary" | "outline" | "soft" | "quiet" | "danger";

const KIND: Record<StudioButtonKind, string> = {
  primary:
    "bg-studio-blue text-studio-on-blue border-transparent hover:bg-studio-blue-strong aria-disabled:bg-studio-subtle disabled:bg-studio-subtle",
  outline:
    "bg-studio-surface text-studio-ink border-studio-rule-strong hover:bg-studio-sunken hover:text-studio-blue-ink",
  soft: "bg-studio-tint text-studio-blue-ink border-transparent hover:bg-studio-tint-strong",
  quiet: "bg-transparent text-studio-subtle border-transparent hover:bg-studio-sunken hover:text-studio-blue-ink",
  danger: "bg-studio-surface text-studio-bad border-studio-rule-strong hover:bg-studio-bad-tint",
};

const SIZE = {
  /** 44px: the page's main action. */
  lg: "min-h-11 px-[19px] text-sm",
  /** 41px: the default. */
  md: "min-h-[41px] px-4 text-sm",
  /** 40px, tighter: inside a toolbar or a row. */
  sm: "min-h-10 px-3 text-[13px]",
} as const;

interface Common {
  kind?: StudioButtonKind;
  size?: keyof typeof SIZE;
  /** Drawn before the label. Decorative: the label names the button. */
  icon?: LucideIcon;
  /** Stretch to the container's width (a card's footer action, a phone's main action). */
  block?: boolean;
  className?: string;
  children: ReactNode;
}

type AsButton = Common &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children"> & { href?: undefined };
type AsLink = Common & {
  href: string;
  /** A site outside the panel: opens in a new tab. */
  external?: boolean;
  "aria-label"?: string;
  "data-testid"?: string;
  onClick?: () => void;
};

export function studioButtonClass({
  kind = "outline",
  size = "md",
  block = false,
  className,
}: Pick<Common, "kind" | "size" | "block" | "className">): string {
  return cn(
    "studio-focus studio-press inline-flex shrink-0 items-center justify-center gap-[9px] rounded-studio-control border font-bold",
    "disabled:cursor-default disabled:opacity-60 aria-disabled:cursor-default aria-disabled:opacity-60",
    "[&_svg]:size-[18px] [&_svg]:shrink-0",
    KIND[kind],
    SIZE[size],
    block && "w-full",
    className,
  );
}

export function StudioButton(props: AsButton | AsLink) {
  const { kind, size, icon: Icon, block, className, children, ...rest } = props;
  const classes = studioButtonClass({ kind, size, block, className });
  const body = (
    <>
      {Icon && <Icon aria-hidden strokeWidth={1.85} />}
      {children}
    </>
  );

  if (rest.href !== undefined) {
    const { href, external, ...link } = rest as AsLink;
    return external ? (
      <a href={href} target="_blank" rel="noreferrer" className={classes} {...link}>
        {body}
      </a>
    ) : (
      <Link href={href} className={classes} {...link}>
        {body}
      </Link>
    );
  }

  return (
    <button type="button" className={classes} {...(rest as AsButton)}>
      {body}
    </button>
  );
}

/**
 * A button that is only an icon. `label` is required: it is the accessible name and the tooltip.
 * 40px square, so it is a fair target on a phone.
 */
export function StudioIconButton({
  icon: Icon,
  label,
  className,
  ...props
}: {
  icon: LucideIcon;
  label: string;
  className?: string;
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, "className" | "children" | "aria-label">) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      className={cn(
        "studio-focus studio-press text-studio-subtle hover:bg-studio-sunken hover:text-studio-blue-ink relative inline-flex size-10 shrink-0 items-center justify-center rounded-[9px]",
        className,
      )}
      {...props}
    >
      <Icon className="size-5" aria-hidden strokeWidth={1.85} />
    </button>
  );
}
