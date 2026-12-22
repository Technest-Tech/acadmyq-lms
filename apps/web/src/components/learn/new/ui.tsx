"use client";

import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Info,
  Loader2,
  RotateCw,
  Search,
  X,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * The new look's primitives. See ./README.md for what each is for. They read no data and know no
 * rule: a page asks a shared hook what is true and draws the answer with these.
 */

// ── layout ────────────────────────────────────────────────────────────────────

/** The page's width and its side margins. Every band of the site puts its content in one. */
export function LearnContainer({
  className,
  id,
  children,
}: {
  className?: string;
  id?: string;
  children: ReactNode;
}) {
  return (
    <div id={id} className={cn("mx-auto w-full max-w-[80rem] px-5 sm:px-8", className)}>
      {children}
    </div>
  );
}

/**
 * One band of a page. `ground` sets it apart from its neighbours; most bands are `plain`, and two
 * tinted ones never sit side by side.
 */
export function LearnSection({
  id,
  ground = "plain",
  className,
  children,
}: {
  id?: string;
  ground?: "plain" | "tint" | "sunken";
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      id={id}
      className={cn(
        "scroll-mt-20 py-12 sm:py-16 lg:py-20",
        ground === "tint" && "bg-learn-tint",
        ground === "sunken" && "bg-learn-sunken",
      )}
    >
      <LearnContainer className={className}>{children}</LearnContainer>
    </section>
  );
}

/** A band's title at the start edge, with an optional line under it and a way onward at the end. */
export function LearnHeading({
  title,
  hint,
  action,
  className,
}: {
  title: string;
  hint?: string;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "mb-7 flex flex-wrap items-end justify-between gap-x-8 gap-y-3 sm:mb-9",
        className,
      )}
    >
      <div className="min-w-0 max-w-2xl">
        <h2
          dir="auto"
          className="text-[1.625rem] leading-[1.4] font-bold break-words text-balance sm:text-[2rem]"
        >
          {title}
        </h2>
        {hint && (
          <p dir="auto" className="text-learn-muted mt-1.5 leading-relaxed">
            {hint}
          </p>
        )}
      </div>
      {action}
    </div>
  );
}

/** What every page but the home and the course page opens with: a tinted band and the title. */
export function LearnPageHeader({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children?: ReactNode;
}) {
  return (
    <section className="bg-learn-tint">
      <LearnContainer className="py-10 sm:py-14">
        <h1
          dir="auto"
          className="max-w-3xl text-[2rem] leading-[1.35] font-bold break-words text-balance sm:text-[2.75rem]"
        >
          {title}
        </h1>
        {hint && (
          <p
            dir="auto"
            className="text-learn-muted mt-2 max-w-2xl leading-relaxed sm:mt-3 sm:text-lg"
          >
            {hint}
          </p>
        )}
        {children}
      </LearnContainer>
    </section>
  );
}

// ── buttons ───────────────────────────────────────────────────────────────────

/**
 *  - `solid`    the one thing this view is for. One per view.
 *  - `outline`  a real action beside it.
 *  - `soft`     the same weight as outline, inside a card.
 *  - `quiet`    a way onward among text.
 *  - `onBrand`  the button on a brand-coloured panel.
 *  - `onPhoto`  the second button over a darkened photo.
 */
export type LearnButtonKind = "solid" | "outline" | "soft" | "quiet" | "onBrand" | "onPhoto";

const KIND: Record<LearnButtonKind, string> = {
  solid:
    "bg-learn-brand text-learn-on-brand border-learn-brand-edge hover:bg-learn-brand-strong font-bold",
  outline:
    "bg-learn-ground text-learn-ink border-learn-rule-strong hover:border-learn-accent hover:text-learn-accent font-bold",
  soft: "bg-learn-tint text-learn-accent border-transparent hover:bg-learn-tint-strong font-bold",
  quiet: "text-learn-accent border-transparent hover:bg-learn-tint font-bold",
  onBrand: "bg-learn-on-brand text-learn-brand border-transparent font-bold hover:opacity-90",
  onPhoto: "border-white/60 bg-black/25 text-white hover:bg-black/45 font-bold",
};

