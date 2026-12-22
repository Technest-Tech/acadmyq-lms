"use client";

import { ArrowDown, ArrowUp, Loader2, Upload } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Fragment, useEffect, useRef, useState } from "react";
import { LearnQuizFile, LearnQuizMedia } from "@/components/learn/new/quiz-bits";
import { LearnNote, learnFieldClass } from "@/components/learn/new/ui";
import type { QuizState } from "@/components/learn/use-quiz";
import type { LearnQuizQuestion, QuizFileKind } from "@/lib/learn-api";
import { formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";

/**
 * What a question is answered with, by its type. The question's own words are above it, except for a
 * sentence with blanks: there the sentence is what is answered.
 */
interface AnswerProps {
  question: LearnQuizQuestion;
  quiz: QuizState;
}

/** The longest answer the server keeps for one part, and for a long answer (QuestionGrader). */
const MAX = 500;
const MAX_LONG = 20000;

/**
 * What the file picker offers for each kind. HEIC is not named on purpose: an iPhone then sends the
 * photo as a JPEG, which the trainer's browser can show.
 */
const ACCEPT: Record<QuizFileKind, string> = {
  IMAGE: "image/jpeg,image/png,image/webp,image/gif",
  PDF: "application/pdf,.pdf",
  AUDIO: "audio/*,.mp3,.m4a,.aac,.wav,.ogg,.opus",
};

export function LearnAnswer(props: AnswerProps) {
  switch (props.question.type) {
    case "TEXT":
    case "NUMBER":
      return <Typed {...props} />;
    case "LONG":
      return <Essay {...props} />;
    case "FILE":
      return <Files {...props} />;
    case "BLANKS":
      return <Blanks {...props} />;
    case "MATCH":
      return <Matching {...props} />;
    case "ORDER":
      return <Ordering {...props} />;
    default:
      return <Choices {...props} />;
  }
}

function Choices({ question, quiz }: AnswerProps) {
  const t = useTranslations("learn");
  const locale = useLocale();
  return (
    <>
      {question.type === "MULTIPLE" && (
        <p className="text-learn-muted mb-3 text-[0.9375rem]">{t("new.quiz.pickSeveral")}</p>
      )}
      <div className="space-y-2.5">
        {question.options.map((option, i) => {
          const picked = quiz.selected(question.id, option.id);
          return (
            <label
              key={option.id}
              className={cn(
                "rounded-learn-control flex min-h-13 cursor-pointer items-center gap-3.5 border px-4 py-3 leading-[1.65] transition-colors",
                picked
                  ? "border-learn-accent bg-learn-tint"
                  : "border-learn-rule-strong hover:border-learn-accent",
              )}
            >
              <input
                type={question.type === "MULTIPLE" ? "checkbox" : "radio"}
                name={`q-${question.id}`}
                checked={picked}
                onChange={() => quiz.choose(question.id, option.id, question.type)}
                className="learn-focus accent-learn-accent size-5 shrink-0"
              />
              <span className="min-w-0 flex-1 space-y-2">
                {option.media && (
                  <LearnQuizMedia
                    media={option.media}
                    small
                    // The words beside it name it; alone, its place in the list does.
                    alt={option.text ? "" : t("quiz.media.option", { n: formatNumber(i + 1, locale) })}
                  />
                )}
                {option.text && (
                  <span dir="auto" className="block break-words">
                    {option.text}
                  </span>
                )}
              </span>
            </label>
          );
        })}
      </div>
    </>
  );
}

function Typed({ question, quiz }: AnswerProps) {
  const t = useTranslations("learn.quiz.answer");
  const given = quiz.response(question.id);
  const number = question.type === "NUMBER";
  return (
    <input
      value={typeof given === "string" ? given : ""}
      onChange={(e) => quiz.respond(question.id, e.target.value)}
      dir="auto"
      inputMode={number ? "decimal" : undefined}
      maxLength={MAX}
      autoComplete="off"
      autoCapitalize="off"
      spellCheck={false}
      aria-label={t("label")}
      placeholder={t(number ? "number" : "text")}
      className={cn(learnFieldClass, "h-13 text-base", number && "max-w-60")}
    />
  );
}

function Essay({ question, quiz }: AnswerProps) {
  const t = useTranslations("learn.quiz.answer");
  const given = quiz.response(question.id);
  return (
    <textarea
      value={typeof given === "string" ? given : ""}
      onChange={(e) => quiz.respond(question.id, e.target.value)}
      dir="auto"
      rows={8}
      maxLength={MAX_LONG}
      aria-label={t("label")}
      placeholder={t("text")}
      className={cn(learnFieldClass, "block h-auto min-h-44 py-3 text-base leading-[1.8]")}
    />
  );
}

/** Files, each sent as it is chosen: the paper needs nothing more for them. */
function Files({ question, quiz }: AnswerProps) {
  const t = useTranslations("learn.quiz.files");
  const locale = useLocale();
  const { kinds = [], max_files: max = 1, max_mb: size = 0 } = question;
  const files = quiz.files(question.id);
  const sending = quiz.sending(question.id);
  const error = quiz.fileError(question.id);
  const full = files.length + sending.length >= max;
  return (
    <div className="space-y-2.5">
      {(files.length > 0 || sending.length > 0) && (
        <ul className="space-y-2.5">
          {files.map((file) => (
            <LearnQuizFile
              key={file.id}
              file={file}
              load={() => quiz.fileUrl(file.id)}
              onRemove={() => quiz.removeFile(question, file.id)}
            />
          ))}
          {sending.map((name, i) => (
            <li
              key={`${name}-${i}`}
              role="status"
              className="border-learn-rule rounded-learn-control text-learn-muted flex min-h-13 items-center gap-3 border border-dashed px-4 py-3"
            >
              <Loader2 className="size-5 shrink-0 animate-spin" aria-hidden />
              <bdi className="min-w-0 flex-1 [overflow-wrap:anywhere]">{t("sending", { name })}</bdi>
            </li>
          ))}
        </ul>
      )}
      {!full && (
        <label className="border-learn-rule-strong hover:border-learn-accent hover:bg-learn-tint rounded-learn focus-within:outline-learn-accent flex cursor-pointer flex-col items-center gap-2 border-2 border-dashed px-5 py-6 text-center transition-colors focus-within:outline-2 focus-within:outline-offset-3">
          <Upload className="text-learn-accent size-6" aria-hidden />
          <span className="font-bold">{t(files.length > 0 ? "addAnother" : "add")}</span>
          <span className="text-learn-muted max-w-md text-[0.9375rem] leading-relaxed">
            {t("hint", {
              kinds: new Intl.ListFormat(locale, { type: "disjunction" }).format(
                kinds.map((kind) => t(`kinds.${kind}`)),
              ),
              max: formatNumber(size, locale),
            })}{" "}
            {max > 1 && t("upTo", { count: max, shown: formatNumber(max, locale) })}
          </span>
          <input
            type="file"
            multiple={max > 1}
            accept={kinds.map((kind) => ACCEPT[kind]).join(",")}
            className="sr-only"
            onChange={(e) => {
              quiz.addFiles(question, [...(e.target.files ?? [])]);
              // The same file may be chosen again after it was removed.
              e.target.value = "";
            }}
          />
        </label>
      )}
      {error !== null && <LearnNote tone="bad">{error}</LearnNote>}
    </div>
  );
}

/** The sentence itself, with a field in the place of each ___. */
function Blanks({ question, quiz }: AnswerProps) {
  const t = useTranslations("learn.quiz.answer");
  const locale = useLocale();
  const given = (quiz.response(question.id) ?? {}) as Record<string, string>;
  const texts = question.prompt.split(/_{3,}/);
  return (
    <p dir="auto" className="text-lg leading-[2.9] font-bold break-words whitespace-pre-line">
      {texts.map((text, i) => {
        const blank = question.blanks?.[i];
        return (
          <Fragment key={i}>
            {text}
            {blank && i < texts.length - 1 && (
              <input
                value={given[blank.id] ?? ""}
                onChange={(e) => quiz.respond(question.id, { ...given, [blank.id]: e.target.value })}
                dir="auto"
                maxLength={MAX}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                aria-label={t("blank", { n: formatNumber(i + 1, locale) })}
                // As wide as what is written in it, between a word and a phrase.
                style={{ width: `${Math.min(24, Math.max(9, (given[blank.id] ?? "").length + 3))}ch` }}
                className={cn(
                  learnFieldClass,
                  "mx-1 inline-block h-11 max-w-full px-3 text-center align-middle text-base font-normal",
                )}
              />
            )}
          </Fragment>
        );
      })}
    </p>
  );
}

function Matching({ question, quiz }: AnswerProps) {
  const t = useTranslations("learn.quiz.answer");
  const given = (quiz.response(question.id) ?? {}) as Record<string, string>;
  return (
    <>
      <p className="text-learn-muted mb-3 text-[0.9375rem]">{t("matchHint")}</p>
      <ul className="border-learn-rule divide-learn-rule rounded-learn divide-y border">
        {question.lefts?.map((left) => (
          <li key={left.id}>
            <label className="grid grid-cols-1 items-center gap-2 px-4 py-3.5 sm:grid-cols-2 sm:gap-5">
              <span dir="auto" className="min-w-0 leading-[1.65] font-bold break-words">
                {left.text}
              </span>
              <select
                value={given[left.id] ?? ""}
                // Back to none is sent as "": the server keeps no pair for it.
                onChange={(e) => quiz.respond(question.id, { ...given, [left.id]: e.target.value })}
                className={cn(learnFieldClass, "min-w-0 text-base")}
              >
                <option value="">{t("match")}</option>
                {question.rights?.map((right) => (
                  <option key={right.id} value={right.id}>
                    {right.text}
                  </option>
                ))}
              </select>
            </label>
          </li>
        ))}
      </ul>
    </>
  );
}

function Ordering({ question, quiz }: AnswerProps) {
  const t = useTranslations("learn.quiz.answer");
  const locale = useLocale();
  const items = question.items ?? [];
  const given = quiz.response(question.id) as string[] | null;
  const order = given ?? items.map((item) => item.id);
  const list = useRef<HTMLOListElement>(null);
  /** What was just moved, and which way: its button may be off at the end, so the other takes the focus. */
  const [moved, setMoved] = useState<{ id: string; way: "up" | "down" } | null>(null);
  useEffect(() => {
    if (moved === null) return;
    const row = list.current?.querySelector(`[data-item="${moved.id}"]`);
    const button = (way: string) =>
      row?.querySelector<HTMLButtonElement>(`[data-move="${way}"]:not(:disabled)`);
    (button(moved.way) ?? button(moved.way === "up" ? "down" : "up"))?.focus();
  }, [moved]);

  function move(at: number, way: "up" | "down") {
    const to = way === "up" ? at - 1 : at + 1;
    const next = [...order];
    [next[at], next[to]] = [next[to]!, next[at]!];
    quiz.respond(question.id, next);
    setMoved({ id: order[at]!, way });
  }

  return (
    <>
      <p className="text-learn-muted mb-3 text-[0.9375rem]">{t("orderHint")}</p>
      <ol ref={list} className="space-y-2.5">
        {order.map((id, i) => {
          const text = items.find((item) => item.id === id)?.text ?? "";
          return (
            <li
              key={id}
              data-item={id}
              className={cn(
                "rounded-learn-control flex min-h-13 items-center gap-3 border py-2 ps-4 pe-2 leading-[1.65]",
                given ? "border-learn-accent bg-learn-tint" : "border-learn-rule-strong",
              )}
            >
              <span aria-hidden className="text-learn-muted font-learn w-5 shrink-0 font-bold">
                {formatNumber(i + 1, locale)}
              </span>
              <span dir="auto" className="min-w-0 flex-1 break-words">
                {text}
              </span>
              {(["up", "down"] as const).map((way) => {
                const Icon = way === "up" ? ArrowUp : ArrowDown;
                return (
                  <button
                    key={way}
                    type="button"
                    data-move={way}
                    disabled={i === (way === "up" ? 0 : order.length - 1)}
                    onClick={() => move(i, way)}
                    aria-label={t(way, { item: text })}
                    className="learn-focus learn-press text-learn-accent hover:bg-learn-tint-strong flex size-11 shrink-0 items-center justify-center rounded-full disabled:opacity-30"
                  >
                    <Icon className="size-5" aria-hidden />
                  </button>
                );
              })}
            </li>
          );
        })}
      </ol>
    </>
  );
}
