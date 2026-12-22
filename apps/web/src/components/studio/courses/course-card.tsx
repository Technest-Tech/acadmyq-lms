"use client";

import { Archive, Check, CirclePlay, Copy, Ellipsis, ExternalLink, Pencil, RotateCcw, Rocket, Trash2, Undo2, Users } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useCopyLink } from "@/components/courses/course-link";
import type { StatusChangedKey } from "@/components/courses/use-courses-list";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { CourseRow, CourseStatus } from "@/lib/api";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { StudioButton, StudioIconButton } from "../button";
import { CourseStatusChip } from "./course-status";
import { CoverArt } from "./cover-art";

/** The blockers this screen has words for; the server may learn a new one before we do. */
const BLOCKERS = ["NO_LESSONS", "NO_READY_LESSON", "NO_PAYMENT_ROUTE"] as const;

/**
 * One course in the library: its cover with the status on it, the name, what is in it and who has
 * it, the price, and the two things done most (copy its link, edit). Everything else is in the menu.
 * `list` lays the same card on its side.
 */
export function CourseCard({
  course,
  canManage,
  list = false,
  onStatus,
  onDelete,
}: {
  course: CourseRow;
  canManage: boolean;
  list?: boolean;
  onStatus: (status: CourseStatus, successKey: StatusChangedKey) => void;
  onDelete: () => void;
}) {
  const t = useTranslations("courses");
  const tStudio = useTranslations("studio.courses");
  const tLearners = useTranslations("studio.overview.catalogue");
  const locale = useLocale();
  const href = `/lms/courses/${course.id}`;
  const url = course.status === "PUBLISHED" ? (course.public_url ?? null) : null;
  const { copied, copy } = useCopyLink(url);
  const blocker = course.status === "PUBLISHED" ? BLOCKERS.find((b) => b === course.sale_blocker) : undefined;

  return (
    <article
      data-testid="course-card"
      className={cn(
        "group/card bg-studio-surface border-studio-rule rounded-studio hover:border-studio-rule-strong flex min-w-0 flex-col overflow-hidden border transition-colors",
        list && "sm:flex-row sm:items-center sm:p-3",
      )}
    >
      {/* The same destination as the title: out of the tab order, so the card is one stop, not two. */}
      <Link
        href={href}
        tabIndex={-1}
        aria-hidden
        className={cn(
          "bg-studio-sunken relative block aspect-[2.12] w-full shrink-0 overflow-hidden",
          list && "sm:w-40 sm:rounded-[10px] xl:w-48",
        )}
      >
        <CoverArt
          url={course.cover_image_path}
          className="transition-transform duration-500 ease-studio group-hover/card:scale-[1.045]"
        />
        {!list && <CourseStatusChip course={course} className="bg-studio-surface absolute start-3 top-3" />}
      </Link>

      <div
        className={cn(
          "flex min-w-0 flex-1 flex-col px-[17px] pt-3.5 pb-3",
          list && "gap-x-6 sm:flex-row sm:flex-wrap sm:items-center sm:py-0 sm:pe-2",
        )}
      >
        <div className={cn("min-w-0 flex-1", list && "sm:basis-52")}>
          <div className="flex items-start gap-1.5">
            <h3 className="min-w-0 flex-1 text-base leading-[1.7] font-extrabold">
              <Link
                href={href}
                title={course.title}
                className="studio-focus text-studio-ink hover:text-studio-blue line-clamp-2 rounded-[4px] [overflow-wrap:anywhere]"
              >
                {course.title}
              </Link>
            </h3>
            {!list && (
              <CourseMenu course={course} url={url} canManage={canManage} onStatus={onStatus} onDelete={onDelete} className="-me-2.5 -mt-1.5" />
            )}
          </div>
          {list && <CourseStatusChip course={course} className="mt-1" />}
          <p className="text-studio-muted mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px]">
            <span className="inline-flex items-center gap-1.5">
              <CirclePlay className="size-4" aria-hidden strokeWidth={1.8} />
              {t("lessonCount", { count: course.lesson_count })}
            </span>
            {course.learner_count !== undefined && (
              <>
                <span className="bg-studio-faint size-[3px] rounded-full" aria-hidden />
                <span className="inline-flex items-center gap-1.5">
                  <Users className="size-4" aria-hidden strokeWidth={1.8} />
                  {tLearners("learners", { count: course.learner_count })}
                </span>
              </>
            )}
          </p>
          {blocker !== undefined && (
            <p data-testid="course-blocker" className="text-studio-wait mt-2 text-[13px] leading-[1.7] font-bold">
              {tStudio(`blocked.${blocker}`)}
            </p>
          )}
        </div>

        <div
          className={cn(
            "border-studio-rule mt-3.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 border-t pt-2.5",
            list && "sm:mt-0 sm:border-0 sm:pt-0",
          )}
        >
          <strong className="text-studio-ink text-[15px] whitespace-nowrap" data-testid="course-price">
            {course.is_free
              ? t("price.free")
              : formatMoney({ amount: course.price_minor, currency: course.currency }, locale, { trimZeroDecimals: true })}
          </strong>
          <span className="flex items-center gap-1">
            {url !== null && (
              <StudioIconButton
                icon={copied ? Check : Copy}
                label={copied ? t("link.copied") : t("link.copy")}
                onClick={copy}
                className={cn(copied && "text-studio-ok hover:text-studio-ok")}
              />
            )}
            <StudioButton kind="soft" size="sm" icon={canManage ? Pencil : undefined} href={href} aria-label={tStudio(canManage ? "editNamed" : "openNamed", { title: course.title })}>
              {canManage ? tStudio("edit") : t("openEditor")}
            </StudioButton>
            {list && <CourseMenu course={course} url={url} canManage={canManage} onStatus={onStatus} onDelete={onDelete} />}
          </span>
        </div>
      </div>
      {/* A copied link is said, not only drawn. */}
      <span role="status" className="sr-only">
        {copied ? t("link.copied") : ""}
      </span>
    </article>
  );
}