const SIZE = {
  /** 52px: a page's main action. */
  lg: "min-h-13 px-6 text-base",
  /** 44px: inside a card, a toolbar, the header. */
  md: "min-h-11 px-4.5 text-[0.9375rem]",
} as const;

export interface LearnButtonProps {
  href?: string;
  onClick?: () => void;
  kind?: LearnButtonKind;
  size?: keyof typeof SIZE;
  icon?: LucideIcon;
  /** The arrow that says "this takes you somewhere". It follows the reading direction. */
  arrow?: boolean;
  className?: string;
  disabled?: boolean;
  /** The action is running: disabled, with a spinner in place of the icon. */
  loading?: boolean;
  type?: "button" | "submit";
  children: ReactNode;
}

export function learnButtonClass({
  kind = "solid",
  size = "lg",
  className,
}: Pick<LearnButtonProps, "kind" | "size" | "className"> = {}): string {
  return cn(
    "learn-focus learn-press rounded-learn-control inline-flex items-center justify-center gap-2.5 border py-2 text-center leading-snug",
    "disabled:pointer-events-none disabled:opacity-60 [&_svg]:size-[1.125rem] [&_svg]:shrink-0",
    KIND[kind],
    SIZE[size],
    className,
  );
}

/** With `href` a link (a new tab when it leaves the site), otherwise a button. */
export function LearnButton({
  href,
  onClick,
  kind,
  size,
  icon: Icon,
  arrow = false,
  className,
  disabled,
  loading,
  type = "button",
  children,
  ...rest
}: LearnButtonProps & Pick<ComponentProps<"button">, "aria-label">) {
  const inert = disabled === true || loading === true;
  const classes = learnButtonClass({ kind, size, className });
  const body = (
    <>
      {loading === true ? (
        <Loader2 className="animate-spin" aria-hidden />
      ) : (
        Icon && <Icon aria-hidden />
      )}
      {children}
      {arrow && <ArrowRight className="rtl:rotate-180" aria-hidden />}
    </>
  );

  if (href && !inert) {
    return href.startsWith("http") ? (
      <a href={href} target="_blank" rel="noopener noreferrer" className={classes} {...rest}>
        {body}
      </a>
    ) : (
      <Link href={href} className={classes} {...rest}>
        {body}
      </Link>
    );
  }
  return (
    <button type={type} onClick={onClick} disabled={inert} className={classes} {...rest}>
      {body}
    </button>
  );
}

/** "View all" and its like: a text link with a 40px target and the arrow. */
export function LearnMoreLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="learn-focus learn-press text-learn-accent group inline-flex min-h-10 items-center gap-2 rounded font-bold"
    >
      {children}
      <ArrowRight
        className="size-[1.125rem] shrink-0 transition-transform group-hover:translate-x-1 rtl:rotate-180 rtl:group-hover:-translate-x-1"
        aria-hidden
      />
    </Link>
  );
}

// ── small pieces ──────────────────────────────────────────────────────────────

/** A short fact about a thing: its level, its topic, "free preview". Never a button. */
export function LearnChip({
  tone = "neutral",
  icon: Icon,
  className,
  children,
}: {
  tone?: "neutral" | "accent" | "ok" | "bad" | "onPhoto";
  icon?: LucideIcon;
  className?: string;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[0.8125rem] leading-snug font-bold",
        tone === "neutral" && "bg-learn-sunken text-learn-muted",
        tone === "accent" && "bg-learn-tint text-learn-accent",
        tone === "ok" && "bg-learn-ok-tint text-learn-ok",
        tone === "bad" && "bg-learn-bad-tint text-learn-bad",
        // On a cover: its own white ground, so it reads whatever the picture is.
        tone === "onPhoto" && "bg-learn-ground text-learn-ink",
        className,
      )}
    >
      {Icon && <Icon className="size-3.5 shrink-0" aria-hidden />}
      {children}
    </span>
  );
}

