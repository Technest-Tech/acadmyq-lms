"use client";

import { Library, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useQuestionBank } from "@/components/courses/use-question-bank";
import type { BankQuestion } from "@/lib/api";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { StudioDialog } from "../dialog";
import { StudioEmpty, StudioNote, StudioSkeleton } from "../feedback";
import { StudioSearch } from "../toolbar";
import { CategorySelect, DifficultySelect } from "./bank-fields";

/**
 * Questions of the bank, to put in the quiz that is being written. Each one picked goes in as a copy:
 * the quiz keeps its own, and nothing done to the bank afterwards changes it.
 */
export function BankPickDialog({
  onClose,
  onPick,
}: {
  onClose: () => void;
  onPick: (questions: BankQuestion[]) => void;
}) {
  const t = useTranslations("studio.quizzes.bank");
  const tPick = useTranslations("studio.quizzes.bank.pick");
  const tBuilder = useTranslations("studio.quizzes.builder");
  const tQuiz = useTranslations("courses.quiz");
  const bank = useQuestionBank();
  /** By id, so a question stays picked when the search moves on. */
  const [picked, setPicked] = useState<Map<string, BankQuestion>>(new Map());

  function toggle(question: BankQuestion) {
    setPicked((now) => {
      const next = new Map(now);
      if (!next.delete(question.id)) next.set(question.id, question);
      return next;
    });
  }

  const empty = !bank.unread && !bank.filtered && bank.total === 0;

  return (
    <StudioDialog
      open
      size="lg"
      onClose={onClose}
      title={tPick("title")}
      description={tPick("hint")}
      footer={
        <>
          <StudioButton kind="quiet" onClick={onClose}>
            {tQuiz("cancel")}
          </StudioButton>
          <StudioButton
            kind="primary"
            icon={Plus}
            disabled={picked.size === 0}
            onClick={() => onPick([...picked.values()])}
            data-testid="bank-pick-submit"
          >
            {tPick("submit", { count: picked.size })}
          </StudioButton>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4" data-testid="bank-pick">
        {bank.failed && <StudioNote tone="bad">{t("failed")}</StudioNote>}
        {empty ? (
          <StudioEmpty
            icon={Library}
            title={t("empty")}
            hint={tPick("emptyHint")}
            action={
              <StudioButton kind="outline" href="/lms/quizzes/bank">
                {t("title")}
              </StudioButton>
            }
            className="py-6"
          />
        ) : (
          <>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)]">
              <StudioSearch
                value={bank.search}
                onChange={bank.setSearch}
                label={t("search")}
                placeholder={t("searchPlaceholder")}
              />
              <CategorySelect
                value={bank.category}
                onChange={bank.setCategory}
                categories={bank.categories}
                all={t("allCategories")}
                label={t("category")}
              />
              <DifficultySelect
                value={bank.difficulty}
                onChange={bank.setDifficulty}
                any={t("anyDifficulty")}
                label={t("difficultyLabel")}
              />
            </div>

            {bank.unread ? (
              <StudioSkeleton className="h-40 w-full" />
            ) : bank.questions.length === 0 ? (
              <p className="text-studio-muted py-6 text-center text-sm">{t("noMatch")}</p>
            ) : (
              <ul
                className={cn(
                  "border-studio-rule rounded-studio-control divide-studio-rule max-h-[22rem] divide-y overflow-y-auto border transition-opacity",
                  bank.loading && "opacity-60",
                )}
              >
                {bank.questions.map((question) => (
                  <li key={question.id}>
                    <label className="hover:bg-studio-sunken has-checked:bg-studio-tint flex min-h-12 cursor-pointer items-start gap-3 px-4 py-3">
                      <input
                        type="checkbox"
                        checked={picked.has(question.id)}
                        onChange={() => toggle(question)}
                        className="accent-studio-blue mt-1 size-[18px] shrink-0"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="text-studio-ink block text-sm leading-[1.8] font-bold [overflow-wrap:anywhere]">
                          <bdi>{question.prompt}</bdi>
                        </span>
                        <span className="text-studio-muted flex flex-wrap gap-x-3 text-[13px]">
                          <span>{tBuilder(`types.${question.type}`)}</span>
                          {question.category !== null && <bdi>{question.category}</bdi>}
                          {question.difficulty !== null && (
                            <span>{tBuilder(`difficulty.${question.difficulty}`)}</span>
                          )}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
                {bank.questions.length < bank.total && (
                  <li className="px-4 py-2.5 text-center">
                    <StudioButton size="sm" kind="quiet" disabled={bank.busy} onClick={() => void bank.more()}>
                      {t("more")}
                    </StudioButton>
                  </li>
                )}
              </ul>
            )}
          </>
        )}
      </div>
    </StudioDialog>
  );
}
