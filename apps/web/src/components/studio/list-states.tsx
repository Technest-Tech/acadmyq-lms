"use client";

import { SearchX, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { StudioButton } from "./button";
import { StudioEmpty, StudioNote, StudioSkeleton } from "./feedback";

/** What a list shows when it is not showing rows. Put them inside the list's own `flush` panel. */

/** The rows did not come: what failed, and one press to ask again. */
export function StudioListFailed({
  children,
  onRetry,
  ...props
}: {
  children: ReactNode;
  onRetry: () => void;
  "data-testid"?: string;
}) {
  const t = useTranslations("studio.overview.sales");
  return (
    <div className="p-4 md:p-6">
      <StudioNote
        tone="bad"
        action={
          <StudioButton size="sm" onClick={onRetry}>
            {t("retry")}
          </StudioButton>
        }
        {...props}
      >
        {children}
      </StudioNote>
    </div>
  );
}

export function StudioListLoading(props: { "data-testid"?: string }) {
  return (
    <div className="grid grid-cols-1 gap-3 p-4 md:p-6" {...props}>
      <StudioSkeleton className="h-14 w-full" />
      <StudioSkeleton className="h-14 w-full" />
      <StudioSkeleton className="h-14 w-full" />
    </div>
  );
}

/** A search or a tab with nothing in it: the list itself is not empty, so the way out is all of it. */
export function StudioNoMatch({
  icon,
  searching,
  emptyTab,
  onShowAll,
}: {
  icon: LucideIcon;
  searching: boolean;
  /** Said when only a tab is chosen ("No drafts now"). */
  emptyTab: string;
  onShowAll: () => void;
}) {
  const t = useTranslations("studio.tools");
  return (
    <StudioEmpty
      icon={searching ? SearchX : icon}
      title={searching ? t("noMatch") : emptyTab}
      hint={searching ? t("noMatchHint") : undefined}
      action={<StudioButton onClick={onShowAll}>{t("showAll")}</StudioButton>}
    />
  );
}

/** One named fact on a phone's card. Put it in a `<dl>`. */
export function StudioFact({
  label,
  children,
  className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0", className)}>
      <dt className="text-studio-muted">{label}</dt>
      <dd className="text-studio-ink font-bold [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

/** The padding of a cell in a table of five or more columns: the ends line up with the panel's own. */
export const STUDIO_CELL = "md:px-3 md:first:ps-6 md:last:pe-6";
