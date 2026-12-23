"use client";

import {
  ArrowLeft,
  Award,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  Headphones,
  Library,
  ListChecks,
  Lock,
  Play,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { LessonContent } from "@/app/learn/[academy]/lesson-content";
import { QuizRunner } from "@/app/learn/[academy]/quiz-runner";
import type { LockedDoor } from "@/app/learn/[academy]/watch/[slug]/locked-door";
import { useLearn, useLearnHref } from "@/components/learn/context";
import { useFormatDuration, useLessonTypeLabel } from "@/components/learn/course-bits";
import { CourseCover } from "@/components/learn/new/art";
import { LearnProgress } from "@/components/learn/new/course-card";
import {
  LearnButton,
  LearnChip,
  LearnContainer,
  LearnEmpty,
  LearnFailed,
  LearnNote,
  LearnSkeleton,
  learnFieldClass,
} from "@/components/learn/new/ui";
import {
  useLessonNotes,
  useLockedPlayer,
  usePlayer,
  type Player,
} from "@/components/learn/use-player";
import { countedLessons } from "@/lib/learn-format";
import type { LearnLesson, LearnSection } from "@/lib/learn-api";
import { formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";

/**
 * The lesson player in the new look. The lesson comes first and the list of lessons stands beside
 * it, below it on a phone. Someone without the course gets the same page: its free lessons play,
 * the others are locked, and there is one way in. What everything does is ../use-player.ts.
 */
export function LearnPlayer() {
  const { slug } = useParams<{ slug: string }>();
  const player = usePlayer(slug);
  const locked = useLockedPlayer(player);
  const t = useTranslations("learn");
  const href = useLearnHref();

  if (locked.shut) return <LockedPlayer player={player} locked={locked} />;
  if (player.state === "loading") return <PlayerSkeleton />;
  if (player.state === "error" || player.course === null) {
    const message = player.errorLine ?? t("errors.generic");
    return (
      <>
        <PlayerBar title={t("catalog.title")} back={href("/courses")} />
        <LearnContainer className="py-14 sm:py-20">
          {player.final ? (
            <div role="alert">
              <LearnEmpty title={message}>
                <LearnButton kind="outline" size="md" href={href("/courses")}>
                  {t("catalog.browse")}
                </LearnButton>
                <LearnButton kind="quiet" size="md" href={href("/contact")}>
                  {t("nav.contact")}
                </LearnButton>
              </LearnEmpty>
            </div>
          ) : (
            <LearnFailed message={message} onRetry={player.load} />
          )}
        </LearnContainer>
      </>
    );
  }
  return <OpenPlayer player={player} course={player.course} />;
}

// ── the frame ─────────────────────────────────────────────────────────────────

/** The way back, and on a phone the way down to the lessons. Nothing else belongs over a lesson. */
function PlayerBar({
  title,
  back,
  children,
}: {
  title: string;
  back: string;
  children?: ReactNode;
}) {
  const t = useTranslations("learn");
  const href = useLearnHref();
  const { learner } = useLearn();
  return (
    <header className="bg-learn-ground border-learn-rule sticky top-0 z-30 border-b">
      <div className="mx-auto flex h-16 w-full max-w-[92rem] items-center gap-3 px-5 sm:gap-5 sm:px-8">
        <Link
          href={back}
          className="learn-focus hover:text-learn-accent flex min-h-11 min-w-0 flex-1 items-center gap-2.5 rounded font-bold transition-colors"
        >
          <ArrowLeft className="size-5 shrink-0 rtl:rotate-180" aria-hidden />
          <span dir="auto" className="line-clamp-1 min-w-0 break-words">
            {title}
          </span>
        </Link>
        {children}
        {learner !== null && (
          <LearnButton
            kind="quiet"
            size="md"
            icon={Library}
            href={href("/me")}
            className="shrink-0 max-sm:hidden"
          >
            {t("nav.myLearning")}
          </LearnButton>
        )}
      </div>
    </header>
  );
}

function ToLessons({ children }: { children: string }) {
  return (
    <a
      href="#lessons"
      className="learn-focus border-learn-rule-strong rounded-learn-control inline-flex min-h-10 shrink-0 items-center gap-2 border px-3 text-sm font-bold lg:hidden"
    >
      <ListChecks className="text-learn-accent size-4 shrink-0" aria-hidden />
      {children}
    </a>
  );
}

/** The lesson and the list. With a single lesson there is no list, and it takes the middle. */
function Layout({ children, list }: { children: ReactNode; list: ReactNode }) {
  return (
    <div
      className={cn(
        "mx-auto grid w-full grid-cols-1 gap-x-10 gap-y-12 px-5 pb-16 sm:px-8 sm:pt-6 lg:items-start",
        list ? "max-w-[92rem] lg:grid-cols-[minmax(0,1fr)_23rem]" : "max-w-[68rem]",
      )}
    >
      <div className="min-w-0">{children}</div>
      {list}
    </div>
  );
}

function PlayerSkeleton() {
  const t = useTranslations("learn");
  return (
    <div role="status">
      <span className="sr-only">{t("catalog.loading")}</span>
      <div className="border-learn-rule flex h-16 items-center border-b px-5 sm:px-8">
        <LearnSkeleton className="h-6 w-48" />
      </div>
      <Layout
        list={
          <div className="space-y-3 max-lg:hidden">
            <LearnSkeleton className="h-8 w-1/2" />
            <LearnSkeleton className="h-72 w-full" />
          </div>
        }
      >
        <div
          aria-hidden
          className="bg-learn-sunken sm:rounded-learn -mx-5 aspect-video animate-pulse sm:mx-0"
        />
        <LearnSkeleton className="mt-6 h-9 w-2/3" />
        <LearnSkeleton className="mt-3 h-5 w-1/3" />
      </Layout>
    </div>
  );
}

const isVideo = (lesson: LearnLesson) =>
  lesson.type === "VIDEO_UPLOAD" || lesson.type === "YOUTUBE";

/** A video owns the top of the page, edge to edge on a phone. Sound gets a panel of its own. */
function Stage({ lesson, children }: { lesson: LearnLesson; children: ReactNode }) {
  if (isVideo(lesson)) {
    return (
      <div
        id="lesson-stage"
        className="sm:rounded-learn -mx-5 scroll-mt-20 overflow-hidden bg-black sm:mx-0"
      >
        {children}
      </div>
    );
  }
  return (
    <div
      id="lesson-stage"
      className="bg-learn-tint rounded-learn mt-6 scroll-mt-20 p-5 sm:mt-0 sm:p-7"
    >
      <Headphones className="text-learn-accent mb-4 size-8" aria-hidden />
      {children}
    </div>
  );
}

function LessonTitle({
  lesson,
  index,
  total,
  children,
}: {
  lesson: LearnLesson;
  index: number;
  total: number;
  children?: ReactNode;
}) {
  const t = useTranslations("learn");
  const typeLabel = useLessonTypeLabel();
  const duration = useFormatDuration()(lesson.duration_seconds);
  const facts = [
    t("player.lessonOf", { position: index + 1, total }),
    typeLabel(lesson.type),
    duration,
  ].filter((fact): fact is string => Boolean(fact));

  return (
    <div className="mt-6">
      <div className="text-learn-muted flex flex-wrap items-center gap-x-3 gap-y-2 text-[0.9375rem]">
        <p>
          {facts.map((fact, i) => (
            <span key={fact}>
              {i > 0 && <span aria-hidden> · </span>}
              <bdi>{fact}</bdi>
            </span>
          ))}
        </p>
        {children}
      </div>
      <h1
        dir="auto"
        className="mt-1.5 text-[1.625rem] leading-[1.45] font-bold break-words text-balance sm:text-[2.125rem]"
      >
        {lesson.title}
      </h1>
    </div>
  );
}

// ── someone who has the course ────────────────────────────────────────────────

function OpenPlayer({ player, course }: { player: Player; course: NonNullable<Player["course"]> }) {
  const t = useTranslations("learn");
  const locale = useLocale();
  const href = useLearnHref();
  const { academy } = useLearn();
  const { current, lessons, done, progress } = player;
  const isDone = (lesson: LearnLesson) => progress[lesson.id]?.status === "COMPLETED";

  const content = current && (
    <LessonContent
      key={current.id}
      lesson={current}
      academy={academy}
      {...player.playback}
      // The server ticked the lesson off with the pass: mirror it, and leave the result on screen.
      onComplete={(result) => player.passedQuestions(current, result)}
    />
  );

  return (
    <>
      <PlayerBar
        title={course.title}
        // Taken off the site since: it has no page of its own to go back to.
        back={href(course.on_site === false ? "/me" : `/c/${player.slug}`)}
      >
        {lessons.length > 1 && (
          <ToLessons>
            {`${t("new.player.lessons")} ${formatNumber(done, locale)}/${formatNumber(player.total, locale)}`}
          </ToLessons>
        )}
      </PlayerBar>

      <Layout
        list={
          lessons.length > 1 && (
            <LessonList
              sections={player.sections}
              currentId={player.currentId}
              isOpen={() => true}
              isDone={isDone}
              onPick={player.goTo}
              onToggle={player.setCompleted}
            >
              <LearnProgress value={player.pct} className="mt-2" />
              <p className="text-learn-muted mt-1 text-sm">
                {t("player.progress", { done, total: player.total })}
              </p>
            </LessonList>
          )
        }
      >
        {current ? (
          <>
            {player.isMedia && <Stage lesson={current}>{content}</Stage>}
            {player.award?.kind === "average" && (
              <LearnNote className="mt-6">
                {t("player.certificateAverage", { needed: player.award.needed, average: player.award.average })}
              </LearnNote>
            )}
            {player.award?.kind === "certificate" && (
              <Link
                href={href(`/certificate/${player.slug}`)}
                className="learn-focus bg-learn-ok-tint text-learn-ok rounded-learn mt-6 flex min-h-14 items-center gap-3 px-5 py-3 font-bold"
              >
                <Award className="size-6 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">{t("player.certificateReady")}</span>
                <ChevronRight className="size-5 shrink-0 rtl:rotate-180" aria-hidden />
              </Link>
            )}
            <LessonTitle lesson={current} index={player.index} total={lessons.length} />
            {!player.isMedia && (
              <div id="lesson-stage" className="mt-7 scroll-mt-20">
                {content}
              </div>
            )}
            <Actions player={player} lesson={current} />

            {/* A reading's body is the lesson itself, already on the page above. */}
            {current.type !== "TEXT" && current.body && (
              <Block title={t("new.player.description")}>
                <p
                  dir="auto"
                  className="max-w-[44rem] leading-[1.95] break-words whitespace-pre-wrap"
                >
                  {current.body}
                </p>
              </Block>
            )}
            {current.type !== "QUIZ" && (current.question_count ?? 0) > 0 && (
              <Block
                title={t("player.questionsTitle")}
                hint={t("player.questionsHint", { n: current.question_count ?? 0 })}
              >
                <QuizRunner
                  key={current.id}
                  academy={academy}
                  lessonId={current.id}
                  onPassed={(result) => player.passedQuestions(current, result)}
                />
              </Block>
            )}
            <Notes key={`notes-${current.id}`} lessonId={current.id} />
          </>
        ) : (
          <div className="pt-8">
            <LearnEmpty title={t("player.empty")} />
          </div>
        )}
      </Layout>
    </>
  );
}

/**
 * What now. The solid button is the next thing to do: finish this lesson, then go on to the next
 * one. A quiz ticks itself off when it is passed, so there the solid button is its own.
 */
function Actions({ player, lesson }: { player: Player; lesson: LearnLesson }) {
  const t = useTranslations("learn");
  const { currentDone, previousLesson, nextLesson } = player;
  const tick = lesson.type !== "QUIZ";

  return (
    <div className="border-learn-rule mt-7 flex flex-col gap-x-3 gap-y-3 border-t pt-6 sm:flex-row sm:flex-wrap sm:items-center">
      {tick && (
        <LearnButton
          kind={currentDone ? "outline" : "solid"}
          icon={currentDone ? CheckCircle2 : Circle}
          onClick={() => player.setCompleted(lesson, !currentDone)}
          className={cn(currentDone && "text-learn-ok")}
        >
          {t(currentDone ? "player.completed" : "player.markComplete")}
        </LearnButton>
      )}
      {(previousLesson || nextLesson) && (
        <div className="grid grid-cols-2 gap-3 sm:ms-auto sm:flex">
          {previousLesson ? (
            <LearnButton
              kind="outline"
              aria-label={`${t("player.previous")}: ${previousLesson.title}`}
              onClick={() => player.goTo(previousLesson)}
            >
              <ChevronLeft className="rtl:rotate-180" aria-hidden />
              {t("player.previous")}
            </LearnButton>
          ) : (
            <span className="sm:hidden" />
          )}
          {nextLesson && (
            <LearnButton
              kind={currentDone ? "solid" : "outline"}
              aria-label={`${t("player.next")}: ${nextLesson.title}`}
              onClick={() => player.goTo(nextLesson)}
            >
              {t("player.next")}
              <ChevronRight className="rtl:rotate-180" aria-hidden />
            </LearnButton>
          )}
        </div>
      )}
      {player.isMedia && nextLesson && (
        <label className="text-learn-muted flex min-h-11 cursor-pointer items-center gap-3 text-[0.9375rem] sm:w-full">
          <input
            type="checkbox"
            checked={player.autoplay}
            onChange={player.toggleAutoplay}
            className="learn-focus accent-learn-accent size-5 shrink-0"
          />
          {t("player.autoplay")}
        </label>
      )}
    </div>
  );
}

function Block({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="mt-11">
      <h2 className="text-xl leading-[1.5] font-bold sm:text-2xl">{title}</h2>
      {hint && <p className="text-learn-muted mt-1">{hint}</p>}
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Notes({ lessonId }: { lessonId: string }) {
  const t = useTranslations("learn");
  const { value, change, saved } = useLessonNotes(lessonId);
  return (
    <Block title={t("new.player.notes")}>
      <textarea
        value={value}
        onChange={(e) => change(e.target.value)}
        rows={4}
        dir="auto"
        aria-label={t("new.player.notes")}
        placeholder={t("player.notesPlaceholder")}
        className={cn(learnFieldClass, "h-auto min-h-32 py-3.5 text-base leading-[1.85]")}
      />
      <p className="text-learn-muted mt-2 flex items-center gap-2 text-sm">
        {saved && <CheckCircle2 className="text-learn-ok size-4 shrink-0" aria-hidden />}
        {t("player.notesHint")}
      </p>
    </Block>
  );
}

// ── the lessons ───────────────────────────────────────────────────────────────

/**
 * Every lesson, by section. From the laptop up it scrolls on its own and keeps the current lesson
 * in sight, so a course of eighty reads as easily as one of eight.
 */
function LessonList({
  sections,
  currentId,
  isOpen,
  isDone,
  onPick,
  onToggle,
  children,
}: {
  sections: LearnSection[];
  currentId: string | null;
  isOpen: (lesson: LearnLesson) => boolean;
  isDone?: (lesson: LearnLesson) => boolean;
  onPick: (lesson: LearnLesson) => void;
  onToggle?: (lesson: LearnLesson, completed: boolean) => void;
  children?: ReactNode;
}) {
  const t = useTranslations("learn");
  const locale = useLocale();
  const format = useFormatDuration();
  const [closed, setClosed] = useState<ReadonlySet<string>>(new Set());
  const panel = useRef<HTMLElement>(null);

  useEffect(() => {
    const box = panel.current;
    const row = box?.querySelector<HTMLElement>("[aria-current]");
    // Only the panel's own scroll: on a phone it has none, and the page must not move.
    if (!box || !row || box.scrollHeight <= box.clientHeight) return;
    box.scrollTop = row.offsetTop - box.clientHeight / 3;
  }, [currentId]);

  const toggle = (id: string) =>
    setClosed((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const starts = sections.map((_, i) =>
    sections.slice(0, i).reduce((sum, section) => sum + section.lessons.length, 0),
  );

  return (
    <aside
      id="lessons"
      ref={panel}
      aria-label={t("player.contents")}
      className="border-learn-rule rounded-learn relative min-w-0 scroll-mt-20 border lg:sticky lg:top-22 lg:max-h-[calc(100dvh-7rem)] lg:overflow-y-auto lg:overscroll-contain"
    >
      <div className="bg-learn-ground border-learn-rule rounded-t-[var(--ln-radius)] z-10 border-b p-4 sm:p-5 lg:sticky lg:top-0">
        <h2 className="text-lg leading-[1.5] font-bold">{t("player.contents")}</h2>
        {children}
      </div>

      <div className="p-2">
        {sections.map((section, i) => {
          const open = !closed.has(section.id);
          const doneHere = isDone ? countedLessons(section.lessons).filter(isDone).length : null;
          return (
            <section key={section.id}>
              {sections.length > 1 && (
                <button
                  type="button"
                  onClick={() => toggle(section.id)}
                  aria-expanded={open}
                  className="learn-focus hover:bg-learn-sunken flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2.5 text-start transition-colors"
                >
                  <span className="min-w-0 flex-1">
                    <span dir="auto" className="block leading-[1.6] font-bold break-words">
                      {section.title}
                    </span>
                    <span className="text-learn-muted block text-sm">
                      {doneHere === null
                        ? t("catalog.lessons", { count: section.lessons.length })
                        : t("player.progress", { done: doneHere, total: countedLessons(section.lessons).length })}
                    </span>
                  </span>
                  <ChevronDown
                    className={cn(
                      "text-learn-muted size-5 shrink-0 transition-transform",
                      open && "rotate-180",
                    )}
                    aria-hidden
                  />
                </button>
              )}
              {open && (
                <ol className={cn(sections.length > 1 && "mb-3")}>
                  {section.lessons.map((lesson, n) => (
                    <LessonRow
                      key={lesson.id}
                      lesson={lesson}
                      number={formatNumber(starts[i]! + n + 1, locale)}
                      duration={format(lesson.duration_seconds)}
                      current={lesson.id === currentId}
                      open={isOpen(lesson)}
                      done={isDone?.(lesson) ?? false}
                      onPick={() => onPick(lesson)}
                      onToggle={onToggle && ((completed) => onToggle(lesson, completed))}
                    />
                  ))}
                </ol>
              )}
            </section>
          );
        })}
      </div>
    </aside>
  );
}

function LessonRow({
  lesson,
  number,
  duration,
  current,
  open,
  done,
  onPick,
  onToggle,
}: {
  lesson: LearnLesson;
  number: string;
  duration: string | null;
  current: boolean;
  open: boolean;
  done: boolean;
  onPick: () => void;
  onToggle?: (completed: boolean) => void;
}) {
  const t = useTranslations("learn");
  const body = (
    <>
      <span
        aria-hidden
        className="text-learn-muted font-learn w-6 shrink-0 text-center text-sm font-bold"
      >
        {number}
      </span>
      <span className="min-w-0 flex-1">
        <span
          dir="auto"
          className={cn(
            "block leading-[1.6] break-words",
            current ? "text-learn-accent font-bold" : !open && "text-learn-muted",
          )}
        >
          {lesson.title}
        </span>
        {duration && <bdi className="text-learn-muted block text-sm">{duration}</bdi>}
      </span>
    </>
  );
  const row = "flex min-h-13 min-w-0 flex-1 items-center gap-2.5 py-2.5 ps-2 text-start";
  // A quiz ticks itself off when it is passed, never by hand.
  const byHand = onToggle && lesson.type !== "QUIZ";

  return (
    <li
      className={cn(
        "flex items-center rounded-lg transition-colors",
        current ? "bg-learn-tint" : open && "hover:bg-learn-sunken",
      )}
    >
      {open ? (
        <button
          type="button"
          onClick={onPick}
          aria-current={current ? "true" : undefined}
          className={cn(row, "learn-focus rounded-lg")}
        >
          {body}
        </button>
      ) : (
        <div className={row}>{body}</div>
      )}

      {!open ? (
        <span className="flex size-11 shrink-0 items-center justify-center">
          <Lock className="text-learn-muted size-4" aria-hidden />
          <span className="sr-only">{t("new.player.lockedLesson")}</span>
        </span>
      ) : byHand ? (
        <button
          type="button"
          onClick={() => onToggle(!done)}
          aria-label={t(done ? "new.player.untick" : "new.player.tick", { title: lesson.title })}
          className="learn-focus hover:text-learn-accent text-learn-muted flex size-11 shrink-0 items-center justify-center rounded-lg transition-colors"
        >
          {done ? (
            <CheckCircle2 className="text-learn-ok size-5" aria-hidden />
          ) : (
            <Circle className="size-5" aria-hidden />
          )}
        </button>
      ) : (
        <span className="flex size-11 shrink-0 items-center justify-center">
          {done ? (
            <>
              <CheckCircle2 className="text-learn-ok size-5" aria-hidden />
              <span className="sr-only">{t("player.completed")}</span>
            </>
          ) : (
            !onToggle && <Play className="text-learn-accent size-4 fill-current" aria-hidden />
          )}
        </span>
      )}
    </li>
  );
}

// ── someone who does not have it ──────────────────────────────────────────────

function LockedPlayer({
  player,
  locked,
}: {
  player: Player;
  locked: ReturnType<typeof useLockedPlayer>;
}) {
  const t = useTranslations("learn");
  const href = useLearnHref();
  const { academy, learner, lapsed, requireAuth, openAuth } = useLearn();
  const { course, current, lessons } = locked;

  if (locked.waiting) return <PlayerSkeleton />;

  // The course is not on the site: all that can be said is that it takes having it.
  if (course === null) {
    return (
      <>
        <PlayerBar title={t("catalog.title")} back={href("/courses")} />
        <LearnContainer className="py-14 sm:py-20">
          <LearnEmpty title={t(learner ? "errors.notEnrolled" : "player.signInNeeded")}>
            {learner ? (
              <LearnButton size="md" href={href("/me")}>
                {t("nav.myLearning")}
              </LearnButton>
            ) : (
              <LearnButton size="md" onClick={() => requireAuth(player.load)}>
                {t("auth.signIn")}
              </LearnButton>
            )}
          </LearnEmpty>
        </LearnContainer>
      </>
    );
  }

  const content = current && (
    <LessonContent key={current.id} lesson={current} academy={academy} previewOf={player.slug} />
  );
  const media = current !== null && (isVideo(current) || current.type === "AUDIO");

  return (
    <>
      <PlayerBar title={course.title} back={href(`/c/${player.slug}`)}>
        {lessons.length > 1 && <ToLessons>{t("new.player.lessons")}</ToLessons>}
      </PlayerBar>
      <Layout
        list={
          lessons.length > 1 && (
            <LessonList
              sections={locked.sections}
              currentId={current?.id ?? null}
              isOpen={(lesson) => lesson.is_preview}
              onPick={locked.pick}
            />
          )
        }
      >
        {current && media ? (
          <Stage lesson={current}>{content}</Stage>
        ) : (
          current === null && (
            <div className="sm:rounded-learn relative -mx-5 aspect-video overflow-hidden sm:mx-0">
              <CourseCover course={course} eager />
              <span className="bg-learn-ink/70 absolute inset-0 flex items-center justify-center text-white">
                <Lock className="size-12" aria-hidden />
              </span>
            </div>
          )
        )}

        {current ? (
          <LessonTitle
            lesson={current}
            index={lessons.findIndex((l) => l.id === current.id)}
            total={lessons.length}
          >
            <LearnChip tone="accent">{t("course.preview")}</LearnChip>
          </LessonTitle>
        ) : (
          <h1
            dir="auto"
            className="mt-6 text-[1.625rem] leading-[1.45] font-bold break-words text-balance sm:text-[2.125rem]"
          >
            {course.title}
          </h1>
        )}
        {current && !media && (
          <div id="lesson-stage" className="mt-7 scroll-mt-20">
            {content}
          </div>
        )}

        <div className="border-learn-rule mt-7 border-t pt-6">
          {lapsed ? (
            <LearnNote>{t("lapsed.banner")}</LearnNote>
          ) : (
            <p className="max-w-2xl text-[1.0625rem] leading-[1.85]">
              {t(current ? "new.player.previewOnly" : "new.player.noPreview")}
            </p>
          )}
          <div className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
            <Door player={player} door={locked.door} />
            {learner === null && (
              <LearnButton kind="outline" onClick={() => openAuth("login")}>
                {t("new.player.haveCourse")}
              </LearnButton>
            )}
          </div>
        </div>
      </Layout>
    </>
  );
}

/** The one way in this course has (watch/[slug]/locked-door.ts). */
function Door({ player, door }: { player: Player; door: LockedDoor }) {
  const t = useTranslations("learn");
  const href = useLearnHref();
  const { requireAuth, openRedeem } = useLearn();

  if (door === "free") {
    return (
      <LearnButton onClick={() => requireAuth(player.joinFree)}>
        {t("course.enrollFree")}
      </LearnButton>
    );
  }
  if (door === "redeem") {
    return <LearnButton onClick={openRedeem}>{t("course.enroll")}</LearnButton>;
  }
  return (
    <LearnButton arrow href={href(`/c/${player.slug}`)}>
      {t("player.openCoursePage")}
    </LearnButton>
  );
}
