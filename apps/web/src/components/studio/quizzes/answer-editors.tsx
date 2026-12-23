"use client";

import { ArrowDown, ArrowUp, Check, Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import {
  blankCount,
  QUIZ_LIMITS,
  type DraftQuestion,
  type QuestionDraftsState,
} from "@/components/courses/use-question-drafts";
import { QUIZ_FILE_KINDS } from "@/lib/learn-api";
import { cn } from "@/lib/utils";
import { StudioButton, StudioIconButton } from "../button";
import { fieldClass, StudioField, textareaFieldClass } from "../courses/fields";
import { StudioNote } from "../feedback";
import { StudioCheck } from "../toolbar";
import { StudioFileButton, StudioMediaShown } from "./quiz-media";

/** The right answer of a question, as the trainer writes it: one drawing for each type. */
interface EditorProps {
  quiz: QuestionDraftsState;
  question: DraftQuestion;
  /** Its place in the quiz. */
  index: number;
}

/** The answers a learner picks from, each with its mark and, when it has one, its picture. */
export function ChoiceEditor({ quiz, question: q, index }: EditorProps) {
  const t = useTranslations("studio.quizzes.builder");
  const tQuiz = useTranslations("courses.quiz");
  const id = useId();
  return (
    <fieldset className="grid min-w-0 grid-cols-1 gap-2">
      <legend className="text-studio-ink mb-1 text-sm font-bold">{t("options")}</legend>
      <p className="text-studio-muted mb-1 text-[13px] leading-[1.7]">
        {t(q.type === "MULTIPLE" ? "markSome" : "markOne")}
      </p>
      {q.options.map((o, oi) => (
        <div
          key={o.key}
          className={cn(
            "rounded-studio-control flex flex-wrap items-center gap-1 border ps-1 pe-1",
            o.is_correct
              ? "border-studio-ok bg-studio-ok-tint"
              : "border-studio-rule-strong bg-studio-field",
          )}
        >
          <label className="flex size-10 shrink-0 cursor-pointer items-center justify-center">
            <input
              type={q.type === "MULTIPLE" ? "checkbox" : "radio"}
              name={`${id}-correct`}
              checked={o.is_correct}
              onChange={(e) => quiz.setOption(index, oi, { is_correct: e.target.checked })}
              aria-label={t("markCorrect", { n: oi + 1 })}
              className="studio-focus accent-studio-ok size-[18px] cursor-pointer"
            />
          </label>
          <input
            value={o.text}
            maxLength={QUIZ_LIMITS.option}
            onChange={(e) => quiz.setOption(index, oi, { text: e.target.value })}
            aria-label={t("option", { n: oi + 1 })}
            placeholder={t(o.media ? "optionWithMedia" : "option", { n: oi + 1 })}
            className="studio-focus text-studio-ink placeholder:text-studio-muted min-h-11 min-w-0 flex-1 rounded-[7px] bg-transparent px-2 text-base md:text-[15px]"
          />
          {o.is_correct && <Check aria-hidden className="text-studio-ok size-[18px] shrink-0" />}
          {q.type !== "TRUE_FALSE" && !o.media && (
            <StudioFileButton
              kind="IMAGE"
              iconOnly
              label={t("media.IMAGE")}
              name={t("media.option_named", { n: oi + 1 })}
              onFile={(media) => quiz.setMedia(q.key, media, o.key)}
              onBusy={quiz.setUploading}
            />
          )}
          {q.type !== "TRUE_FALSE" && q.options.length > 2 && (
            <StudioIconButton
              icon={X}
              label={t("removeOption", { n: oi + 1 })}
              onClick={() => quiz.removeOption(index, oi)}
            />
          )}
          {o.media && (
            <div className="order-last w-full basis-full ps-10 pb-2">
              <StudioMediaShown
                media={o.media}
                small
                alt={t("option", { n: oi + 1 })}
                removeLabel={t("media.removeOption", { n: oi + 1 })}
                onRemove={() => quiz.setMedia(q.key, null, o.key)}
              />
            </div>
          )}
        </div>
      ))}
      {q.type !== "TRUE_FALSE" && q.options.length < QUIZ_LIMITS.options && (
        <AddButton onClick={() => quiz.addOption(index)}>{tQuiz("addOption")}</AddButton>
      )}
    </fieldset>
  );
}

export function SpecEditor(props: EditorProps) {
  switch (props.question.type) {
    case "TEXT":
      return <Accepted {...props} />;
    case "NUMBER":
      return <NumberAnswer {...props} />;
    case "MATCH":
      return <Pairs {...props} />;
    case "ORDER":
      return <Items {...props} />;
    case "BLANKS":
      return <Blanks {...props} />;
    case "LONG":
      return <ByHand />;
    case "FILE":
      return <Files {...props} />;
    default:
      return null;
  }
}

function AddButton({ onClick, children }: { onClick: () => void; children: string }) {
  return (
    <StudioButton kind="quiet" size="sm" icon={Plus} onClick={onClick} className="justify-self-start">
      {children}
    </StudioButton>
  );
}

/** As many lines as the server takes of them, and no more. */
const within = (text: string) => text.split("\n").slice(0, QUIZ_LIMITS.accepted).join("\n");

function Accepted({ quiz, question: q, index }: EditorProps) {
  const t = useTranslations("studio.quizzes.builder.spec");
  return (
    <StudioField label={t("accepted")} hint={t("acceptedHint")}>
      {(field) => (
        <textarea
          {...field}
          rows={3}
          value={q.spec.accepted}
          placeholder={t("acceptedPlaceholder")}
          onChange={(e) => quiz.setSpec(index, { accepted: within(e.target.value) })}
          className={textareaFieldClass}
        />
      )}
    </StudioField>
  );
}

function NumberAnswer({ quiz, question: q, index }: EditorProps) {
  const t = useTranslations("studio.quizzes.builder.spec");
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      {(["value", "tolerance"] as const).map((key) => (
        <StudioField key={key} label={t(key)} hint={t(`${key}Hint`)}>
          {(field) => (
            <input
              {...field}
              type="number"
              inputMode="decimal"
              step="any"
              min={key === "tolerance" ? 0 : undefined}
              value={q.spec[key]}
              placeholder={key === "tolerance" ? "0" : undefined}
              onWheel={(e) => e.currentTarget.blur()}
              onChange={(e) => quiz.setSpec(index, { [key]: e.target.value })}
              className={fieldClass}
            />
          )}
        </StudioField>
      ))}
    </div>
  );
}

