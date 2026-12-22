"use client";

import { Check, Copy, ExternalLink, Link2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

/**
 * The public address of a published course: readable, one press to copy, one to open.
 *
 * The address is the server's (`public_url` on a course, `setup.share.url` on the dashboard; both
 * built by App\Support\LmsSite). Nothing here composes a URL. The one thing done to it: where the
 * site has no real origin yet the server sends an in-app path, and a path pasted into a chat goes
 * nowhere, so it is copied with this panel's origin in front.
 */

/** The address as it works outside the panel: a path gets the current origin, a URL is left alone. */
export function shareableUrl(url: string): string {
  if (url.startsWith("/") && typeof window !== "undefined") {
    return `${window.location.origin}${url}`;
  }
  return url;
}

/** Copy an address, and say so for a moment. */
export function useCopyLink(url: string | null): { copied: boolean; copy: () => void } {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );

  const copy = useCallback(() => {
    if (url === null) return;
    void navigator.clipboard?.writeText(shareableUrl(url));
    setCopied(true);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1800);
  }, [url]);

  return { copied, copy };
}

const iconButton =
  "text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring/60 flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors outline-none focus-visible:ring-2";

export function CourseLink({
  url,
  compact = false,
  className,
}: {
  url: string;
  /** Only the two buttons, for a row with no room for the address. */
  compact?: boolean;
  className?: string;
}) {
  const t = useTranslations("courses.link");
  const { copied, copy } = useCopyLink(url);
  const full = shareableUrl(url);

  const buttons = (
    <>
      <button
        type="button"
        onClick={copy}
        aria-label={copied ? t("copied") : t("copy")}
        title={copied ? t("copied") : t("copy")}
        className={cn(iconButton, copied && "text-emerald-600 dark:text-emerald-400")}
      >
        {copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
      </button>
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        aria-label={t("open")}
        title={t("open")}
        // In a one-line row on a phone there is room for one button: copying is the one kept.
        className={cn(iconButton, compact && "hidden sm:flex")}
      >
        <ExternalLink className="size-4" aria-hidden />
      </a>
    </>
  );

  if (compact) {
    return (
      <span data-testid="course-link" className={cn("inline-flex shrink-0 items-center", className)}>
        {buttons}
      </span>
    );
  }

  return (
    <div
      data-testid="course-link"
      className={cn(
        "bg-muted/40 ring-border/70 flex min-w-0 items-center gap-1 rounded-xl py-0.5 ps-2.5 pe-0.5 ring-1",
        className,
      )}
    >
      <Link2 className="text-muted-foreground size-3.5 shrink-0" aria-hidden />
      {/* An address reads left to right whatever the page's direction. */}
      <span dir="ltr" title={full} className="min-w-0 flex-1 truncate text-start text-xs font-medium">
        {full.replace(/^https?:\/\//, "")}
      </span>
      {buttons}
    </div>
  );
}
