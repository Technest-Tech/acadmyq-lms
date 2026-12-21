"use client";

import { useTranslations } from "next-intl";
import { StatusPill, type PillTone } from "@/components/courses/lms-ui";
import type { CourseStatus } from "@/lib/api";

/** Draft is neutral, published is the "live" green, archived is the parked amber. */
const TONES: Record<CourseStatus, PillTone> = {
  DRAFT: "slate",
  PUBLISHED: "emerald",
  ARCHIVED: "amber",
};

/**
 * A small pill for a course's lifecycle status. `offSale` is a published course the server reports
 * as not obtainable right now (no way to pay or unlock it, no lesson left, or no lesson that can be
 * opened yet): still live, so it keeps its place in the list, but it must not read as a healthy
 * "Published".
 */
export function CourseStatusBadge({
  status,
  offSale = false,
  className,
}: {
  status: CourseStatus;
  offSale?: boolean;
  className?: string;
}) {
  const t = useTranslations("courses");
  if (status === "PUBLISHED" && offSale) {
    return (
      <StatusPill tone="amber" className={className}>
        {t("status.OFF_SALE")}
      </StatusPill>
    );
  }
  return (
    <StatusPill tone={TONES[status]} className={className}>
      {t(`status.${status}`)}
    </StatusPill>
  );
}