/** The rest of what can be done to a course: exactly the moves its status allows, then delete. */
function CourseMenu({
  course,
  url,
  canManage,
  onStatus,
  onDelete,
  className,
}: {
  course: CourseRow;
  url: string | null;
  canManage: boolean;
  onStatus: (status: CourseStatus, successKey: StatusChangedKey) => void;
  onDelete: () => void;
  className?: string;
}) {
  const t = useTranslations("courses");
  const tStudio = useTranslations("studio.courses");
  const router = useRouter();
  if (!canManage && url === null) return null;
  const canPublish = course.lesson_count > 0;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger>
        <StudioIconButton icon={Ellipsis} label={tStudio("menu", { title: course.title })} className={className} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="studio min-w-56 [&_[role=menuitem]]:min-h-10">
        {canManage && (
          <DropdownMenuItem onClick={() => router.push(`/lms/courses/${course.id}`)}>
            <Pencil aria-hidden />
            {tStudio("editCourse")}
          </DropdownMenuItem>
        )}
        {url !== null && (
          <DropdownMenuItem onClick={() => window.open(url, "_blank", "noreferrer")}>
            <ExternalLink aria-hidden />
            {t("link.open")}
          </DropdownMenuItem>
        )}
        {canManage && (
          <>
            <DropdownMenuSeparator />
            {course.status !== "PUBLISHED" ? (
              <DropdownMenuItem disabled={!canPublish} onClick={() => onStatus("PUBLISHED", "alerts.published")} className="data-[disabled]:opacity-60">
                <Rocket aria-hidden />
                {canPublish ? t("editor.publish") : t("editor.publishBlocked")}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onClick={() => onStatus("DRAFT", "alerts.unpublished")}>
                <Undo2 aria-hidden />
                {t("editor.unpublish")}
              </DropdownMenuItem>
            )}
            {course.status !== "ARCHIVED" ? (
              <DropdownMenuItem onClick={() => onStatus("ARCHIVED", "alerts.archived")}>
                <Archive aria-hidden />
                {t("editor.archive")}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem onClick={() => onStatus("DRAFT", "alerts.unpublished")}>
                <RotateCcw aria-hidden />
                {t("editor.restore")}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem destructive onClick={onDelete}>
              <Trash2 aria-hidden />
              {t("delete")}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
