"use client";

import { ChartColumn, Clapperboard, Copy, Library, ListChecks, Lock, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useFlash } from "@/components/courses/use-flash";
import {
  passRate,
  quizName,
  useQuizzesList,
  useWaitingPapers,
} from "@/components/courses/use-quizzes";
import type { QuizRow, WaitingPaper } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { ConfirmDialog } from "../courses/confirm-dialog";
import { StudioChip, StudioCount, StudioEmpty, StudioNote } from "../feedback";
import { StudioInitial, StudioList, StudioListRow } from "../list";
import {
  STUDIO_CELL,
  StudioFact,
  StudioListFailed,
  StudioListLoading,
  StudioNoMatch,
} from "../list-states";
import { StudioMenu } from "../menu";
import { StudioPageHeader, StudioPanel } from "../panel";
import { useStudioData } from "../studio-data";
import { StudioTable, StudioTd, StudioTh, StudioTr } from "../table";
import { StudioSearch } from "../toolbar";
import { CopyQuizDialog } from "./copy-quiz-dialog";
import { StudioQuizPaper } from "./paper-dialog";
import { StudioQuizBuilder } from "./quiz-builder-dialog";

/** What the builder is told about a quiz opened from here: a lesson that IS the quiz, or a lesson with a few questions. */
function builderProps(
  quiz: { lesson_type: string | null; lesson_title: string | null },
  name: string,
) {
  return quiz.lesson_type !== null && quiz.lesson_type !== "QUIZ"
    ? { lessonTitle: quiz.lesson_title ?? name }
    : { name };
}

/**
 * `/lms/quizzes` in the studio: the papers that wait for the trainer's marks, then every quiz across
 * the courses, how many tried it and how many passed. Its questions are written here too, in the same
 * builder the course editor opens.
 */
