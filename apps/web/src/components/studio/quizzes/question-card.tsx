"use client";

import { ArrowDown, ArrowUp, Lightbulb, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import {
  QUIZ_LIMITS,
  type DraftQuestion,
  type QuestionDraftsState,
  type QuestionProblem,
} from "@/components/courses/use-question-drafts";
import { CHOICE_TYPES, QUESTION_TYPES, type QuestionType } from "@/lib/api";
import { cn } from "@/lib/utils";
import { StudioButton, StudioIconButton } from "../button";
import { fieldClass, StudioField, textareaFieldClass } from "../courses/fields";
import { ChoiceEditor, SpecEditor } from "./answer-editors";
import { StudioFileButton, StudioMediaShown } from "./quiz-media";

/**
 * One question being written: its words, its type, its points, its answers, a picture or a sound, and
 * an explanation. The quiz builder lists them; the question bank opens one alone (`alone`), with its
 * category and difficulty in `children`.
 */
export function QuestionCard({
  quiz,
  question: q,
  index,
  problems,
  autoFocus,
  alone = false,
  children,
}: {
  quiz: QuestionDraftsState;
  question: DraftQuestion;
  index: number;
  problems: QuestionProblem[];
  autoFocus: boolean;
  /** The only question on its page: it has no number, no place to move to and nothing to be removed from. */
  alone?: boolean;
  /** What its keeper adds between the type and the answers. */
  children?: ReactNode;
}) {
  const t = useTranslations("studio.quizzes.builder");
  const id = useId();
  const n = index + 1;
  const last = quiz.questions.length - 1;
  const card = useRef<HTMLElement>(null);
  const [explaining, setExplaining] = useState(q.explanation !== undefined);
  /** Which way it was just moved: its button may be off at the end of the list, so the other takes the focus. */
  const [moved, setMoved] = useState<"up" | "down" | null>(null);
  useEffect(() => {
    if (moved === null) return;
    const button = (way: string) =>
      card.current?.querySelector<HTMLButtonElement>(`[data-move="${way}"]:not(:disabled)`);
    (button(moved) ?? button(moved === "up" ? "down" : "up"))?.focus();
    setMoved(null);
  }, [moved]);
  const move = (way: "up" | "down") => {
    quiz.moveQuestion(index, way === "up" ? index - 1 : index + 1);
    setMoved(way);
  };

  const Card = alone ? "div" : "li";

  return (
    <Card
      // One ref for either element: only its buttons are looked for.
      ref={card as never}
      data-part={q.key}
      data-testid="quiz-question"
      aria-labelledby={alone ? undefined : `${id}-n`}
      className={cn(
        "grid min-w-0 grid-cols-1 gap-4",
        !alone && "border-studio-rule rounded-studio border p-3.5 sm:p-5",
        !alone && problems.length > 0 && "border-studio-bad",
      )}
    >
      <div className={cn("flex items-center gap-1", alone && "hidden")}>
        <h3
          id={`${id}-n`}
          className="font-studio text-studio-ink min-w-0 flex-1 text-[15px] font-[650]"
        >
          {t("question", { n })}
        </h3>
        {last > 0 && (
          <>
            <StudioIconButton
              icon={ArrowUp}
              label={t("moveUp", { n })}
              data-move="up"
              disabled={index === 0}
              onClick={() => move("up")}
              className="disabled:opacity-40"
            />
            <StudioIconButton
              icon={ArrowDown}
              label={t("moveDown", { n })}
              data-move="down"
              disabled={index === last}
              onClick={() => move("down")}
              className="disabled:opacity-40"
            />
          </>
        )}
        <StudioIconButton
          icon={Trash2}
          label={t("remove", { n })}
          onClick={() => quiz.removeQuestion(index)}
          className="hover:text-studio-bad"
        />
      </div>

      <StudioField label={t("prompt")}>
        {(field) => (
          <textarea
            {...field}
            rows={2}
            autoFocus={autoFocus}
            maxLength={QUIZ_LIMITS.prompt}
            value={q.prompt}
            onChange={(e) => quiz.setPrompt(index, e.target.value)}
            className={textareaFieldClass}
          />
        )}
      </StudioField>

      {q.media && (
        <StudioMediaShown
          media={q.media}
          alt={t("media.question")}
          removeLabel={t("media.remove", { n })}
          onRemove={() => quiz.setMedia(q.key, null)}
        />
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <StudioField label={t("type")}>
          {(field) => (
            <select
              {...field}
              value={q.type}
              onChange={(e) => quiz.setType(index, e.target.value as QuestionType)}
              className={fieldClass}
            >
              {QUESTION_TYPES.map((type) => (
                <option key={type} value={type}>
                  {t(`types.${type}`)}
                </option>
              ))}
            </select>
          )}
        </StudioField>
        <StudioField label={t("pointsLabel")}>
          {(field) => (
            <input
              {...field}
              type="number"
              inputMode="numeric"
              min={1}
              max={QUIZ_LIMITS.points}
              value={q.points}
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => quiz.setPoints(index, e.target.value)}
              className={fieldClass}
            />
          )}
        </StudioField>
      </div>

      {children}

      {CHOICE_TYPES.includes(q.type) ? (
        <ChoiceEditor quiz={quiz} question={q} index={index} />
      ) : (
        <SpecEditor quiz={quiz} question={q} index={index} />
      )}

      {explaining ? (
        <StudioField label={t("explanation")} hint={t("explanationHint")}>
          {(field) => (
            <textarea
              {...field}
              rows={2}
              autoFocus={q.explanation === undefined}
              maxLength={QUIZ_LIMITS.explanation}
              value={q.explanation ?? ""}
              onChange={(e) => quiz.setExplanation(index, e.target.value)}
              className={textareaFieldClass}
            />
          )}
        </StudioField>
      ) : null}
      {(!explaining || !q.media) && (
        <div className="flex flex-wrap items-center gap-1">
          {!explaining && (
            <StudioButton
              kind="quiet"
              size="sm"
              icon={Lightbulb}
              onClick={() => setExplaining(true)}
              aria-label={t("explainNamed", { n })}
            >
              {t("explain")}
            </StudioButton>
          )}
          {!q.media &&
            (["IMAGE", "AUDIO"] as const).map((kind) => (
              <StudioFileButton
                key={kind}
                kind={kind}
                label={t(`media.${kind}`)}
                name={t(`media.${kind}_named`, { n })}
                onFile={(media) => quiz.setMedia(q.key, media)}
                onBusy={quiz.setUploading}
              />
            ))}
        </div>
      )}

      {problems.length > 0 && (
        <ul
          role="alert"
          className="text-studio-bad grid grid-cols-1 gap-0.5 text-[13px] leading-[1.7] font-bold"
        >
          {problems.map((p) => (
            <li key={p}>{t(`missing.${p}`)}</li>
          ))}
        </ul>
      )}
    </Card>
  );
}
