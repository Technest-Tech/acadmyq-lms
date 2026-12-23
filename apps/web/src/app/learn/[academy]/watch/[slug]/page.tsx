"use client";

import {
  Award,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  ListChecks,
  PanelRightClose,
  PanelRightOpen,
  Timer,
  X,
} from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useLearn, useLearnLook } from "@/components/learn/context";
import {
  LessonTypeIcon,
  ProgressBar,
  ProgressRing,
  useFormatDuration,
  useLessonTypeLabel,
} from "@/components/learn/course-bits";
import { LearnPlayer } from "@/components/learn/new/player";
import { SiteLogo } from "@/components/learn/site-chrome";
import { useLessonNotes, usePlayer } from "@/components/learn/use-player";
import { Button } from "@/components/ui/button";
import type { LearnLesson, LearnProgress, LearnQuizResult, LearnSection } from "@/lib/learn-api";
import { countedLessons, sumDuration } from "@/lib/learn-format";
import { cn } from "@/lib/utils";
import { LessonContent } from "../../lesson-content";
import { QuizRunner } from "../../quiz-runner";

/**
 * The lesson player (docs/lms/09). Runs WITHOUT the marketing chrome — the provider strips the
 * header and footer on `/watch/*` — so the whole viewport belongs to the lesson: a stage on the
 * left, the curriculum on the right, and a bar at the bottom that always answers "what now".
 *
 * It behaves the way a course platform is expected to: it remembers where you stopped inside a
 * video, ticks a lesson off once you have effectively watched it, and rolls on to the next one.
 * `?lesson=<id>` deep-links a specific lesson, and the URL follows as you move.
 *
 * All of that is `usePlayer`; this file is the classic drawing of it,
 * components/learn/new/player.tsx the course platform's.
 */

export default function WatchPage() {
  return useLearnLook() === "new" ? <LearnPlayer /> : <ClassicPlayer />;
}

