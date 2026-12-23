"use client";

import {
  ArrowRight,
  CircleHelp,
  Clapperboard,
  Download,
  ListChecks,
  Lock,
  Pencil,
  Users,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useFlash } from "@/components/courses/use-flash";
import { passRate, quizName, useQuizResults } from "@/components/courses/use-quizzes";
import { listQuizAttempts, type QuizAttemptRow, type QuizResults } from "@/lib/api";
import { exportRowsToExcel } from "@/lib/export-excel";
import { isHandMarked } from "@/lib/learn-api";
import { formatNumber } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import { StudioButton, StudioIconButton } from "../button";
import { StudioChip, StudioEmpty, StudioMeter, StudioNote, StudioSkeleton } from "../feedback";
import { StudioInitial, StudioList } from "../list";
import { STUDIO_CELL } from "../list-states";
import { StudioPageHeader, StudioPanel } from "../panel";
import { useStudioData } from "../studio-data";
import { StudioTable, StudioTd, StudioTh, StudioTr } from "../table";
import { StudioQuizPaper } from "./paper-dialog";
import { StudioQuizBuilder } from "./quiz-builder-dialog";

/**
 * `/lms/quizzes/[id]` in the studio, in the order a trainer asks: how they did overall, which question
 * trips them up, then each attempt.
 */
export function StudioQuizResults({ quizId }: { quizId: string }) {
  const t = useTranslations("studio.quizzes");
  const tQuizzes = useTranslations("courses.quizzes");
  const tCourses = useTranslations("courses");
  const tRetry = useTranslations("studio.overview.sales");
  const router = useRouter();
  const { can } = useAuth();
  const allowed = can("course.read");
  const { data, failed, notFound, refresh } = useQuizResults(quizId, { enabled: allowed });
  const { flash, show, dismiss } = useFlash();
  const { refresh: refreshStudio } = useStudioData();
  const [building, setBuilding] = useState(false);
  /** The attempt whose paper is open. */
  const [reading, setReading] = useState<string | null>(null);

  if (!allowed) return <StudioEmpty icon={Lock} title={tCourses("noAccess")} />;
  if (notFound) {
    return (
      <StudioEmpty
        icon={ListChecks}
        title={t("notFound")}
        hint={t("notFoundHint")}
        action={<StudioButton href="/lms/quizzes">{t("back")}</StudioButton>}
      />
    );
  }
  if (data === null) {
    return failed ? (
      <StudioNote
        tone="bad"
        data-testid="quiz-results-failed"
        action={
          <StudioButton size="sm" onClick={refresh}>
            {tRetry("retry")}
          </StudioButton>
        }
      >
        {t("resultsFailed")}
      </StudioNote>
    ) : (
      <div className="grid grid-cols-1 gap-5" data-testid="quiz-results-loading">
        <StudioSkeleton className="h-10 w-60" />
        <StudioSkeleton className="rounded-studio h-24 w-full" />
        <StudioSkeleton className="rounded-studio h-64 w-full" />
      </div>
    );
  }

  const { quiz, summary } = data;
  const name = quizName(quiz, tQuizzes("untitled"));
  /** A paper was marked or deleted: the sidebar counts the ones that wait too. */
  const changed = () => {
    refresh();
    refreshStudio();
  };

  return (
    <div data-testid="studio-quiz-results">
      <div className="flex items-start gap-1">
        <StudioIconButton
          icon={ArrowRight}
          label={t("back")}
          onClick={() => router.push("/lms/quizzes")}
          className="-ms-2 mt-[-3px] md:mt-px ltr:[&_svg]:rotate-180"
        />
        <StudioPageHeader
          title={name}
          subtitle={<bdi>{quiz.course_title}</bdi>}
          action={
            <>
              <StudioButton icon={Clapperboard} href={`/lms/courses/${quiz.course_id}`}>
                {tQuizzes("openCourse")}
              </StudioButton>
              {can("course.manage") && (
                <StudioButton
                  kind="primary"
                  icon={Pencil}
                  onClick={() => {
                    dismiss();
                    setBuilding(true);
                  }}
                  data-testid="edit-quiz"
                >
                  {t("editQuestions")}
                </StudioButton>
              )}
            </>
          }
          className="min-w-0 flex-1"
        />
      </div>

      {flash !== null && (
        <StudioNote className="mb-[14px] md:mb-5" data-testid="quiz-results-alert">
          {flash.message}
        </StudioNote>
      )}

      <div className="grid grid-cols-1 gap-[14px] md:gap-5">
        <Figures data={data} />
        <Questions data={data} />
        <Attempts
          data={data}
          name={name}
          onRead={(id) => {
            dismiss();
            setReading(id);
          }}
        />
      </div>

      {reading !== null && (
        <StudioQuizPaper
          key={reading}
          attemptId={reading}
          quizName={name}
          onClose={() => setReading(null)}
          onChanged={changed}
          onDeleted={() => {
            setReading(null);
            changed();
            show("success", t("paper.deleted"));
          }}
        />
      )}

      {building && (
        <StudioQuizBuilder
          courseId={quiz.course_id}
          quizId={quiz.id}
          attemptCount={summary.attempts}
          // No "remove the questions" here: this page is about the quiz it would delete.
          name={name}
          onClose={() => setBuilding(false)}
          onSaved={() => {
            setBuilding(false);
            refresh();
            show("success", tCourses("alerts.saved"));
          }}
        />
      )}
    </div>
  );
}

