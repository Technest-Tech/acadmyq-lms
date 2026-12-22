"use client";

import { BarChart3, CheckCircle2, Clock, Play, PlayCircle, Users } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useLearn } from "@/components/learn/context";
import { useFormatDuration } from "@/components/learn/course-bits";
import { CourseCover } from "@/components/learn/new/art";
import { LearnButton, LearnChip, LearnSkeleton, learnButtonClass } from "@/components/learn/new/ui";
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
 * course nobody can get right now looks like something to buy. A price before the discount stands
 * crossed out beside it.
 */
export function LearnPrice({
  course,
  className,
}: {
  course: Pick<
    LearnCourseCard,
    "available" | "is_free" | "price_minor" | "compare_at_minor" | "currency"
  >;
  className?: string;
}) {
  const t = useTranslations("learn");
  const price = useCoursePrice();
  const before = course.compare_at_minor ?? null;

  if (course.available === false) {
    return <span className="text-learn-muted text-[0.9375rem]">{t("catalog.notOnSale")}</span>;
  }
  const amount = course.is_free ? t("catalog.free") : price(course);
  const tone = course.is_free ? "text-learn-ok" : "text-learn-ink";
  if (before === null) {
    return (
      <bdi className={cn("font-learn text-lg font-bold whitespace-nowrap", tone, className)}>
        {amount}
      </bdi>
    );
  }
  // Sized from this price, whatever size the page gives it.
  return (
    <span className={cn("font-learn text-lg", className)}>
      <bdi className={cn("font-bold whitespace-nowrap", tone)}>{amount}</bdi>{" "}
      <s className="text-learn-muted text-[max(0.65em,0.875rem)] whitespace-nowrap">
        <span className="sr-only">{t("catalog.priceBefore")} </span>
        <bdi>{price({ price_minor: before, currency: course.currency })}</bdi>
      </s>
    </span>
  );
}

/** On a cover: whose it is or that it is new, how long it runs, and what can be watched for free. */
function CoverMarks({ course, enrolled }: { course: LearnCourseCard; enrolled: boolean }) {
  const t = useTranslations("learn");
  const duration = useFormatDuration()(course.duration_seconds);
  const previews = course.preview_count ?? 0;
  const mark =
    "absolute bottom-3 flex items-center gap-1.5 rounded-md bg-black/75 px-2.5 py-1 text-[0.8125rem] leading-snug font-semibold text-white";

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
      {!enrolled && previews > 0 && !course.is_free && (
        <span className={cn(mark, "start-3")}>
          <Play className="size-3 fill-current" aria-hidden />
          {t("course.previewCount", { count: previews })}
        </span>
      )}
      {duration && (
        <span className={cn(mark, "end-3")}>
          <Clock className="size-3.5" aria-hidden />
          <bdi>{duration}</bdi>
        </span>
      )}
    </>
  );
}

/** What it is, each fact with its sign: how many lessons, for whom, and who is already in it. */
function CourseFacts({ course, className }: { course: LearnCourseCard; className?: string }) {
  const t = useTranslations("learn");
  const level = useLevelLabel()(course.level);
  const learners = course.learner_count ?? 0;
  const facts: [LucideIcon, string | null | false][] = [
    [PlayCircle, t("catalog.lessons", { count: course.lesson_count })],
    [BarChart3, level],
    // Below five it undersells the course and says nothing about it.
    [Users, learners >= 5 && t("catalog.students", { count: learners })],
  ];

  return (
    <span
      className={cn(
        "text-learn-muted flex flex-wrap items-center gap-x-4 gap-y-1 text-sm leading-relaxed",
        className,
      )}
    >
      {facts.map(
        ([Icon, fact]) =>
          fact && (
            <span key={fact} className="flex items-center gap-1.5">
              <Icon className="size-4 shrink-0" aria-hidden />
              <bdi>{fact}</bdi>
            </span>
          ),
      )}
    </span>
  );
}

const cover = "transition-transform duration-500 group-hover:scale-[1.03]";

/**
 * `wide`: the cover beside the words and two columns of the grid, from 40rem up. The newest course
 * takes it when that is what fills the last row (LearnCourseGrid).
 */
