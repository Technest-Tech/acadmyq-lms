"use client";

import { ChartColumn, Clapperboard, ListChecks, Lock, Pencil, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useFlash } from "@/components/courses/use-flash";
import { passRate, quizName, useQuizzesList } from "@/components/courses/use-quizzes";
import type { QuizRow } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { ConfirmDialog } from "../courses/confirm-dialog";
import { StudioChip, StudioEmpty, StudioNote } from "../feedback";
import { StudioList } from "../list";
import {
  STUDIO_CELL,
  StudioFact,
  StudioListFailed,
  StudioListLoading,
  StudioNoMatch,
} from "../list-states";
import { StudioMenu } from "../menu";
import { StudioPageHeader, StudioPanel } from "../panel";
import { StudioTable, StudioTd, StudioTh, StudioTr } from "../table";
import { StudioSearch } from "../toolbar";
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
 * `/lms/quizzes` in the studio: every quiz across the courses, how many tried it and how many passed.
 * Its questions are written here too, in the same builder the course editor opens.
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
  const { flash, show, dismiss } = useFlash();
  const [building, setBuilding] = useState<QuizRow | null>(null);
  const [deleting, setDeleting] = useState<QuizRow | null>(null);

  if (!allowed) return <StudioEmpty icon={Lock} title={tCourses("noAccess")} />;

  const { rows, visible, loading, failed, stats } = list;
  const none = rows.length === 0;
  const nameOf = (quiz: QuizRow) => quizName(quiz, tQuizzes("untitled"));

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
            />
          </div>
        )}
      </StudioPanel>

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

/* ─── The rows ────────────────────────────────────────────────────────────────────────────── */

function QuizRows({
  quizzes,
  nameOf,
  onEdit,
  onDelete,
}: {
  quizzes: QuizRow[];
  nameOf: (quiz: QuizRow) => string;
  onEdit: (quiz: QuizRow) => void;
  onDelete: (quiz: QuizRow) => void;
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
    const rate = passRate(quiz.passed_count, quiz.attempt_count);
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
          {quiz.lesson_type !== null && quiz.lesson_type !== "QUIZ" && ` · ${t("lessonQuestions")}`}
        </>
      ),
      // Both mean the same to the trainer: no learner can take it as it stands.
      warning: unattached
        ? tQuizzes("unattached")
        : quiz.question_count === 0
          ? t("noQuestions")
          : null,
      questions: formatNumber(quiz.question_count, locale),
      attempts:
        quiz.attempt_count === 0 ? t("noAttempts") : formatNumber(quiz.attempt_count, locale),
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
                { icon: ChartColumn, label: tQuizzes("results"), onClick: () => router.push(href) },
                {
                  icon: Clapperboard,
                  label: tQuizzes("openCourse"),
                  onClick: () => router.push(`/lms/courses/${quiz.course_id}`),
                },
              ],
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