function Figures({ data: { quiz, summary } }: { data: QuizResults }) {
  const t = useTranslations("studio.quizzes");
  const tQuizzes = useTranslations("courses.quizzes");
  const locale = useLocale();
  const rate = passRate(summary.passed, summary.attempts - summary.waiting);
  const figures = [
    [tQuizzes("stats.attempts"), formatNumber(summary.attempts, locale)],
    [tQuizzes("stats.learners"), formatNumber(summary.learners, locale)],
    [tQuizzes("stats.passRate"), rate === null ? "—" : `${rate}%`],
    [tQuizzes("stats.avgScore"), summary.avg_score === null ? "—" : `${summary.avg_score}%`],
  ] as const;

  return (
    <StudioPanel>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-5 md:grid-cols-4" data-testid="quiz-figures">
        {figures.map(([label, value]) => (
          <div key={label} className="flex min-w-0 flex-col-reverse justify-end">
            <dt className="text-studio-muted text-[13px]">{label}</dt>
            <dd className="font-studio text-studio-ink text-[24px] leading-[1.5] font-[650] tabular-nums">
              {value}
            </dd>
          </div>
        ))}
      </dl>
      <p className="border-studio-rule text-studio-muted mt-4 border-t pt-3 text-[13px] leading-[1.7]">
        {t("passMark", { mark: quiz.pass_mark })}
        {summary.learners > 0 &&
          ` ${t("passedLearners", { passed: summary.passed_learners, total: summary.learners })}`}
        {summary.waiting > 0 && (
          <b className="text-studio-wait"> {t("waiting.inFigures", { count: summary.waiting })}</b>
        )}
      </p>
    </StudioPanel>
  );
}

