"use client";

import { GripVertical, ListChecks, Plus, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { Field, inputClass, selectClass } from "@/components/courses/form-bits";
import { EmptyState, Sk } from "@/components/courses/lms-ui";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useQuizBuilder } from "@/components/courses/use-quiz-builder";
import { QUESTION_TYPES, type QuestionType } from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * The quiz builder (docs/lms/04). Loads a quiz by id, edits its pass mark, attempt limit and
 * questions/options, and saves the whole thing (the API replaces questions atomically). Correct
 * answers are marked with a radio (SINGLE / TRUE_FALSE) or checkboxes (MULTIPLE), and the marked
 * option is tinted green so a long quiz can be proof-read at a glance.
 *
 * `lessonTitle` switches it to a lesson's optional questions: `quizId` may then be null (the lesson
 * has none yet) and `ensureQuizId` attaches a quiz on the first save — so opening and cancelling
 * leaves nothing behind — and a saved set can be removed outright.
 */
export function QuizBuilder({
  courseId,
  quizId,
  ensureQuizId,
  lessonTitle,
  onClose,
  onSaved,
}: {
  courseId: string;
  quizId: string | null;
  ensureQuizId?: () => Promise<string>;
  lessonTitle?: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("courses.quiz");
  const forLesson = lessonTitle !== undefined;
  const quiz = useQuizBuilder({ courseId, quizId, ensureQuizId, onSaved });
  const { loading, loadFailed, busy, error, questions, totalPoints, addQuestion } = quiz;

  const valid =
    questions.length > 0 &&
    questions.every(
      (q) =>
        q.prompt.trim() !== "" &&
        q.options.length >= 2 &&
        q.options.every((o) => o.text.trim() !== "") &&
        (q.type === "MULTIPLE"
          ? q.options.some((o) => o.is_correct)
          : q.options.filter((o) => o.is_correct).length === 1),
    );

  return (
    <Modal
      open
      onClose={onClose}
      title={forLesson ? t("lessonTitle", { lesson: lessonTitle }) : t("title")}
      description={
        loading || loadFailed
          ? undefined
          : t("summary", { questions: questions.length, points: totalPoints })
      }
      size="lg"
      footer={
        <>
          {forLesson && quizId !== null && (
            <Button
              type="button"
              variant="ghost"
              className="text-destructive me-auto"
              onClick={() => void quiz.remove()}
              disabled={busy || loading || loadFailed}
            >
              <Trash2 /> {t("removeAll")}
            </Button>
          )}
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {t("cancel")}
          </Button>
          <Button
            type="button"
            onClick={() => void quiz.submit()}
            disabled={busy || loading || loadFailed || !valid}
          >
            {t("save")}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {error && <AlertBanner variant="error" message={error} />}

        {loading ? (
          <div className="space-y-3">
            <Sk className="h-16 rounded-xl" />
            <Sk className="h-32 rounded-xl" />
            <Sk className="h-32 rounded-xl" />
          </div>
        ) : loadFailed ? null : (
          <>
            <div className="bg-muted/40 grid grid-cols-1 gap-4 rounded-xl p-3 sm:grid-cols-2">
              <Field label={t("passMark")}>
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={Number(quiz.passMark)}
                  onChange={(e) =>
                    quiz.setPassMark(String(Math.max(0, Math.min(100, Number(e.target.value)))))
                  }
                  className={inputClass}
                />
              </Field>
              <Field label={t("maxAttempts")}>
                <input
                  type="number"
                  min={1}
                  placeholder={t("unlimited")}
                  value={quiz.maxAttempts}
                  onChange={(e) => quiz.setMaxAttempts(e.target.value)}
                  className={inputClass}
                />
              </Field>
            </div>

            {questions.length === 0 ? (
              <EmptyState
                Icon={ListChecks}
                color="emerald"
                title={t("noQuestions")}
                description={forLesson ? t("lessonHint") : t("noQuestionsHint")}
                action={
                  <Button type="button" onClick={addQuestion}>
                    <Plus /> {t("addQuestion")}
                  </Button>
                }
              />
            ) : (
              questions.map((q, i) => (
                <div
                  key={q.key}
                  className="bg-card space-y-3 rounded-xl border p-3 shadow-sm transition-shadow focus-within:shadow-md"
                >
                  <div className="flex items-start gap-2">
                    <span className="text-muted-foreground mt-2 flex shrink-0 items-center gap-1 text-xs font-semibold tabular-nums">
                      <GripVertical className="size-3.5 opacity-40" aria-hidden />
                      {i + 1}
                    </span>
                    <input
                      value={q.prompt}
                      onChange={(e) => quiz.setPrompt(i, e.target.value)}
                      placeholder={t("prompt")}
                      className={cn(inputClass, "flex-1 font-medium")}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="mt-1"
                      aria-label={t("removeQuestion")}
                      onClick={() => quiz.removeQuestion(i)}
                    >
                      <Trash2 className="text-destructive" />
                    </Button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 ps-7">
                    <select
                      value={q.type}
                      onChange={(e) => quiz.setType(i, e.target.value as QuestionType)}
                      className={cn(selectClass, "h-8 w-auto text-xs")}
                    >
                      {QUESTION_TYPES.map((ty) => (
                        <option key={ty} value={ty}>
                          {t(`types.${ty}`)}
                        </option>
                      ))}
                    </select>
                    <label className="text-muted-foreground flex items-center gap-1.5 text-xs">
                      {t("points")}
                      <input
                        type="number"
                        min={1}
                        value={Number(q.points)}
                        onChange={(e) =>
                          quiz.setPoints(i, String(Math.max(1, Number(e.target.value))))
                        }
                        className={cn(inputClass, "h-8 w-16 text-xs")}
                      />
                    </label>
                  </div>

                  <ul className="space-y-1.5 ps-7">
                    {q.options.map((o, oi) => (
                      <li
                        key={o.key}
                        className={cn(
                          "flex items-center gap-2 rounded-lg border p-1.5 transition-colors",
                          o.is_correct
                            ? "border-emerald-300/60 bg-emerald-50/60 dark:border-emerald-800/50 dark:bg-emerald-950/25"
                            : "border-transparent",
                        )}
                      >
                        <input
                          type={q.type === "MULTIPLE" ? "checkbox" : "radio"}
                          name={`correct-${i}`}
                          checked={o.is_correct}
                          onChange={(e) => quiz.setOption(i, oi, { is_correct: e.target.checked })}
                          aria-label={t("markCorrect")}
                          className="accent-primary ms-1 size-4 shrink-0 cursor-pointer"
                        />
                        <input
                          value={o.text}
                          disabled={q.type === "TRUE_FALSE"}
                          onChange={(e) => quiz.setOption(i, oi, { text: e.target.value })}
                          placeholder={t("option")}
                          className={cn(inputClass, "h-8 flex-1 border-transparent bg-transparent")}
                        />
                        {q.type !== "TRUE_FALSE" && q.options.length > 2 && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={t("removeOption")}
                            onClick={() => quiz.removeOption(i, oi)}
                          >
                            <Trash2 className="size-3.5 opacity-60" />
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>

                  {q.type !== "TRUE_FALSE" && q.options.length < 10 && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="ms-7"
                      onClick={() => quiz.addOption(i)}
                    >
                      <Plus /> {t("addOption")}
                    </Button>
                  )}
                </div>
              ))
            )}

            {questions.length > 0 && (
              <Button type="button" variant="outline" className="w-full" onClick={addQuestion}>
                <Plus /> {t("addQuestion")}
              </Button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