function Pairs({ quiz, question: q, index }: EditorProps) {
  const t = useTranslations("studio.quizzes.builder.spec");
  const { pairs } = q.spec;
  const set = (key: number, next: { left?: string; right?: string }) =>
    quiz.setSpec(index, { pairs: pairs.map((p) => (p.key === key ? { ...p, ...next } : p)) });
  return (
    <fieldset className="grid min-w-0 grid-cols-1 gap-2">
      <legend className="text-studio-ink mb-1 text-sm font-bold">{t("pairs")}</legend>
      <p className="text-studio-muted mb-1 text-[13px] leading-[1.7]">{t("pairsHint")}</p>
      {pairs.map((pair, i) => (
        <div
          key={pair.key}
          className="max-sm:border-studio-rule flex items-center gap-1 max-sm:border-b max-sm:pb-2.5"
        >
          <div className="grid min-w-0 flex-1 grid-cols-1 gap-2 sm:grid-cols-2">
            {(["left", "right"] as const).map((side) => (
              <input
                key={side}
                value={pair[side]}
                maxLength={QUIZ_LIMITS.piece}
                onChange={(e) => set(pair.key, { [side]: e.target.value })}
                aria-label={t(`${side}_named`, { n: i + 1 })}
                placeholder={t(side)}
                className={fieldClass}
              />
            ))}
          </div>
          {pairs.length > 2 && (
            <StudioIconButton
              icon={X}
              label={t("removePair", { n: i + 1 })}
              onClick={() => quiz.setSpec(index, { pairs: pairs.filter((p) => p.key !== pair.key) })}
            />
          )}
        </div>
      ))}
      {pairs.length < QUIZ_LIMITS.pieces && (
        <AddButton
          onClick={() =>
            quiz.setSpec(index, { pairs: [...pairs, { key: quiz.newKey(), left: "", right: "" }] })
          }
        >
          {t("addPair")}
        </AddButton>
      )}
    </fieldset>
  );
}