function Questions({ data: { questions, summary } }: { data: QuizResults }) {
  const t = useTranslations("studio.quizzes");
  const tBuilder = useTranslations("studio.quizzes.builder");
  const tQuizzes = useTranslations("courses.quizzes");
  // A question added later was not on the papers from before it. One drawn from the bank is on some papers by design.
  const rewritten = questions.some((q) => !q.drawn && q.asked < summary.attempts);

  return (
    <StudioPanel title={tQuizzes("questionBreakdown")} data-testid="quiz-questions">
      {questions.length === 0 ? (
        <StudioEmpty
          compact
          icon={CircleHelp}
          title={t("noQuestionsYet")}
          hint={t("noQuestionsYetHint")}
        />
      ) : (
        <>
          {summary.attempts > 0 && rewritten && (
            <StudioNote className="mb-2">{t("rewritten")}</StudioNote>
          )}
          <ol className="divide-studio-rule divide-y">
            {questions.map((q, i) => {
              const sentence = isHandMarked(q)
                ? t("averageShare", { count: q.attempts })
                : t("correct", {
                    of: tQuizzes("correctOf", { correct: q.correct_count, total: q.attempts }),
                  });
              return (
                <li
                  key={q.id}
                  className="grid grid-cols-1 gap-2 py-3.5 sm:grid-cols-[minmax(0,1fr)_10rem] sm:items-center sm:gap-6"
                >
                  <div className="min-w-0">
                    <p className="text-studio-ink text-sm leading-[1.7] font-bold [overflow-wrap:anywhere]">
                      {i + 1}. <bdi>{q.prompt}</bdi>
                    </p>
                    <p className="text-studio-muted text-[13px]">
                      {tBuilder(`types.${q.type}`)} · {tBuilder("points", { count: q.points })}
                      {q.drawn && ` · ${t("fromBank")}`}
                    </p>
                  </div>
                  {q.correct_rate === null ? (
                    <p className="text-studio-muted text-[13px]">{t("noAnswers")}</p>
                  ) : (
                    <div className="grid grid-cols-1 gap-1.5">
                      <p className="text-studio-ink flex items-baseline justify-between gap-3 text-sm font-bold">
                        <span>{q.correct_rate}%</span>
                        <span className="text-studio-muted text-[13px] font-normal">
                          {sentence}
                        </span>
                      </p>
                      <StudioMeter
                        goal
                        value={q.correct_rate}
                        max={100}
                        label={sentence}
                      />
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
        </>
      )}
    </StudioPanel>
  );
}

function Attempts({
  data: { quiz, attempts, attempts_truncated, summary },
  name,
  onRead,
}: {
  data: QuizResults;
  /** What the quiz is called: the file is named after it. */
  name: string;
  onRead: (attemptId: string) => void;
}) {
  const t = useTranslations("studio.quizzes");
  const tQuizzes = useTranslations("courses.quizzes");
  const tSales = useTranslations("courses.sales");
  const locale = useLocale();
  const { session } = useAuth();
  const moment = new Intl.DateTimeFormat(numeralLocale(locale), {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: session?.academy?.timezone,
  });
  const [file, setFile] = useState<"idle" | "making" | "failed" | "cut">("idle");

  /** Every attempt, not only the latest ones shown here. */
  async function download() {
    setFile("making");
    try {
      const all = await listQuizAttempts(quiz.id);
      const at = (iso: string | null) => (iso === null ? "" : moment.format(new Date(iso)));
      await exportRowsToExcel({
        fileName: `quiz-results-${new Date().toISOString().slice(0, 10)}`,
        // Excel refuses these in a sheet's name.
        sheetName: name.replace(/[\\/?*:[\]]/g, " "),
        rightToLeft: locale === "ar",
        rows: all.attempts,
        columns: [
          { header: tQuizzes("col.learner"), value: (a) => a.learner_name, width: 28 },
          { header: tSales("col.email"), value: (a) => a.learner_email, width: 30 },
          { header: tSales("col.phone"), value: (a) => a.learner_phone },
          { header: `${tQuizzes("col.score")} (%)`, value: (a) => a.score, numeric: true, width: 14 },
          {
            header: tQuizzes("col.outcome"),
            value: (a) =>
              [
                a.grading === "PENDING" ? t("waiting.chip") : t(a.passed ? "passed" : "notPassed"),
                a.timed_out && t("paper.timedOut"),
              ]
                .filter(Boolean)
                .join("، "),
            width: 20,
          },
          { header: t("paper.startedAt"), value: (a) => at(a.started_at) },
          { header: tQuizzes("col.submitted"), value: (a) => at(a.submitted_at) },
        ],
      });
      setFile(all.truncated ? "cut" : "idle");
    } catch {
      setFile("failed");
    }
  }

  const open = (a: QuizAttemptRow) => (
    <StudioButton
      kind="soft"
      size="sm"
      onClick={() => onRead(a.id)}
      aria-label={t("paper.openNamed", { name: a.learner_name })}
    >
      {t("paper.open")}
    </StudioButton>
  );
  const outcome = (a: QuizAttemptRow) => (
    <span className="flex flex-wrap items-center gap-1.5">
      {a.grading === "PENDING" ? (
        <StudioChip tone="wait">{t("waiting.chip")}</StudioChip>
      ) : (
        <StudioChip tone={a.passed ? "ok" : "bad"}>{t(a.passed ? "passed" : "notPassed")}</StudioChip>
      )}
      {a.timed_out && <StudioChip tone="wait">{t("paper.timedOut")}</StudioChip>}
    </span>
  );
  const score = (a: QuizAttemptRow) => (a.score === null ? "—" : `${a.score}%`);
  const when = (a: QuizAttemptRow) =>
    a.submitted_at === null ? "—" : moment.format(new Date(a.submitted_at));
  const person = (a: QuizAttemptRow) => (
    <span className="flex min-w-0 flex-1 items-center gap-3">
      <StudioInitial name={a.learner_name} />
      <span className="min-w-0">
        <span className="text-studio-ink block font-bold [overflow-wrap:anywhere]">
          <bdi>{a.learner_name}</bdi>
        </span>
        <span className="text-studio-muted block text-[13px] [overflow-wrap:anywhere]">
          <bdi>{a.learner_email}</bdi>
        </span>
      </span>
    </span>
  );

  return (
    <StudioPanel
      flush
      title={tQuizzes("attemptsTitle")}
      aside={
        attempts.length > 0 && (
          <StudioButton
            size="sm"
            icon={Download}
            disabled={file === "making"}
            onClick={() => void download()}
            data-testid="quiz-attempts-export"
          >
            {tSales(file === "making" ? "exporting" : "export")}
          </StudioButton>
        )
      }
      data-testid="quiz-attempts"
    >
      {(file === "failed" || file === "cut") && (
        <StudioNote tone={file === "failed" ? "bad" : "wait"} className="mx-4 mb-3 md:mx-6">
          {t(`file.${file}`)}
        </StudioNote>
      )}
      {attempts.length === 0 ? (
        <div className="px-4 pb-4 md:px-6 md:pb-6">
          <StudioEmpty
            compact
            icon={Users}
            title={tQuizzes("noAttempts")}
            hint={t("noAttemptsHint")}
          />
        </div>
      ) : (
        <>
          <StudioList className="px-4 md:hidden" data-testid="quiz-attempts-cards">
            {attempts.map((a) => (
              <li key={a.id} className="grid grid-cols-1 gap-2 py-3.5 text-sm">
                {person(a)}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <b className="text-studio-ink">{score(a)}</b>
                  {outcome(a)}
                  <span className="text-studio-muted ms-auto text-[13px]">{when(a)}</span>
                </div>
                <div>{open(a)}</div>
              </li>
            ))}
          </StudioList>
          <div className="hidden md:block" data-testid="quiz-attempts-table">
            <StudioTable
              caption={tQuizzes("attemptsTitle")}
              head={
                <>
                  <StudioTh className={STUDIO_CELL}>{tQuizzes("col.learner")}</StudioTh>
                  <StudioTh end className={STUDIO_CELL}>
                    {tQuizzes("col.score")}
                  </StudioTh>
                  <StudioTh className={STUDIO_CELL}>{tQuizzes("col.outcome")}</StudioTh>
                  <StudioTh className={STUDIO_CELL}>{tQuizzes("col.submitted")}</StudioTh>
                  <StudioTh className={STUDIO_CELL}>
                    <span className="sr-only">{t("paper.open")}</span>
                  </StudioTh>
                </>
              }
            >
              {attempts.map((a) => (
                <StudioTr key={a.id}>
                  <StudioTd className={STUDIO_CELL}>{person(a)}</StudioTd>
                  <StudioTd end className={STUDIO_CELL}>
                    <b>{score(a)}</b>
                  </StudioTd>
                  <StudioTd className={STUDIO_CELL}>{outcome(a)}</StudioTd>
                  <StudioTd className={STUDIO_CELL}>
                    <span className="text-studio-muted whitespace-nowrap">{when(a)}</span>
                  </StudioTd>
                  <StudioTd end className={STUDIO_CELL}>
                    {open(a)}
                  </StudioTd>
                </StudioTr>
              ))}
            </StudioTable>
          </div>
          {attempts_truncated && (
            <p className="border-studio-rule text-studio-muted border-t px-4 py-3 text-[13px] leading-[1.7] md:px-6">
              {tQuizzes("truncated", {
                shown: formatNumber(attempts.length, locale),
                total: formatNumber(summary.attempts, locale),
              })}
            </p>
          )}
        </>
      )}
    </StudioPanel>
  );
}