export function StudioQuizzesScreen() {
  const t = useTranslations("studio.quizzes");
  const tQuizzes = useTranslations("courses.quizzes");
  const tCourses = useTranslations("courses");
  const tNav = useTranslations("studio.nav");
  const tNext = useTranslations("studio.next");
  const { can } = useAuth();
  const allowed = can("course.read");
  const list = useQuizzesList({ enabled: allowed });
  const waiting = useWaitingPapers({ enabled: allowed });
  const { refresh: refreshStudio } = useStudioData();
  const { flash, show, dismiss } = useFlash();
  const [building, setBuilding] = useState<QuizRow | null>(null);
  const [deleting, setDeleting] = useState<QuizRow | null>(null);
  /** The quiz that is being copied, and where to: another course, or the question bank. */
  const [copying, setCopying] = useState<{ quiz: QuizRow; to: "course" | "bank" } | null>(null);
  /** The waiting paper that is open. It leaves the list once it is marked, and stays open. */
  const [reading, setReading] = useState<WaitingPaper | null>(null);

  if (!allowed) return <StudioEmpty icon={Lock} title={tCourses("noAccess")} />;

  const { rows, visible, loading, failed, stats } = list;
  const none = rows.length === 0;
  const nameOf = (quiz: QuizRow) => quizName(quiz, tQuizzes("untitled"));

  /** A paper was marked or deleted: what counts it is read again, here and in the sidebar. */
  function papersChanged() {
    void waiting.refresh();
    list.refresh();
    refreshStudio();
  }
  const next = waiting.papers.find((paper) => paper.id !== reading?.id);

  async function confirmDelete() {
    if (deleting === null) return;
    if (await list.remove(deleting)) {
      setDeleting(null);
      show("success", t("deleted"));
    } else {
      show("error", tCourses("alerts.failed"));
    }
  }

  return (
    <div data-testid="studio-quizzes">
      <StudioPageHeader
        title={tNav("lmsQuizzes")}
        subtitle={
          stats.passRate === null
            ? undefined
            : t("summary", { attempts: stats.attempts, rate: stats.passRate })
        }
        action={
          <StudioButton kind="outline" size="lg" icon={Library} href="/lms/quizzes/bank">
            {t("bank.title")}
          </StudioButton>
        }
      />

      {flash !== null && deleting === null && (
        <StudioNote
          tone={flash.variant === "error" ? "bad" : "info"}
          className="mb-[14px] lg:mb-5"
          data-testid="studio-quizzes-alert"
        >
          {flash.message}
        </StudioNote>
      )}

      {waiting.papers.length > 0 && (
        <Waiting
          papers={waiting.papers}
          count={waiting.count}
          onRead={(paper) => {
            dismiss();
            setReading(paper);
          }}
        />
      )}

      <StudioPanel flush aria-busy={loading}>
        {!none && (
          <div className="border-studio-rule border-b px-4 py-3.5 md:px-6">
            <StudioSearch
              value={list.search}
              onChange={list.setSearch}
              label={t("search")}
              placeholder={t("searchPlaceholder")}
              className="md:max-w-sm"
            />
          </div>
        )}
        {failed ? (
          <StudioListFailed data-testid="studio-quizzes-failed" onRetry={list.refresh}>
            {t("failed")}
          </StudioListFailed>
        ) : none && loading ? (
          <StudioListLoading data-testid="studio-quizzes-loading" />
        ) : none ? (
          <StudioEmpty
            icon={ListChecks}
            title={t("empty")}
            hint={t("emptyHint")}
            action={
              <StudioButton kind="primary" icon={Clapperboard} href="/lms/courses">
                {tNext("publishAction")}
              </StudioButton>
            }
          />
        ) : visible.length === 0 ? (
          <StudioNoMatch
            icon={ListChecks}
            searching
            emptyTab=""
            onShowAll={() => list.setSearch("")}
          />
        ) : (
          <div className={cn("transition-opacity", loading && "opacity-60")}>
            <QuizRows
              quizzes={visible}
              nameOf={nameOf}
              onEdit={(quiz) => {
                dismiss();
                setBuilding(quiz);
              }}
              onDelete={(quiz) => {
                dismiss();
                setDeleting(quiz);
              }}
              onCopy={(quiz, to) => {
                dismiss();
                setCopying({ quiz, to });
              }}
            />
          </div>
        )}
      </StudioPanel>

      {reading !== null && (
        <StudioQuizPaper
          key={reading.id}
          attemptId={reading.id}
          quizName={paperName(reading, tQuizzes("untitled"))}
          onClose={() => setReading(null)}
          onChanged={papersChanged}
          onDeleted={() => {
            setReading(null);
            papersChanged();
            show("success", t("paper.deleted"));
          }}
          onNext={next && (() => setReading(next))}
        />
      )}

      {building !== null && (
        <StudioQuizBuilder
          courseId={building.course_id}
          quizId={building.id}
          attemptCount={building.attempt_count}
          {...builderProps(building, nameOf(building))}
          onClose={() => setBuilding(null)}
          onSaved={() => {
            setBuilding(null);
            list.refresh();
            show("success", tCourses("alerts.saved"));
          }}
        />
      )}

      {copying !== null && (
        <CopyQuizDialog
          quiz={copying.quiz}
          name={nameOf(copying.quiz)}
          to={copying.to}
          onClose={() => setCopying(null)}
          onDone={(message) => {
            setCopying(null);
            list.refresh();
            show("success", message);
          }}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        title={t("deleteTitle")}
        body={t("deleteBody")}
        confirmLabel={t("delete")}
        busy={list.busy}
        error={flash?.variant === "error" ? flash.message : null}
        onCancel={() => {
          dismiss();
          setDeleting(null);
        }}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}

/** What the quiz of a waiting paper is called. */
const paperName = (paper: WaitingPaper, untitled: string) =>
  quizName({ title: paper.quiz_title, lesson_title: paper.lesson_title }, untitled);

/** How many waiting papers are named before the rest is asked for. */
const WAITING_SHOWN = 5;

/** The papers the trainer has still to mark, the oldest first: whoever waited longest is marked first. */
function Waiting({
  papers,
  count,
  onRead,
}: {
  papers: WaitingPaper[];
  count: number;
  onRead: (paper: WaitingPaper) => void;
}) {
  const t = useTranslations("studio.quizzes.waiting");
  const tNav = useTranslations("studio.nav");
  const tQuizzes = useTranslations("courses.quizzes");
  const locale = useLocale();
  const { session } = useAuth();
  const [all, setAll] = useState(false);
  const moment = new Intl.DateTimeFormat(numeralLocale(locale), {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: session?.academy?.timezone,
  });
  const shown = all ? papers : papers.slice(0, WAITING_SHOWN);

  return (
    <StudioPanel
      title={t("title")}
      aside={<StudioCount value={count} label={tNav("papersWaiting", { count })} />}
      className="mb-[14px] md:mb-5"
      data-testid="studio-waiting-papers"
    >
      <StudioList>
        {shown.map((paper) => {
          const name = paperName(paper, tQuizzes("untitled"));
          return (
            <StudioListRow
              key={paper.id}
              onClick={() => onRead(paper)}
              label={t("open", { name: paper.learner_name, title: name })}
              leading={<StudioInitial name={paper.learner_name} />}
              title={<bdi>{paper.learner_name}</bdi>}
              meta={
                <>
                  <bdi>{name}</bdi> · <bdi>{paper.course_title}</bdi>
                  <span className="block">
                    {[
                      paper.submitted_at !== null && moment.format(new Date(paper.submitted_at)),
                      t("toMark", { count: paper.to_mark }),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </>
              }
            />
          );
        })}
      </StudioList>
      {shown.length < papers.length ? (
        <StudioButton kind="soft" size="sm" onClick={() => setAll(true)} className="mt-3">
          {t("showAll", { count: papers.length })}
        </StudioButton>
      ) : (
        papers.length < count && (
          <p className="text-studio-muted mt-3 text-[13px] leading-[1.7]">
            {t("oldest", { shown: formatNumber(papers.length, locale) })}
          </p>
        )
      )}
    </StudioPanel>
  );
}

/* ─── The rows ────────────────────────────────────────────────────────────────────────────── */

function QuizRows({
  quizzes,
  nameOf,
  onEdit,
  onDelete,
  onCopy,
}: {
  quizzes: QuizRow[];
  nameOf: (quiz: QuizRow) => string;
  onEdit: (quiz: QuizRow) => void;
  onDelete: (quiz: QuizRow) => void;
  onCopy: (quiz: QuizRow, to: "course" | "bank") => void;
}) {
  const t = useTranslations("studio.quizzes");
  const tQuiz = useTranslations("courses.quiz");
  const tQuizzes = useTranslations("courses.quizzes");
  const tCourses = useTranslations("studio.courses");
  const tTools = useTranslations("studio.tools");
  const locale = useLocale();
  const router = useRouter();
  const { can } = useAuth();
  const canManage = can("course.manage");

  const cells = quizzes.map((quiz) => {
    const name = nameOf(quiz);
    const href = `/lms/quizzes/${quiz.id}`;
    const rate = passRate(quiz.passed_count, quiz.attempt_count - quiz.waiting_count);
    const unattached = quiz.lesson_id === null;
    return {
      quiz,
      name: (
        <Link
          href={href}
          className="studio-focus text-studio-ink hover:text-studio-blue inline-flex min-h-10 items-center rounded-[4px] text-[15px] leading-[1.6] font-bold [overflow-wrap:anywhere]"
        >
          <bdi>{name}</bdi>
        </Link>
      ),
      where: (
        <>
          <bdi>{quiz.course_title}</bdi>
          {quiz.kind === "ASSIGNMENT" && ` · ${t("builder.kind.ASSIGNMENT")}`}
          {quiz.lesson_type !== null && quiz.lesson_type !== "QUIZ" && ` · ${t("lessonQuestions")}`}
        </>
      ),
      // Both mean the same to the trainer: no learner can take it as it stands.
      warning: unattached
        ? tQuizzes("unattached")
        : quiz.question_count === 0
          ? t("noQuestions")
          : null,
      questions: (
        <>
          {formatNumber(quiz.question_count, locale)}
          {quiz.drawn_count > 0 && (
            <span className="text-studio-muted block text-[13px] font-normal">
              {t("drawnOfThem", { count: quiz.drawn_count })}
            </span>
          )}
        </>
      ),
      attempts:
        quiz.attempt_count === 0 ? (
          t("noAttempts")
        ) : (
          <>
            {formatNumber(quiz.attempt_count, locale)}
            {quiz.waiting_count > 0 && (
              <span className="text-studio-wait block text-[13px] font-normal">
                {t("waiting.ofThem", { count: quiz.waiting_count })}
              </span>
            )}
          </>
        ),
      rate:
        rate === null ? (
          "—"
        ) : (
          <>
            {rate}%
            <span className="text-studio-muted block text-[13px] font-normal">
              {t("average", { score: quiz.avg_score ?? 0 })}
            </span>
          </>
        ),
      actions: (
        <>
          {canManage ? (
            <StudioButton
              kind="soft"
              size="sm"
              icon={Pencil}
              onClick={() => onEdit(quiz)}
              aria-label={t("editNamed", { title: name })}
            >
              {tQuiz("editQuestions")}
            </StudioButton>
          ) : (
            <StudioButton
              kind="soft"
              size="sm"
              href={href}
              aria-label={tCourses("openNamed", { title: name })}
            >
              {tQuizzes("results")}
            </StudioButton>
          )}
          <StudioMenu
            label={tCourses("menu", { title: name })}
            groups={[
              [
                {
                  icon: ChartColumn,
                  label: tQuizzes("results"),
                  onClick: () => router.push(href),
                },
                {
                  icon: Clapperboard,
                  label: tQuizzes("openCourse"),
                  onClick: () => router.push(`/lms/courses/${quiz.course_id}`),
                },
              ],
              canManage
                ? [
                    {
                      icon: Copy,
                      label: t("copy.course.action"),
                      onClick: () => onCopy(quiz, "course"),
                    },
                    {
                      icon: Library,
                      label: t("copy.bank.action"),
                      // Only its own questions go: the ones it draws are in the bank already.
                      disabled: quiz.question_count - quiz.drawn_count === 0,
                      onClick: () => onCopy(quiz, "bank"),
                    },
                  ]
                : [],
              // One in a lesson goes with its lesson, or from the builder: deleting it here would leave an empty lesson.
              canManage && unattached
                ? [
                    {
                      icon: Trash2,
                      label: t("delete"),
                      destructive: true,
                      onClick: () => onDelete(quiz),
                    },
                  ]
                : [],
            ]}
          />
        </>
      ),
    };
  });

  return (
    <>
      <StudioList className="px-4 md:hidden" data-testid="studio-quizzes-cards">
        {cells.map(({ quiz, name, where, warning, questions, attempts, rate, actions }) => (
          <li key={quiz.id} className="grid grid-cols-1 gap-2.5 py-3.5">
            <div>
              {name}
              <p className="text-studio-muted text-[13px] [overflow-wrap:anywhere]">{where}</p>
              {warning !== null && (
                <StudioChip tone="wait" className="mt-1.5">
                  {warning}
                </StudioChip>
              )}
            </div>
            <dl className="grid grid-cols-3 gap-2 text-[13px]">
              <StudioFact label={tQuizzes("col.questions")}>{questions}</StudioFact>
              <StudioFact label={tQuizzes("col.attempts")}>{attempts}</StudioFact>
              <StudioFact label={tQuizzes("col.passRate")}>{rate}</StudioFact>
            </dl>
            <div className="flex items-center justify-between gap-2">{actions}</div>
          </li>
        ))}
      </StudioList>

      <div className="hidden md:block" data-testid="studio-quizzes-table">
        <StudioTable
          caption={tQuizzes("title")}
          head={
            <>
              <StudioTh className={STUDIO_CELL}>{tQuizzes("col.quiz")}</StudioTh>
              <StudioTh end className={STUDIO_CELL}>
                {tQuizzes("col.questions")}
              </StudioTh>
              <StudioTh end className={STUDIO_CELL}>
                {tQuizzes("col.attempts")}
              </StudioTh>
              <StudioTh end className={STUDIO_CELL}>
                {tQuizzes("col.passRate")}
              </StudioTh>
              <StudioTh className={STUDIO_CELL}>
                <span className="sr-only">{tTools("actions")}</span>
              </StudioTh>
            </>
          }
        >
          {cells.map(({ quiz, name, where, warning, questions, attempts, rate, actions }) => (
            <StudioTr key={quiz.id}>
              <StudioTd className={STUDIO_CELL}>
                <span className="block min-w-[13rem]">
                  {name}
                  <span className="text-studio-muted block text-[13px] [overflow-wrap:anywhere]">
                    {where}
                  </span>
                  {warning !== null && (
                    <StudioChip tone="wait" className="mt-1.5">
                      {warning}
                    </StudioChip>
                  )}
                </span>
              </StudioTd>
              <StudioTd end className={STUDIO_CELL}>
                {questions}
              </StudioTd>
              <StudioTd end className={STUDIO_CELL}>
                {attempts}
              </StudioTd>
              <StudioTd end className={cn(STUDIO_CELL, "font-bold")}>
                {rate}
              </StudioTd>
              <StudioTd className={STUDIO_CELL}>
                <span className="flex items-center justify-end gap-1">{actions}</span>
              </StudioTd>
            </StudioTr>
          ))}
        </StudioTable>
      </div>
    </>
  );
}