export function LearnCourseCard({
  course,
  progress,
  wide = false,
}: {
  course: LearnCourseCard;
  /** 0 to 100, where the caller knows how far the learner got. */
  progress?: number;
  wide?: boolean;
}) {
  const t = useTranslations("learn");
  const { isEnrolled } = useLearn();
  const enrolled = isEnrolled(course.id);
  const category = course.category?.trim();

  return (
    <Link
      href={useCourseHref()(course)}
      className={cn(
        "learn-focus group bg-learn-ground border-learn-rule hover:border-learn-rule-strong rounded-learn flex h-full min-w-0 flex-col overflow-hidden border transition-colors",
        wide && "sm:flex-row",
      )}
    >
      <span
        className={cn(
          "bg-learn-sunken relative block aspect-[16/9] shrink-0 overflow-hidden",
          wide && "sm:aspect-auto sm:w-[56%]",
        )}
      >
        <CourseCover course={course} className={cover} />
        <CoverMarks course={course} enrolled={enrolled} />
      </span>

      <div className={cn("flex min-w-0 flex-1 flex-col p-5", wide && "sm:p-7")}>
        {category && (
          <span dir="auto" className="text-learn-accent mb-1 text-sm font-semibold break-words">
            {category}
          </span>
        )}
        <h3
          dir="auto"
          className={cn(
            "group-hover:text-learn-accent line-clamp-3 leading-[1.5] font-bold break-words transition-colors",
            wide ? "text-lg sm:text-2xl" : "text-lg",
          )}
        >
          {course.title}
        </h3>
        {course.subtitle && (
          <span
            dir="auto"
            className={cn(
              "text-learn-muted mt-1.5 line-clamp-2 text-[0.9375rem] leading-[1.75] break-words",
              wide && "sm:line-clamp-3",
            )}
          >
            {course.subtitle}
          </span>
        )}
        <CourseFacts course={course} className="mt-3" />
        {progress !== undefined && <LearnProgress value={progress} className="mt-3" />}

        <span className="mt-auto pt-5">
          <span className="border-learn-rule flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t pt-4">
            {!enrolled && <LearnPrice course={course} className="text-xl" />}
            {/* The whole card is the link; this is its button face. */}
            <span
              className={learnButtonClass({
                kind: "soft",
                size: "md",
                className: cn(
                  "min-h-10 px-4 group-hover:bg-learn-brand group-hover:text-learn-on-brand",
                  enrolled && "w-full",
                ),
              })}
            >
              {t(enrolled ? "course.continue" : "catalog.view")}
            </span>
          </span>
        </span>
      </div>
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
        className="rounded-learn group relative block aspect-[16/9] overflow-hidden"
      >
        <CourseCover course={course} className={cover} />
        <CoverMarks course={course} enrolled={enrolled} />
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

/**
 * One course fills the band, two and four pair up, the rest make rows of three. When a row would
 * end one short, the newest course takes the space of two.
 */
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
        "grid grid-cols-1 gap-5 sm:grid-cols-2 lg:gap-6",
        courses.length !== 2 && courses.length !== 4 && "lg:grid-cols-3",
        className,
      )}
    >
      {courses.map((course, i) => {
        const wide = i === 0 && courses.length > 4 && courses.length % 3 === 2;
        return (
          <li key={course.id} className={cn("min-w-0", wide && "sm:col-span-2")}>
            <LearnCourseCard course={course} wide={wide} />
          </li>
        );
      })}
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
        "grid grid-cols-1 gap-5 sm:grid-cols-2 lg:gap-6",
        count !== 2 && "lg:grid-cols-3",
        className,
      )}
    >
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="border-learn-rule rounded-learn overflow-hidden border">
          <LearnSkeleton className="aspect-[16/9] w-full rounded-none" />
          <div className="p-5">
            <LearnSkeleton className="h-6 w-4/5" />
            <LearnSkeleton className="mt-2.5 h-4 w-full" />
            <LearnSkeleton className="mt-9 h-9 w-full" />
          </div>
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
