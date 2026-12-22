"use client";

import { CheckCircle2, Clock } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useLearn } from "@/components/learn/context";
import { useFormatDuration } from "@/components/learn/course-bits";
import { CourseCover } from "@/components/learn/new/art";
import { LearnButton, LearnChip, LearnSkeleton } from "@/components/learn/new/ui";
import { useCoursePrice, useLevelLabel } from "@/components/learn/storefront";
import type { LearnCourseCard } from "@/lib/learn-api";
import { isRecent } from "@/lib/learn-format";
import { cn } from "@/lib/utils";

/**
 * A course, wherever it is offered: a card in a grid, a row in a list, or the whole band when it is
 * the only one. Every fact is the course's own. There are no ratings on this platform, so there is
 * no star anywhere here.
 */

/** Where a course opens: its page, or the player for someone who already has it. */
function useCourseHref(): (course: Pick<LearnCourseCard, "id" | "slug">) => string {
  const { academy, isEnrolled } = useLearn();
  return (course) => `/learn/${academy}/${isEnrolled(course.id) ? "watch" : "c"}/${course.slug}`;
}

/**
 * The price, "free", or that it is not on sale. The server's verdict comes first: a price beside a
 * course nobody can get right now looks like something to buy.
 */
export function LearnPrice({
  course,
  className,
}: {
  course: Pick<LearnCourseCard, "available" | "is_free" | "price_minor" | "currency">;
  className?: string;
}) {
  const t = useTranslations("learn");
  const price = useCoursePrice();

  if (course.available === false) {
    return <span className="text-learn-muted text-[0.9375rem]">{t("catalog.notOnSale")}</span>;
  }
  return (
    <bdi
      className={cn(
        "font-learn text-lg font-bold whitespace-nowrap",
        course.is_free ? "text-learn-ok" : "text-learn-ink",
        className,
      )}
    >
      {course.is_free ? t("catalog.free") : price(course)}
    </bdi>
  );
}

/** What sits on a cover: its state at the top, its length at the bottom. */
function CoverChips({ course, enrolled }: { course: LearnCourseCard; enrolled: boolean }) {
  const t = useTranslations("learn");
  const duration = useFormatDuration()(course.duration_seconds);

  return (
    <>
      {enrolled ? (
        <LearnChip tone="onPhoto" icon={CheckCircle2} className="absolute start-3 top-3">
          {t("catalog.enrolled")}
        </LearnChip>
      ) : (
        isRecent(course.published_at) && (
          <LearnChip tone="onPhoto" className="absolute start-3 top-3">
            {t("catalog.new")}
          </LearnChip>
        )
      )}
      {duration && (
        <LearnChip tone="onPhoto" icon={Clock} className="absolute start-3 bottom-3">
          {duration}
        </LearnChip>
      )}
    </>
  );
}

/** "12 lessons · Design · Beginner": what it is, on one line of small text. */
function CourseFacts({ course, className }: { course: LearnCourseCard; className?: string }) {
  const t = useTranslations("learn");
  const level = useLevelLabel()(course.level);
  const facts = [
    t("catalog.lessons", { count: course.lesson_count }),
    course.category?.trim(),
    level,
    // Below five it undersells the course and says nothing about it.
    (course.learner_count ?? 0) >= 5 && t("catalog.students", { count: course.learner_count ?? 0 }),
  ].filter((fact): fact is string => Boolean(fact));

  return (
    <p className={cn("text-learn-muted text-[0.9375rem] leading-relaxed break-words", className)}>
      {facts.map((fact, i) => (
        <span key={fact}>
          {i > 0 && <span aria-hidden> · </span>}
          <bdi>{fact}</bdi>
        </span>
      ))}
    </p>
  );
}

const cover = "transition-transform duration-500 group-hover:scale-[1.03]";

export function LearnCourseCard({
  course,
  progress,
}: {
  course: LearnCourseCard;
  /** 0 to 100, where the caller knows how far the learner got. */
  progress?: number;
}) {
  const t = useTranslations("learn");
  const { isEnrolled } = useLearn();
  const enrolled = isEnrolled(course.id);

  return (
    <Link
      href={useCourseHref()(course)}
      className="learn-focus rounded-learn group flex h-full min-w-0 flex-col"
    >
      <span className="rounded-learn relative block aspect-[16/10] overflow-hidden">
        <CourseCover course={course} className={cover} />
        <CoverChips course={course} enrolled={enrolled} />
      </span>
      <h3
        dir="auto"
        className="group-hover:text-learn-accent mt-4 line-clamp-3 text-lg leading-[1.5] font-bold break-words transition-colors"
      >
        {course.title}
      </h3>
      <CourseFacts course={course} className="mt-1" />
      {progress !== undefined && <LearnProgress value={progress} className="mt-3" />}
      <span className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-1 pt-2.5">
        {enrolled ? (
          <span className="text-learn-accent font-bold">{t("course.continue")}</span>
        ) : (
          <>
            <LearnPrice course={course} />
            {(course.preview_count ?? 0) > 0 && !course.is_free && (
              <span className="text-learn-muted text-sm">
                {t("course.previewCount", { count: course.preview_count ?? 0 })}
              </span>
            )}
          </>
        )}
      </span>
    </Link>
  );
}