function Items({ quiz, question: q, index }: EditorProps) {
  const t = useTranslations("studio.quizzes.builder.spec");
  const { items } = q.spec;
  const swap = (at: number, to: number) => {
    const next = [...items];
    [next[at], next[to]] = [next[to]!, next[at]!];
    quiz.setSpec(index, { items: next });
  };
  return (
    <fieldset className="grid min-w-0 grid-cols-1 gap-2">
      <legend className="text-studio-ink mb-1 text-sm font-bold">{t("items")}</legend>
      <p className="text-studio-muted mb-1 text-[13px] leading-[1.7]">{t("itemsHint")}</p>
      {items.map((item, i) => (
        <div key={item.key} className="flex items-center gap-1">
          <span aria-hidden className="text-studio-muted w-6 shrink-0 text-center text-sm font-bold">
            {i + 1}
          </span>
          <input
            value={item.text}
            maxLength={QUIZ_LIMITS.piece}
            onChange={(e) =>
              quiz.setSpec(index, {
                items: items.map((it) => (it.key === item.key ? { ...it, text: e.target.value } : it)),
              })
            }
            aria-label={t("item", { n: i + 1 })}
            placeholder={t("item", { n: i + 1 })}
            className={cn(fieldClass, "flex-1")}
          />
          <StudioIconButton
            icon={ArrowUp}
            label={t("itemUp", { n: i + 1 })}
            disabled={i === 0}
            onClick={() => swap(i, i - 1)}
            className="disabled:opacity-40"
          />
          <StudioIconButton
            icon={ArrowDown}
            label={t("itemDown", { n: i + 1 })}
            disabled={i === items.length - 1}
            onClick={() => swap(i, i + 1)}
            className="disabled:opacity-40"
          />
          {items.length > 2 && (
            <StudioIconButton
              icon={X}
              label={t("removeItem", { n: i + 1 })}
              onClick={() => quiz.setSpec(index, { items: items.filter((it) => it.key !== item.key) })}
            />
          )}
        </div>
      ))}
      {items.length < QUIZ_LIMITS.pieces && (
        <AddButton
          onClick={() => quiz.setSpec(index, { items: [...items, { key: quiz.newKey(), text: "" }] })}
        >
          {t("addItem")}
        </AddButton>
      )}
    </fieldset>
  );
}

function Blanks({ quiz, question: q, index }: EditorProps) {
  const t = useTranslations("studio.quizzes.builder.spec");
  const count = Math.min(blankCount(q.prompt), QUIZ_LIMITS.pieces);
  const { blanks } = q.spec;
  return (
    <div className="grid grid-cols-1 gap-3">
      <StudioNote>{t("blanksHint")}</StudioNote>
      {Array.from({ length: count }, (_, i) => (
        <StudioField key={i} label={t("blank", { n: i + 1 })} hint={i === 0 ? t("acceptedHint") : undefined}>
          {(field) => (
            <textarea
              {...field}
              rows={2}
              value={blanks[i] ?? ""}
              placeholder={t("acceptedPlaceholder")}
              onChange={(e) =>
                quiz.setSpec(index, {
                  blanks: Array.from({ length: Math.max(count, blanks.length) }, (_, k) =>
                    k === i ? within(e.target.value) : (blanks[k] ?? ""),
                  ),
                })
              }
              className={textareaFieldClass}
            />
          )}
        </StudioField>
      ))}
    </div>
  );
}

/** There is no right answer to write: the trainer reads what comes in and marks it. */
function ByHand() {
  const t = useTranslations("studio.quizzes.builder.spec");
  return <StudioNote>{t("byHand")}</StudioNote>;
}

function Files({ quiz, question: q, index }: EditorProps) {
  const t = useTranslations("studio.quizzes.builder.spec");
  const { kinds, maxFiles } = q.spec;
  return (
    <div className="grid grid-cols-1 gap-4">
      <ByHand />
      <fieldset className="grid min-w-0 grid-cols-1 gap-2">
        <legend className="text-studio-ink mb-1 text-sm font-bold">{t("kinds")}</legend>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {QUIZ_FILE_KINDS.map((kind) => (
            <StudioCheck
              key={kind}
              label={t(`kind.${kind}`)}
              checked={kinds.includes(kind)}
              // In the order they are listed, whatever order they were ticked in.
              onChange={(on) =>
                quiz.setSpec(index, {
                  kinds: QUIZ_FILE_KINDS.filter((k) => (k === kind ? on : kinds.includes(k))),
                })
              }
            />
          ))}
        </div>
      </fieldset>
      <StudioField label={t("maxFiles")} hint={t("maxFilesHint")}>
        {(field) => (
          <select
            {...field}
            value={maxFiles}
            onChange={(e) => quiz.setSpec(index, { maxFiles: Number(e.target.value) })}
            className={fieldClass}
          >
            {Array.from({ length: QUIZ_LIMITS.files }, (_, i) => (
              <option key={i} value={i + 1}>
                {i + 1}
              </option>
            ))}
          </select>
        )}
      </StudioField>
    </div>
  );
}