/** A line that explains a state, beside or under what it is about. */
export function LearnNote({
  tone = "info",
  className,
  children,
}: {
  tone?: "info" | "ok" | "bad";
  className?: string;
  children: ReactNode;
}) {
  const Icon = tone === "ok" ? CheckCircle2 : tone === "bad" ? AlertCircle : Info;
  return (
    <p
      role={tone === "bad" ? "alert" : undefined}
      className={cn(
        "rounded-learn-control flex items-start gap-2.5 px-4 py-3 text-sm leading-relaxed",
        tone === "info" && "bg-learn-tint text-learn-ink",
        tone === "ok" && "bg-learn-ok-tint text-learn-ok",
        tone === "bad" && "bg-learn-bad-tint text-learn-bad",
        className,
      )}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** Nothing here, and what can be done about it. */
export function LearnEmpty({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children?: ReactNode;
}) {
  return (
    <div className="bg-learn-sunken rounded-learn px-6 py-14 text-center sm:py-20">
      <p className="font-learn text-lg font-bold">{title}</p>
      {hint && (
        <p className="text-learn-muted mx-auto mt-2 max-w-md text-[0.9375rem] leading-relaxed">
          {hint}
        </p>
      )}
      {children && (
        <div className="mt-6 flex flex-col items-center justify-center gap-3 sm:flex-row">
          {children}
        </div>
      )}
    </div>
  );
}

/**
 * It did not load: say so in the site's words and offer the one thing that helps. `message` is for
 * a page that knows why (learn-errors.ts); `children` for a second way onward.
 */
export function LearnFailed({
  onRetry,
  message,
  children,
}: {
  onRetry: () => void;
  message?: string;
  children?: ReactNode;
}) {
  const t = useTranslations("learn");
  return (
    <div role="alert">
      <LearnEmpty
        title={message ?? t("new.loadFailed")}
        hint={message === undefined ? t("new.loadFailedHint") : undefined}
      >
        <LearnButton kind="outline" size="md" icon={RotateCw} onClick={onRetry}>
          {t("new.retry")}
        </LearnButton>
        {children}
      </LearnEmpty>
    </div>
  );
}

/** A grey bar that holds the place of a line of text while it loads. Decorative. */
export function LearnSkeleton({ className }: { className?: string }) {
  return (
    <span
      aria-hidden
      className={cn("bg-learn-sunken rounded-learn-control block animate-pulse", className)}
    />
  );
}

// ── fields ────────────────────────────────────────────────────────────────────

/** An input, a select. The label above it is not optional. */
export const learnFieldClass =
  "border-learn-rule-strong bg-learn-ground text-learn-ink placeholder:text-learn-muted rounded-learn-control learn-focus h-12 w-full border px-4 text-[0.9375rem] transition-colors hover:border-learn-accent focus-visible:border-learn-accent disabled:opacity-60";

/** The search of a list, under its page title. `label` is also what an empty one reads. */
export function LearnSearchField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (v: string) => void;
}) {
  const t = useTranslations("learn");
  return (
    <div className="relative mt-6 max-w-2xl">
      <Search
        className="text-learn-muted pointer-events-none absolute start-4.5 top-1/2 size-5 -translate-y-1/2"
        aria-hidden
      />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        dir="auto"
        placeholder={label}
        aria-label={label}
        className={cn(learnFieldClass, "h-14 ps-13 pe-13 text-base")}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label={t("catalog.clearSearch")}
          className="learn-focus text-learn-muted hover:text-learn-ink absolute end-2 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-lg"
        >
          <X className="size-5" aria-hidden />
        </button>
      )}
    </div>
  );
}

/** One answer of a filter: pressed or not. */
export function LearnChoice({
  on,
  onPick,
  children,
}: {
  on: boolean;
  onPick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onPick}
      className={cn(
        "learn-focus learn-press min-h-10 rounded-full border px-4 py-1.5 text-[0.9375rem] font-bold",
        on
          ? "border-learn-accent bg-learn-tint text-learn-accent"
          : "border-learn-rule-strong hover:border-learn-accent hover:text-learn-accent",
      )}
    >
      {children}
    </button>
  );
}