/** The catalogue's list view: twenty titles read faster down a list than across a grid. */
export function LearnCourseRow({ course }: { course: LearnCourseCard }) {
  const { isEnrolled } = useLearn();
  const enrolled = isEnrolled(course.id);

  return (
    <Link
      href={useCourseHref()(course)}
      className="learn-focus group border-learn-rule flex min-w-0 items-start gap-4 border-b py-5 sm:items-center sm:gap-6"
    >
      <span className="relative block aspect-[16/10] w-28 shrink-0 overflow-hidden rounded-xl sm:w-48">
        <CourseCover course={course} className={cover} />
      </span>
      <div className="min-w-0 flex-1">
        <h3
          dir="auto"
          className="group-hover:text-learn-accent leading-[1.55] font-bold break-words transition-colors sm:text-lg"
        >
          {course.title}
        </h3>
        {course.subtitle && (
          <span
            dir="auto"
            className="text-learn-muted mt-1 line-clamp-2 hidden leading-relaxed break-words sm:block"
          >
            {course.subtitle}
          </span>
        )}
        <CourseFacts course={course} className="mt-1" />
        <RowEnd course={course} enrolled={enrolled} className="mt-1.5 sm:hidden" />
      </div>
      <RowEnd course={course} enrolled={enrolled} className="hidden shrink-0 sm:block" />
    </Link>
  );
}

function RowEnd({
  course,
  enrolled,
  className,
}: {
  course: LearnCourseCard;
  enrolled: boolean;
  className: string;
}) {
  const t = useTranslations("learn");
  return (
    <div className={className}>
      {enrolled ? (
        <span className="text-learn-accent font-bold">{t("course.continue")}</span>
      ) : (
        <LearnPrice course={course} />
      )}
    </div>
  );
}

/** The only course on the site, with the width of the page to itself. */
export function LearnCourseSpotlight({ course }: { course: LearnCourseCard }) {
  const t = useTranslations("learn");
  const { isEnrolled } = useLearn();
  const enrolled = isEnrolled(course.id);
  const href = useCourseHref()(course);

  return (
    <article className="grid grid-cols-1 items-center gap-6 lg:grid-cols-[1.25fr_1fr] lg:gap-14">
      {/* The title below is the link that is read out; this is the same one, for a finger. */}
      <Link
        href={href}
        tabIndex={-1}
        aria-hidden
        className="rounded-learn group relative block aspect-[16/10] overflow-hidden"
      >
        <CourseCover course={course} className={cover} />
        <CoverChips course={course} enrolled={enrolled} />
      </Link>
      <div className="min-w-0">
        <h3
          dir="auto"
          className="text-2xl leading-[1.45] font-bold break-words text-balance sm:text-[2rem]"
        >
          <Link href={href} className="learn-focus hover:text-learn-accent rounded">
            {course.title}
          </Link>
        </h3>
        {course.subtitle && (
          <p
            dir="auto"
            className="text-learn-muted mt-2 text-[1.0625rem] leading-[1.85] break-words"
          >
            {course.subtitle}
          </p>
        )}
        <CourseFacts course={course} className="mt-3" />
        <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-4">
          {!enrolled && <LearnPrice course={course} className="text-2xl" />}
          <LearnButton href={href} arrow>
            {enrolled ? t("course.continue") : t("catalog.view")}
          </LearnButton>
        </div>
      </div>
    </article>
  );
}

/** One course fills the band, two share it, three or more make a grid. */
export function LearnCourseGrid({
  courses,
  className,
}: {
  courses: LearnCourseCard[];
  className?: string;
}) {
  return (
    <ul
      className={cn(
        "grid grid-cols-1 gap-x-7 gap-y-10 sm:grid-cols-2",
        courses.length !== 2 && "lg:grid-cols-3",
        className,
      )}
    >
      {courses.map((course) => (
        <li key={course.id} className="min-w-0">
          <LearnCourseCard course={course} />
        </li>
      ))}
    </ul>
  );
}

export function LearnCourseList({ courses }: { courses: LearnCourseCard[] }) {
  return (
    <ul className="border-learn-rule border-t">
      {courses.map((course) => (
        <li key={course.id}>
          <LearnCourseRow course={course} />
        </li>
      ))}
    </ul>
  );
}

/** Holds the grid's shape while the courses arrive. */
export function LearnCourseSkeletons({
  count = 3,
  className,
}: {
  count?: number;
  className?: string;
}) {
  return (
    <div
      aria-hidden
      className={cn(
        "grid grid-cols-1 gap-x-7 gap-y-10 sm:grid-cols-2",
        count !== 2 && "lg:grid-cols-3",
        className,
      )}
    >
      {Array.from({ length: count }, (_, i) => (
        <div key={i}>
          <LearnSkeleton className="aspect-[16/10] w-full" />
          <LearnSkeleton className="mt-4 h-6 w-4/5" />
          <LearnSkeleton className="mt-2.5 h-4 w-1/2" />
          <LearnSkeleton className="mt-4 h-6 w-24" />
        </div>
      ))}
    </div>
  );
}

/** How far the learner got, with the words beside the bar. */
export function LearnProgress({ value, className }: { value: number; className?: string }) {
  const t = useTranslations("learn");
  const pct = Math.max(0, Math.min(100, Math.round(value)));
  return (
    <span className={cn("flex items-center gap-3", className)}>
      <span aria-hidden className="bg-learn-tint-strong h-1.5 flex-1 overflow-hidden rounded-full">
        <span
          className="bg-learn-accent block h-full rounded-full transition-[width] duration-500"
          style={{ width: `${pct}%` }}
        />
      </span>
      <span className="text-learn-muted shrink-0 text-sm">{t("me.percentComplete", { pct })}</span>
    </span>
  );
}
