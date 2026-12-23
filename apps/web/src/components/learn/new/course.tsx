"use client";

import {
  BarChart3,
  CalendarCheck2,
  Check,
  ChevronDown,
  Clock,
  Lock,
  MessageCircle,
  Play,
  PlayCircle,
  RefreshCw,
  Share2,
  ShoppingBag,
  Ticket,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { LessonContent } from "@/app/learn/[academy]/lesson-content";
import { useLearn } from "@/components/learn/context";
import { LessonTypeIcon, useFormatDuration } from "@/components/learn/course-bits";
import { CourseCover, LearnAvatar } from "@/components/learn/new/art";
import { LearnCourseGrid, LearnPrice } from "@/components/learn/new/course-card";
import { LearnFaq, LearnPerson } from "@/components/learn/new/sections";
import {
  LearnButton,
  LearnChip,
  LearnContainer,
  LearnEmpty,
  LearnFailed,
  LearnHeading,
  LearnNote,
  LearnSection,
  LearnSkeleton,
  type LearnButtonProps,
} from "@/components/learn/new/ui";
import { SiteModal } from "@/components/learn/site-modal";
import { useLevelLabel, type CourseAction } from "@/components/learn/storefront";
import {
  courseActionHref,
  useCourseIncludes,
  useCourseOffer,
  useCoursePage,
  useShareLink,
  type CoursePage,
} from "@/components/learn/use-course-page";
import type { LearnCourseDetail, LearnLesson, LearnSection as Unit } from "@/lib/learn-api";
import { sumDuration } from "@/lib/learn-format";
import { formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";

type Course = LearnCourseDetail["course"];

/**
 * A course's own page in the new look: the cover beside what it is and the one thing to do about it,
 * then every lesson by name, the free ones open to press. What this visitor may do is decided in
 * ../use-course-page.ts and ../storefront.tsx; this only draws the answer.
 *
 * On a phone it reads cover, summary, contents, in that order.
 */
export function LearnCoursePage({ slug }: { slug: string }) {
  const t = useTranslations("learn");
  const { academy, stats: site } = useLearn();
  const page = useCoursePage(slug);
  const { course, sections, problem, blocks, others } = page;

  if (problem !== null) {
    return (
      <LearnContainer className="py-14 sm:py-20">
        {problem === "failed" ? (
          <LearnFailed onRetry={page.retry} />
        ) : (
          <LearnEmpty title={t("course.notFound")}>
            <LearnButton kind="outline" size="md" href={`/learn/${academy}/courses`}>
              {t("course.back")}
            </LearnButton>
          </LearnEmpty>
        )}
      </LearnContainer>
    );
  }
  if (course === null) return <Loading />;

  const outcomes = blocks.find((block) => block.key === "outcomes");
  const rest = blocks.filter((block) => block.key !== "outcomes");

  return (
    <>
      <section className="learn-night">
        <LearnContainer className="pt-3 pb-10 sm:pb-14 lg:pb-16">
          {/* With one course there is no list to go back to. */}
          {site.courses !== 1 && (
            <Link
              href={`/learn/${academy}/courses`}
              className="learn-focus text-learn-muted hover:text-learn-accent mb-2 inline-flex min-h-10 items-center rounded text-[0.9375rem] font-bold transition-colors"
            >
              {t("course.back")}
            </Link>
          )}
          <div className="grid grid-cols-1 items-center gap-7 lg:grid-cols-[1.35fr_1fr] lg:gap-14">
            <Cover page={page} course={course} />
            <Summary page={page} course={course} />
          </div>
        </LearnContainer>
      </section>

      <LearnContainer className="py-12 sm:py-16">
        <div className="grid grid-cols-1 gap-x-16 gap-y-12 lg:grid-cols-[minmax(0,1fr)_19rem]">
          <div className="min-w-0 space-y-12 sm:space-y-16">
            {outcomes && (
              <Points id="course-overview" title={t("course.outcomes")} items={outcomes.items} />
            )}
            <Contents page={page} />
            {course.description && <Description text={course.description} />}
            {rest.map(({ key, items }) => (
              <Points key={key} title={t(`course.${key}`)} items={items} />
            ))}
            <Teachers page={page} />
          </div>
          <aside className="lg:sticky lg:top-26 lg:self-start">
            <Includes sections={sections} certificate={course.certificate} />
          </aside>
        </div>
      </LearnContainer>

      {others.length > 0 && (
        <LearnSection ground="sunken">
          <LearnHeading title={t("course.more")} />
          <LearnCourseGrid courses={others} />
        </LearnSection>
      )}

      <LearnFaq limit={4} />

      <BottomBar page={page} course={course} />

      {page.preview && <Preview page={page} lesson={page.preview} />}
    </>
  );
}

// ── the top of the page ───────────────────────────────────────────────────────

function Cover({ page, course }: { page: CoursePage; course: Course }) {
  const t = useTranslations("learn");
  const [first] = page.previews;
  const frame = "rounded-learn relative block aspect-[16/9] w-full overflow-hidden";

  if (!first) {
    return (
      <div className={frame}>
        <CourseCover course={course} eager />
      </div>
    );
  }
  return (
    <button
      type="button"
      onClick={() => page.setPreview(first)}
      className={cn("learn-focus group cursor-pointer text-start", frame)}
    >
      <CourseCover
        course={course}
        eager
        className="transition-transform duration-500 group-hover:scale-[1.02]"
      />
      {/* The one free thing on the page, in the middle of the picture where a player's button is. */}
      <span className="absolute inset-0 flex items-center justify-center bg-black/30 transition-colors group-hover:bg-black/20">
        <span className="flex min-h-13 items-center gap-3 rounded-full bg-white py-1.5 ps-1.5 pe-5 font-bold text-[#17181d] sm:min-h-15 sm:pe-6 sm:text-lg">
          <span className="bg-learn-brand text-learn-on-brand flex size-10 items-center justify-center rounded-full sm:size-12">
            <Play className="size-4 fill-current sm:size-5" aria-hidden />
          </span>
          {t("course.previewCta")}
        </span>
      </span>
    </button>
  );
}

function Summary({ page, course }: { page: CoursePage; course: Course }) {
  const t = useTranslations("learn");
  const locale = useLocale();
  const duration = useFormatDuration()(page.stats.duration);
  const level = useLevelLabel()(course.level ?? null);
  const { instructors } = page;
  const [lead] = instructors;

  return (
    <div className="min-w-0">
      {lead && (
        <p className="mb-3 flex items-center gap-3 text-[0.9375rem]">
          <LearnAvatar name={lead.name} src={lead.photo_url} />
          <span className="min-w-0 font-bold break-words">
            <span className="sr-only">{t("course.createdBy")} </span>
            {new Intl.ListFormat(locale, { type: "conjunction" }).format(
              instructors.map((person) => person.name),
            )}
          </span>
        </p>
      )}
      {/* The course's words belong to the trainer, not to the language being browsed in. */}
      <h1
        dir="auto"
        className={cn(
          "leading-[1.35] font-bold break-words text-balance",
          course.title.length > 48
            ? "text-[1.625rem] sm:text-[2rem]"
            : "text-[2rem] sm:text-[2.5rem]",
        )}
      >
        {course.title}
      </h1>
      {course.subtitle && (
        <p dir="auto" className="text-learn-muted mt-2 text-[1.0625rem] leading-[1.85] break-words">
          {course.subtitle}
        </p>
      )}

      <ul className="mt-4 flex flex-wrap gap-x-6 gap-y-2 text-[0.9375rem]">
        <Fact icon={PlayCircle}>{t("catalog.lessons", { count: page.stats.lessons })}</Fact>
        {duration && <Fact icon={Clock}>{duration}</Fact>}
        {level && <Fact icon={BarChart3}>{level}</Fact>}
        {page.updated && (
          <Fact icon={RefreshCw}>{t("course.updated", { date: page.updated })}</Fact>
        )}
      </ul>

      <div ref={page.cardRef} className="mt-7">
        <Offer page={page} course={course} />
      </div>
    </div>
  );
}

function Fact({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <li className="flex items-center gap-2">
      <Icon className="text-learn-accent size-[1.125rem] shrink-0" aria-hidden />
      <bdi>{children}</bdi>
    </li>
  );
}

// ── the price and the one action ──────────────────────────────────────────────

function Offer({ page, course }: { page: CoursePage; course: Course }) {
  const t = useTranslations("learn");
  const { academy, action } = page;
  const offer = useCourseOffer(course, action);

  return (
    <div className="space-y-4">
      {action === "continue" ? (
        <LearnChip tone="ok" icon={Check}>
          {t("catalog.enrolled")}
        </LearnChip>
      ) : offer.closed !== null ? (
        <LearnNote>{offer.closed}</LearnNote>
      ) : (
        <p className="flex flex-wrap items-baseline gap-x-3">
          {/* No door is open: a price would read as something to press. */}
          <LearnPrice
            course={action === "unavailable" ? { ...course, available: false } : course}
            className="text-[1.75rem] leading-[1.4]"
          />
          {!course.is_free && action !== "unavailable" && (
            <span className="text-learn-muted text-sm">{t("course.oneOff")}</span>
          )}
        </p>
      )}

      <Action page={page} className="w-full" />

      {offer.booking && (
        <LearnButton
          kind={action === "unavailable" ? "solid" : "outline"}
          href={offer.booking.href}
          icon={CalendarCheck2}
          className="w-full"
        >
          <span dir="auto" className="min-w-0 break-words">
            {offer.booking.title}
          </span>
        </LearnButton>
      )}
      {offer.requestCodeHref !== null && (
        <LearnButton
          kind="outline"
          href={offer.requestCodeHref}
          icon={MessageCircle}
          className="w-full"
        >
          {t("course.requestCode")}
        </LearnButton>
      )}
      {offer.offersCode && (
        <LearnButton kind="outline" onClick={page.redeem} icon={Ticket} className="w-full">
          {t("course.haveCode")}
        </LearnButton>
      )}

      {page.joinError && <LearnNote tone="bad">{page.joinError}</LearnNote>}
      {offer.hint !== null && (
        <p className="text-learn-muted text-[0.9375rem] leading-relaxed">{offer.hint}</p>
      )}
      {offer.policies && (
        <p className="text-learn-muted flex flex-wrap gap-x-6 text-sm">
          {(
            [
              ["refund", "course.refundLink"],
              ["terms", "course.termsLink"],
            ] as const
          ).map(([doc, label]) => (
            <Link
              key={doc}
              href={`/learn/${academy}/legal/${doc}`}
              className="learn-focus hover:text-learn-accent inline-flex min-h-10 items-center rounded underline underline-offset-4"
            >
              {t(label)}
            </Link>
          ))}
        </p>
      )}
    </div>
  );
}

const ACTIONS: Record<
  Exclude<CourseAction, "unavailable">,
  { label: Parameters<ReturnType<typeof useTranslations<"learn">>>[0]; icon: LucideIcon }
> = {
  continue: { label: "course.continue", icon: Play },
  free: { label: "course.enrollFree", icon: Play },
  buy: { label: "course.buy", icon: ShoppingBag },
  pay: { label: "course.payNow", icon: ShoppingBag },
  review: { label: "course.orderReview", icon: RefreshCw },
  fix: { label: "course.fixOrder", icon: RefreshCw },
  redeem: { label: "course.enroll", icon: Ticket },
};

/** The one button. Drawn beside the price and again in the bar at the bottom, never two answers. */
function Action({
  page,
  size,
  className,
}: {
  page: CoursePage;
  size?: LearnButtonProps["size"];
  className?: string;
}) {
  const t = useTranslations("learn");
  const { action, academy, slug, order, joining } = page;
  if (action === "unavailable") return null;

  const { label, icon } = ACTIONS[action];
  const href = courseActionHref(academy, slug, action, order);
  const press =
    action === "free"
      ? page.joinFree
      : action === "buy"
        ? page.buy
        : action === "redeem"
          ? page.redeem
          : undefined;

  return (
    <LearnButton
      // Under review there is nothing to do but look.
      kind={action === "review" ? "outline" : "solid"}
      size={size}
      icon={icon}
      href={href ?? undefined}
      onClick={press}
      loading={action === "free" && joining}
      className={className}
    >
      {action === "free" && joining ? t("course.enrolling") : t(label)}
    </LearnButton>
  );
}

/**
 * The price and the action again, once the ones at the top have scrolled away. It publishes its
 * height (useBottomBarInset), so the footer and the WhatsApp button keep clear of it.
 */
function BottomBar({ page, course }: { page: CoursePage; course: Course }) {
  if (page.cardVisible || page.action === "unavailable") return null;

  return (
    <div className="learn-reveal bg-learn-ground border-learn-rule shadow-learn-pop fixed inset-x-0 bottom-0 z-40 border-t pb-[env(safe-area-inset-bottom)]">
      <LearnContainer className="flex min-h-18 items-center gap-4 py-3">
        <p
          dir="auto"
          className="hidden min-w-0 flex-1 truncate font-bold sm:block"
          title={course.title}
        >
          {course.title}
        </p>
        {page.action !== "continue" && <LearnPrice course={course} className="max-sm:flex-1" />}
        <Action
          page={page}
          size="md"
          className={cn("shrink", page.action === "continue" && "max-sm:w-full")}
        />
      </LearnContainer>
    </div>
  );
}

// ── the contents ──────────────────────────────────────────────────────────────

function Contents({ page }: { page: CoursePage }) {
  const t = useTranslations("learn");
  const format = useFormatDuration();
  const { sections, stats } = page;
  const [open, setOpen] = useState<Set<string>>(
    () => new Set(sections.slice(0, 1).map((section) => section.id)),
  );
  const allOpen = open.size >= sections.length;
  const single = sections.length === 1;
  const duration = format(stats.duration);

  // Lessons are numbered through the whole course, not from one in every section.
  const starts = sections.map((_, i) =>
    sections.slice(0, i).reduce((sum, section) => sum + section.lessons.length, 0),
  );

  const toggle = (id: string) =>
    setOpen((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  return (
    <section id="course-curriculum" className="scroll-mt-24">
      <LearnHeading
        className="mb-4 sm:mb-5"
        title={t("course.curriculum")}
        hint={
          stats.lessons === 0
            ? undefined
            : [
                single
                  ? t("catalog.lessons", { count: stats.lessons })
                  : t("course.curriculumMeta", {
                      sections: stats.sections,
                      lessons: stats.lessons,
                    }),
                duration,
              ]
                .filter(Boolean)
                .join(t("new.listComma"))
        }
        action={
          sections.length > 1 ? (
            <LearnButton
              kind="quiet"
              size="md"
              className="-me-4"
              onClick={() =>
                setOpen(allOpen ? new Set() : new Set(sections.map((section) => section.id)))
              }
            >
              {allOpen ? t("course.collapseAll") : t("course.expandAll")}
            </LearnButton>
          ) : undefined
        }
      />

      {stats.lessons === 0 ? (
        <LearnEmpty title={t("player.empty")} />
      ) : single && sections[0] ? (
        <Lessons page={page} section={sections[0]} start={0} />
      ) : (
        <div className="border-learn-rule border-t">
          {sections.map((section, i) => {
            const isOpen = open.has(section.id);
            const length = format(sumDuration(section.lessons));
            return (
              <div key={section.id} className="border-learn-rule border-b">
                <h3 className="text-base">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => toggle(section.id)}
                    className="learn-focus hover:text-learn-accent flex w-full items-center gap-4 py-5 text-start transition-colors"
                  >
                    <span className="min-w-0 flex-1">
                      <span
                        dir="auto"
                        className="block text-[1.0625rem] leading-[1.6] font-bold break-words"
                      >
                        {section.title}
                      </span>
                      <span className="text-learn-muted mt-0.5 font-learn-text block text-sm font-normal">
                        {t("catalog.lessons", { count: section.lessons.length })}
                        {length && `${t("new.listComma")}${length}`}
                      </span>
                    </span>
                    <ChevronDown
                      className={cn(
                        "text-learn-accent size-5 shrink-0 transition-transform duration-200",
                        isOpen && "rotate-180",
                      )}
                      aria-hidden
                    />
                  </button>
                </h3>
                {isOpen &&
                  (section.lessons.length > 0 ? (
                    <div className="learn-reveal pb-4">
                      <Lessons page={page} section={section} start={starts[i] ?? 0} />
                    </div>
                  ) : (
                    <p className="text-learn-muted pb-5 text-[0.9375rem]">
                      {t("course.sectionEmpty")}
                    </p>
                  ))}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

function Lessons({ page, section, start }: { page: CoursePage; section: Unit; start: number }) {
  return (
    <ol className="space-y-1">
      {section.lessons.map((lesson, i) => (
        <Lesson key={lesson.id} page={page} lesson={lesson} number={start + i + 1} />
      ))}
    </ol>
  );
}

/**
 * Owned: it opens in the player. A free preview: it opens here. Anything else is a title to read,
 * which is the point of listing it.
 */
function Lesson({
  page,
  lesson,
  number,
}: {
  page: CoursePage;
  lesson: LearnLesson;
  number: number;
}) {
  const t = useTranslations("learn");
  const locale = useLocale();
  const duration = useFormatDuration()(lesson.duration_seconds);
  const { enrolled } = page;
  const open = enrolled || lesson.is_preview;
  const row =
    "flex w-full min-h-14 items-center gap-3 rounded-learn-control px-3 py-3 text-start sm:gap-4 sm:px-4";
  const live = "learn-focus learn-press bg-learn-tint hover:bg-learn-tint-strong";

  const body = (
    <>
      <span
        aria-hidden
        className="text-learn-muted font-learn w-6 shrink-0 text-center text-[0.9375rem] font-bold"
      >
        {formatNumber(number, locale)}
      </span>
      <span
        dir="auto"
        className={cn(
          "min-w-0 flex-1 leading-[1.65] break-words",
          open ? "font-bold" : "text-learn-muted",
        )}
      >
        {lesson.title}
      </span>
      {duration && <bdi className="text-learn-muted shrink-0 text-sm">{duration}</bdi>}
      {lesson.is_preview && !enrolled ? (
        <span className="text-learn-accent flex shrink-0 items-center gap-1.5 text-sm font-bold">
          <Play className="size-3.5 fill-current" aria-hidden />
          {t("catalog.free")}
        </span>
      ) : open ? (
        <LessonTypeIcon type={lesson.type} className="text-learn-accent shrink-0" />
      ) : (
        <>
          <Lock className="text-learn-faint size-4 shrink-0" aria-hidden />
          <span className="sr-only">{t("new.locked")}</span>
        </>
      )}
    </>
  );

  return (
    <li>
      {enrolled ? (
        <Link
          href={`/learn/${page.academy}/watch/${page.slug}?lesson=${lesson.id}`}
          className={cn(row, "learn-focus hover:bg-learn-tint transition-colors")}
        >
          {body}
        </Link>
      ) : lesson.is_preview ? (
        <button type="button" onClick={() => page.setPreview(lesson)} className={cn(row, live)}>
          {body}
        </button>
      ) : (
        <div className={row}>{body}</div>
      )}
    </li>
  );
}

// ── the rest of the page ──────────────────────────────────────────────────────

/** What they will be able to do, who it is for, what they need first: the trainer's own lists. */
function Points({ id, title, items }: { id?: string; title: string; items: string[] }) {
  return (
    <section id={id} className="scroll-mt-24">
      <LearnHeading title={title} className="mb-4 sm:mb-5" />
      <ul className="grid grid-cols-1 gap-x-10 gap-y-3.5 sm:grid-cols-2">
        {items.map((item) => (
          <li key={item} className="flex items-start gap-3 leading-[1.75]">
            <Check
              className="text-learn-accent mt-1.5 size-4 shrink-0"
              strokeWidth={3}
              aria-hidden
            />
            <span dir="auto" className="min-w-0 break-words">
              {item}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Description({ text }: { text: string }) {
  const t = useTranslations("learn");
  const [expanded, setExpanded] = useState(false);
  const long = text.length > 420;

  return (
    <section id="course-about" className="scroll-mt-24">
      <LearnHeading title={t("course.about")} className="mb-3 sm:mb-4" />
      <p
        dir="auto"
        className={cn(
          "text-learn-muted text-[1.0625rem] leading-[1.95] break-words whitespace-pre-wrap",
          long && !expanded && "line-clamp-6",
        )}
      >
        {text}
      </p>
      {long && (
        <LearnButton
          kind="quiet"
          size="md"
          className="-ms-4 mt-1"
          onClick={() => setExpanded((v) => !v)}
        >
          {expanded ? t("course.showLess") : t("course.showMore")}
        </LearnButton>
      )}
    </section>
  );
}

/**
 * Who teaches it: the people the trainer listed, or the trainer themselves when they wrote about
 * themselves. With neither there is nobody to introduce, and the page says nothing.
 */
function Teachers({ page }: { page: CoursePage }) {
  const t = useTranslations("learn");
  const { site, siteName } = useLearn();
  const self = site.about.show && site.about.body.trim() !== "";
  const people =
    page.instructors.length > 0
      ? page.instructors
      : self
        ? [
            {
              name: siteName,
              role: site.brand.tagline,
              bio: site.about.body,
              photo_url: site.about.image_url,
            },
          ]
        : [];
  if (people.length === 0) return null;

  return (
    <section id="course-instructors" className="scroll-mt-24">
      <LearnHeading
        title={
          (page.instructors.length > 0 && site.instructors.heading) ||
          (people.length > 1 ? t("course.instructors") : t("new.teacher"))
        }
        className="mb-5 sm:mb-6"
      />
      <div className="space-y-9">
        {people.map((person) => (
          <LearnPerson key={person.name} person={person} wide={people.length === 1} />
        ))}
      </div>
    </section>
  );
}

function Includes({ sections, certificate }: { sections: Unit[]; certificate?: boolean }) {
  const t = useTranslations("learn");
  const rows = useCourseIncludes(sections, certificate);
  const { copied, share } = useShareLink();

  return (
    <div className="border-learn-rule rounded-learn border p-6">
      <h2 className="text-lg font-bold">{t("course.includes")}</h2>
      <ul className="mt-4 space-y-3.5 text-[0.9375rem]">
        {rows.map((row) => (
          <li key={row.label} className="flex items-start gap-3 leading-relaxed">
            <row.icon className="text-learn-accent mt-0.5 size-[1.125rem] shrink-0" aria-hidden />
            <span className="min-w-0">{row.label}</span>
          </li>
        ))}
      </ul>
      <LearnButton
        kind="quiet"
        size="md"
        icon={copied ? Check : Share2}
        onClick={() => void share()}
        className="-ms-4 mt-4"
      >
        <span aria-live="polite">{copied ? t("course.linkCopied") : t("course.share")}</span>
      </LearnButton>
    </div>
  );
}

/** A free lesson, watched without leaving the page or signing in. */
function Preview({ page, lesson }: { page: CoursePage; lesson: LearnLesson }) {
  const t = useTranslations("learn");
  const format = useFormatDuration();
  const more = page.previews.filter((other) => other.id !== lesson.id);

  return (
    <SiteModal
      open
      size="xl"
      onClose={() => page.setPreview(null)}
      title={lesson.title}
      description={t("course.previewNote")}
    >
      <LessonContent lesson={lesson} academy={page.academy} previewOf={page.slug} />
      {more.length > 0 && (
        <div className="border-learn-rule mt-6 border-t pt-4">
          <p className="mb-1 font-bold">{t("course.otherPreviews")}</p>
          {more.map((other) => {
            const duration = format(other.duration_seconds);
            return (
              <button
                key={other.id}
                type="button"
                onClick={() => page.setPreview(other)}
                className="learn-focus hover:bg-learn-tint rounded-learn-control -mx-3 flex min-h-11 w-[calc(100%+1.5rem)] items-center gap-3 px-3 py-2 text-start transition-colors"
              >
                <PlayCircle className="text-learn-accent size-5 shrink-0" aria-hidden />
                <span dir="auto" className="min-w-0 flex-1 break-words">
                  {other.title}
                </span>
                {duration && <bdi className="text-learn-muted shrink-0 text-sm">{duration}</bdi>}
              </button>
            );
          })}
        </div>
      )}
    </SiteModal>
  );
}

function Loading() {
  const t = useTranslations("learn");
  return (
    <div role="status" className="learn-night">
      <span className="sr-only">{t("catalog.loading")}</span>
      <LearnContainer className="grid grid-cols-1 gap-7 py-14 lg:grid-cols-[1.35fr_1fr] lg:gap-14">
        <LearnSkeleton className="bg-learn-tint-strong aspect-[16/9] w-full" />
        <div>
          <LearnSkeleton className="bg-learn-tint-strong h-10 w-4/5" />
          <LearnSkeleton className="bg-learn-tint-strong mt-4 h-5 w-full" />
          <LearnSkeleton className="bg-learn-tint-strong mt-2.5 h-5 w-2/3" />
          <LearnSkeleton className="bg-learn-tint-strong mt-9 h-13 w-full" />
        </div>
      </LearnContainer>
    </div>
  );
}
