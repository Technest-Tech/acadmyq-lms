"use client";

import { useTranslations } from "next-intl";
import type { CourseRow } from "@/lib/api";
import { StudioChip } from "../feedback";

/**
 * Where a course stands. A published course that nobody can get right now keeps its place, and does
 * not read as a healthy "Published".
 */
export function CourseStatusChip({
  course,
  className,
}: {
  course: Pick<CourseRow, "status" | "sale_blocker">;
  className?: string;
}) {
  const t = useTranslations("courses.status");
  const live = course.status === "PUBLISHED";
  const offSale = live && Boolean(course.sale_blocker);
  return (
    <StudioChip tone={offSale ? "wait" : live ? "ok" : "neutral"} className={className}>
      {offSale ? t("OFF_SALE") : t(course.status)}
    </StudioChip>
  );
}