function ClassicPlayer() {
  const t = useTranslations("learn");
  const { academy, siteName, requireAuth, openRedeem } = useLearn();
  const params = useParams<{ slug: string }>();
  const slug = params.slug;
  const router = useRouter();
  const [sidebar, setSidebar] = useState(true);
  const [mobileList, setMobileList] = useState(false);
  const [tab, setTab] = useState<"overview" | "notes">("overview");
  const player = usePlayer(slug, {
    onMove: () => {
      setMobileList(false);
      setTab("overview");
    },
  });
  const {
    state,
    door,
    load,
    errorLine,
    course,
    sections,
    lessons,
    progress,
    current,
    currentId,
    index,
    previousLesson,
    nextLesson,
    done,
    total,
    pct,
    currentDone,
    award,
    isMedia,
    setCompleted,
    goTo,
    autoplay,
    toggleAutoplay,
  } = player;

  if (state === "auth") {
    return (
      <Prompt
        message={t("player.signInNeeded")}
        action={t("auth.signIn")}
        onClick={() => requireAuth(load)}
        academy={academy}
        slug={slug}
      />
    );
  }
  if (state === "locked" && door === null) {
    // Still reading which door this course has: no button until it is the right one.
    return (
      <div className="mx-auto max-w-6xl space-y-4 px-4 py-16">
        <div className="bg-muted h-6 w-1/3 animate-pulse rounded" />
      </div>
    );
  }
  if (state === "locked") {
    return (
      <Prompt
        message={
          door === "free"
            ? t("player.freeJoin")
            : door === "redeem"
              ? t("player.notEnrolled")
              : t("errors.notEnrolled")
        }
        action={
          door === "free"
            ? t("course.enrollFree")
            : door === "redeem"
              ? t("course.enroll")
              : t("player.openCoursePage")
        }
        onClick={
          door === "free"
            ? player.joinFree
            : door === "redeem"
              ? openRedeem
              : () => router.push(`/learn/${academy}/c/${slug}`)
        }
        academy={academy}
        slug={slug}
      />
    );
  }
  if (state === "loading") {
    return (
      <div className="mx-auto max-w-6xl space-y-4 px-4 py-16">
        <div className="bg-muted aspect-video animate-pulse rounded-2xl" />
        <div className="bg-muted h-6 w-1/3 animate-pulse rounded" />
      </div>
    );
  }
  if (state === "error" || !course) {
    return (
      <p className="text-muted-foreground px-4 py-24 text-center text-sm">
        {errorLine ?? t("errors.generic")}
      </p>
    );
  }

  const stage = current ? (
    <LessonContent key={current.id} lesson={current} academy={academy} {...player.playback} />
  ) : null;

  const curriculum = (
    <Curriculum
      sections={sections}
      progress={progress}
      currentId={currentId}
      onPick={goTo}
      onToggle={setCompleted}
      done={done}
      total={total}
    />
  );

  return (
    <div className="flex min-h-screen flex-col">
      {/* ── player bar ─────────────────────────────────────────────────────── */}
      <header className="bg-background/90 sticky top-0 z-30 border-b backdrop-blur-xl">
        <div className="flex h-14 items-center gap-3 px-4 sm:px-6">
          <Link
            href={`/learn/${academy}/c/${slug}`}
            className="text-muted-foreground hover:text-foreground inline-flex min-w-0 items-center gap-2 text-sm transition-colors"
          >
            <ChevronLeft className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
            <span className="max-w-[40vw] truncate font-semibold sm:max-w-xs">{course.title}</span>
          </Link>

          <div className="ms-auto flex items-center gap-2 sm:gap-3">
            <span className="hidden items-center gap-2.5 sm:flex">
              <ProgressRing value={pct} size={34} stroke={3} />
              <span className="text-muted-foreground text-xs tabular-nums">
                {t("player.progress", { done, total })}
              </span>
            </span>

            <button
              type="button"
              onClick={() => setMobileList(true)}
              className="border-input hover:border-primary/50 inline-flex h-9 items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold transition-colors lg:hidden"
            >
              <ListChecks className="size-4" aria-hidden />
              {t("player.contents")}
            </button>

            <button
              type="button"
              onClick={() => setSidebar((v) => !v)}
              aria-label={t("player.contents")}
              title={t("player.contents")}
              className="text-muted-foreground hover:text-foreground hidden p-1.5 transition-colors lg:inline-flex"
            >
              {sidebar ? (
                <PanelRightClose className="size-5 rtl:rotate-180" aria-hidden />
              ) : (
                <PanelRightOpen className="size-5 rtl:rotate-180" aria-hidden />
              )}
            </button>

            <Link href={`/learn/${academy}`} aria-label={siteName} className="hidden sm:block">
              <SiteLogo size={28} />
            </Link>
          </div>
        </div>
      </header>

      <div className="flex flex-1 lg:min-h-0">
        {/* ── stage ────────────────────────────────────────────────────────── */}
        <main className="min-w-0 flex-1 lg:h-[calc(100vh-3.5rem)] lg:overflow-y-auto">
          {/* A video owns the top of the screen; a reading or a quiz reads better UNDER its own
              title, so only media gets the black stage above the lesson header. */}
          {isMedia && (
            <div id="lesson-stage" className="bg-neutral-950">
              <div className="mx-auto w-full max-w-5xl">{stage}</div>
            </div>
          )}

          <div
            id={isMedia ? undefined : "lesson-stage"}
            className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6"
          >
            {award?.kind === "average" && (
              <p className="mb-6 rounded-2xl border border-amber-300/70 bg-amber-50 px-4 py-3.5 text-sm leading-relaxed text-amber-800">
                {t("player.certificateAverage", { needed: award.needed, average: award.average })}
              </p>
            )}
            {award?.kind === "certificate" && (
              <Link
                href={`/learn/${academy}/certificate/${slug}`}
                className="mb-6 flex items-center gap-3 rounded-2xl border border-amber-300/70 bg-amber-50 px-4 py-3.5 text-sm font-semibold text-amber-800 transition-colors hover:bg-amber-100"
              >
                <Award className="size-5 shrink-0" aria-hidden />
                <span className="flex-1">
                  {award.justEarned ? t("player.certificateEarned") : t("player.certificateReady")}
                </span>
                <ChevronRight className="size-4 shrink-0 rtl:rotate-180" aria-hidden />
              </Link>
            )}

            {current ? (
              <>
                <LessonHeader
                  lesson={current}
                  position={index + 1}
                  total={lessons.length}
                  completed={currentDone}
                  onToggle={() => setCompleted(current, !currentDone)}
                />

                {!isMedia && <div className="mt-6">{stage}</div>}

                {current.type !== "QUIZ" && (current.question_count ?? 0) > 0 && (
                  <LessonQuestions
                    key={current.id}
                    academy={academy}
                    lesson={current}
                    onPassed={(result) => player.passedQuestions(current, result)}
                  />
                )}

                <LessonTabs
                  tab={tab}
                  setTab={setTab}
                  lesson={current}
                  courseDescription={course.description}
                />

                <nav className="mt-8 flex items-center justify-between gap-3 border-t pt-5">
                  <NavButton
                    lesson={previousLesson}
                    direction="prev"
                    label={t("player.previous")}
                    onClick={goTo}
                  />
                  <label className="text-muted-foreground hidden cursor-pointer items-center gap-2 text-xs font-medium sm:flex">
                    <input
                      type="checkbox"
                      checked={autoplay}
                      onChange={toggleAutoplay}
                      className="accent-primary size-4"
                    />
                    {t("player.autoplay")}
                  </label>
                  <NavButton
                    lesson={nextLesson}
                    direction="next"
                    label={t("player.next")}
                    onClick={goTo}
                  />
                </nav>
              </>
            ) : (
              <p className="text-muted-foreground py-16 text-center text-sm">{t("player.empty")}</p>
            )}
          </div>
        </main>

        {/* ── curriculum ───────────────────────────────────────────────────── */}
        {sidebar && (
          <aside className="hidden w-[350px] shrink-0 border-s lg:block lg:h-[calc(100vh-3.5rem)] lg:overflow-y-auto">
            {curriculum}
          </aside>
        )}
      </div>

      {/* Mobile curriculum — a sheet, so the lesson never loses its place behind it. */}
      {mobileList && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div
            className="absolute inset-0 bg-black/40"
            onClick={() => setMobileList(false)}
            aria-hidden
          />
          <div className="bg-background absolute inset-y-0 end-0 flex w-[88vw] max-w-sm flex-col shadow-2xl">
            <div className="flex h-14 shrink-0 items-center justify-between border-b px-4">
              <span className="font-semibold">{t("player.contents")}</span>
              <button
                type="button"
                onClick={() => setMobileList(false)}
                aria-label={t("player.close")}
                className="text-muted-foreground hover:text-foreground p-1.5"
              >
                <X className="size-5" aria-hidden />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto">{curriculum}</div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── lesson chrome ─────────────────────────────────────────────────────────────

function LessonHeader({
  lesson,
  position,
  total,
  completed,
  onToggle,
}: {
  lesson: LearnLesson;
  position: number;
  total: number;
  completed: boolean;
  onToggle: () => void;
}) {
  const t = useTranslations("learn");
  const typeLabel = useLessonTypeLabel();
  const duration = useFormatDuration()(lesson.duration_seconds);

  return (
    <div className="flex flex-wrap items-start gap-4">
      <div className="min-w-0 flex-1 space-y-2">
        <p className="text-muted-foreground text-xs font-semibold tracking-wide uppercase">
          {t("player.lessonOf", { position, total })}
        </p>
        <h1 className="text-xl font-bold sm:text-2xl">{lesson.title}</h1>
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-xs">
          <span className="inline-flex items-center gap-1.5">
            <LessonTypeIcon type={lesson.type} className="size-3.5" />
            {typeLabel(lesson.type)}
          </span>
          {duration && (
            <span className="inline-flex items-center gap-1.5">
              <Timer className="size-3.5" aria-hidden />
              {duration}
            </span>
          )}
          {lesson.is_preview && (
            <span className="text-primary font-semibold">{t("course.preview")}</span>
          )}
        </div>
      </div>

      {/* A quiz ticks itself off when it is passed — a manual tick would be a lie. */}
      {lesson.type !== "QUIZ" && (
        <Button size="lg" variant={completed ? "outline" : "default"} onClick={onToggle}>
          <CheckCircle2 />
          {completed ? t("player.completed") : t("player.markComplete")}
        </Button>
      )}
    </div>
  );
}

/**
 * The optional questions a client attached under a (non-quiz) lesson. Answering is never required
 * to move on; a pass ticks the lesson off like a QUIZ lesson's would.
 */
function LessonQuestions({
  academy,
  lesson,
  onPassed,
}: {
  academy: string;
  lesson: LearnLesson;
  onPassed: (result: LearnQuizResult) => void;
}) {
  const t = useTranslations("learn");
  return (
    <section className="mt-8 rounded-2xl border p-4 sm:p-6">
      <header className="mb-4 flex items-start gap-3">
        <span className="bg-primary/10 text-primary flex size-9 shrink-0 items-center justify-center rounded-xl">
          <ListChecks className="size-5" aria-hidden />
        </span>
        <div className="min-w-0">
          <h2 className="font-semibold">{t("player.questionsTitle")}</h2>
          <p className="text-muted-foreground text-sm">
            {t("player.questionsHint", { n: lesson.question_count ?? 0 })}
          </p>
        </div>
      </header>
      <QuizRunner academy={academy} lessonId={lesson.id} onPassed={onPassed} />
    </section>
  );
}

function LessonTabs({
  tab,
  setTab,
  lesson,
  courseDescription,
}: {
  tab: "overview" | "notes";
  setTab: (t: "overview" | "notes") => void;
  lesson: LearnLesson;
  courseDescription: string | null;
}) {
  const t = useTranslations("learn");
  // A TEXT lesson's body IS the stage content — repeating it under "overview" would be noise.
  const body = lesson.type === "TEXT" ? null : (lesson.body ?? null);

  return (
    <div className="mt-6">
      <div className="flex gap-1 border-b">
        {(["overview", "notes"] as const).map((value) => (
          <button
            key={value}
            type="button"
            onClick={() => setTab(value)}
            aria-selected={tab === value}
            role="tab"
            className={cn(
              "-mb-px border-b-2 px-4 py-2.5 text-sm font-semibold transition-colors",
              tab === value
                ? "border-primary text-primary"
                : "text-muted-foreground hover:text-foreground border-transparent",
            )}
          >
            {t(`player.tab.${value}`)}
          </button>
        ))}
      </div>

      <div className="pt-5">
        {tab === "overview" ? (
          <div className="space-y-4 text-sm leading-relaxed">
            {body ? (
              <p className="whitespace-pre-wrap">{body}</p>
            ) : courseDescription ? (
              <p className="text-muted-foreground whitespace-pre-wrap">{courseDescription}</p>
            ) : (
              <p className="text-muted-foreground">{t("player.noOverview")}</p>
            )}
          </div>
        ) : (
          <LessonNotes lessonId={lesson.id} />
        )}
      </div>
    </div>
  );
}

/**
 * Personal notes, kept in this browser. Deliberately local: there is no notes endpoint, and a
 * textarea that silently drops what you typed is worse than one that is honest about where it lives.
 */
function LessonNotes({ lessonId }: { lessonId: string }) {
  const t = useTranslations("learn");
  const { value, change, saved } = useLessonNotes(lessonId);

  return (
    <div className="space-y-2">
      <textarea
        value={value}
        onChange={(e) => change(e.target.value)}
        rows={6}
        placeholder={t("player.notesPlaceholder")}
        className="border-input bg-card focus-visible:border-ring focus-visible:ring-ring/40 w-full rounded-xl border p-4 text-sm leading-relaxed outline-none transition-shadow focus-visible:ring-4"
      />
      <p className="text-muted-foreground flex items-center gap-1.5 text-xs">
        {saved ? <Check className="size-3.5" aria-hidden /> : null}
        {t("player.notesHint")}
      </p>
    </div>
  );
}

function NavButton({
  lesson,
  direction,
  label,
  onClick,
}: {
  lesson: LearnLesson | undefined;
  direction: "prev" | "next";
  label: string;
  onClick: (lesson: LearnLesson) => void;
}) {
  if (!lesson) return <span className="w-24" />;

  const Icon = direction === "prev" ? ChevronLeft : ChevronRight;
  return (
    <button
      type="button"
      onClick={() => onClick(lesson)}
      className={cn(
        "group hover:border-primary/50 flex min-w-0 max-w-[45%] items-center gap-2 rounded-xl border px-3.5 py-2.5 text-sm transition-colors",
        direction === "next" && "ms-auto text-end",
      )}
    >
      {direction === "prev" && <Icon className="size-4 shrink-0 rtl:rotate-180" aria-hidden />}
      <span className="min-w-0">
        <span className="text-muted-foreground block text-[10px] font-semibold tracking-wide uppercase">
          {label}
        </span>
        <span className="group-hover:text-primary block truncate font-medium transition-colors">
          {lesson.title}
        </span>
      </span>
      {direction === "next" && <Icon className="size-4 shrink-0 rtl:rotate-180" aria-hidden />}
    </button>
  );
}

// ── curriculum ────────────────────────────────────────────────────────────────

function Curriculum({
  sections,
  progress,
  currentId,
  onPick,
  onToggle,
  done,
  total,
}: {
  sections: LearnSection[];
  progress: Record<string, LearnProgress>;
  currentId: string | null;
  onPick: (lesson: LearnLesson) => void;
  onToggle: (lesson: LearnLesson, completed: boolean) => void;
  done: number;
  total: number;
}) {
  const t = useTranslations("learn");
  const format = useFormatDuration();
  // Everything starts open — a curriculum you have already paid for should not need excavating.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  return (
    <div className="divide-y">
      <div className="bg-background/95 sticky top-0 z-10 space-y-2.5 border-b p-4 backdrop-blur">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm font-bold">{t("player.contents")}</p>
          <span className="text-muted-foreground text-xs tabular-nums">
            {t("player.progress", { done, total })}
          </span>
        </div>
        <ProgressBar
          value={total > 0 ? (done / total) * 100 : 0}
          tone={done === total && total > 0 ? "emerald" : "primary"}
        />
      </div>

      {sections.map((section, index) => {
        const open = !collapsed.has(section.id);
        const sectionDone = countedLessons(section.lessons).filter(
          (l) => progress[l.id]?.status === "COMPLETED",
        ).length;
        const duration = sumDuration(section.lessons);

        return (
          <div key={section.id}>
            <button
              type="button"
              onClick={() =>
                setCollapsed((prev) => {
                  const next = new Set(prev);
                  if (next.has(section.id)) next.delete(section.id);
                  else next.add(section.id);
                  return next;
                })
              }
              aria-expanded={open}
              className="hover:bg-muted/50 flex w-full items-start gap-2.5 p-4 text-start transition-colors"
            >
              <ChevronDown
                className={cn(
                  "text-muted-foreground mt-0.5 size-4 shrink-0 transition-transform",
                  !open && "-rotate-90 rtl:rotate-90",
                )}
                aria-hidden
              />
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold">
                  {t("player.sectionNumber", { n: index + 1 })} · {section.title}
                </span>
                <span className="text-muted-foreground mt-0.5 block text-xs tabular-nums">
                  {t("player.sectionProgress", {
                    done: sectionDone,
                    total: countedLessons(section.lessons).length,
                  })}
                  {duration > 0 && ` · ${format(duration)}`}
                </span>
              </span>
            </button>

            {open && (
              <ul className="pb-1">
                {section.lessons.map((lesson) => {
                  const isDone = progress[lesson.id]?.status === "COMPLETED";
                  const isCurrent = lesson.id === currentId;

                  return (
                    <li key={lesson.id} className="relative">
                      <div
                        className={cn(
                          "flex items-start gap-2.5 px-4 py-2.5 transition-colors",
                          isCurrent
                            ? "bg-[var(--brand-soft)] border-primary border-s-2"
                            : "hover:bg-muted/40 border-s-2 border-transparent",
                        )}
                      >
                        <button
                          type="button"
                          onClick={() => onToggle(lesson, !isDone)}
                          aria-label={isDone ? t("player.completed") : t("player.markComplete")}
                          title={isDone ? t("player.completed") : t("player.markComplete")}
                          className="mt-0.5 shrink-0"
                          disabled={lesson.type === "QUIZ"}
                        >
                          {isDone ? (
                            <CheckCircle2 className="size-4 text-emerald-500" aria-hidden />
                          ) : (
                            <Circle
                              className={cn(
                                "size-4 opacity-40 transition-opacity",
                                lesson.type !== "QUIZ" && "hover:opacity-80",
                              )}
                              aria-hidden
                            />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => onPick(lesson)}
                          className="min-w-0 flex-1 text-start"
                        >
                          <span
                            className={cn(
                              "block text-sm leading-snug",
                              isCurrent ? "text-primary font-semibold" : "font-medium",
                              isDone && !isCurrent && "text-muted-foreground",
                            )}
                          >
                            {lesson.title}
                          </span>
                          <span className="text-muted-foreground mt-0.5 flex items-center gap-1.5 text-xs">
                            <LessonTypeIcon type={lesson.type} className="size-3" />
                            {format(lesson.duration_seconds) ?? ""}
                          </span>
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        );
      })}
    </div>
  );
}

function Prompt({
  message,
  action,
  onClick,
  academy,
  slug,
}: {
  message: string;
  action: string;
  onClick: () => void;
  academy: string;
  slug: string;
}) {
  const t = useTranslations("learn");
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 px-4 py-28 text-center">
      <p className="text-muted-foreground text-sm">{message}</p>
      <Button size="lg" onClick={onClick}>
        {action}
      </Button>
      <Link
        href={`/learn/${academy}/c/${slug}`}
        className="text-muted-foreground hover:text-foreground text-xs transition-colors"
      >
        {t("course.back")}
      </Link>
    </div>
  );
}
