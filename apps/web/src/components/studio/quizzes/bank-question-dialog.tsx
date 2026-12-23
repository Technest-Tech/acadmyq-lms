"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { CATEGORY_LENGTH, useBankQuestion } from "@/components/courses/use-question-bank";
import type { BankCategory, BankQuestion } from "@/lib/api";
import { StudioButton } from "../button";
import { fieldClass, StudioField } from "../courses/fields";
import { StudioDialog } from "../dialog";
import { StudioNote } from "../feedback";
import { useUnsavedDialog } from "../unsaved";
import { DifficultySelect } from "./bank-fields";
import { QuestionCard } from "./question-card";

/**
 * One question of the bank: a new one, or `question` changed in its place. It is written with the same
 * card as a question of a quiz, and has a category and a difficulty beside.
 */
export function BankQuestionDialog({
  question,
  categories,
  onClose,
  onSaved,
}: {
  question: BankQuestion | null;
  categories: BankCategory[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("studio.quizzes.bank");
  const tBuilder = useTranslations("studio.quizzes.builder");
  const tQuiz = useTranslations("courses.quiz");
  const bank = useBankQuestion({ question, trueFalse: [tBuilder("true"), tBuilder("false")], onSaved });
  const { draft, busy } = bank;
  /** Save was pressed with something missing: from then on the question says what it needs. */
  const [tried, setTried] = useState(false);
  const unsaved = useUnsavedDialog(bank.dirty, onClose);
  const listId = useId();

  function save() {
    if (bank.problems.length > 0) {
      setTried(true);
      return;
    }
    void bank.submit();
  }

  return (
    <StudioDialog
      open
      size="lg"
      onClose={unsaved.close}
      title={t(question === null ? "newTitle" : "editTitle")}
      footer={
        unsaved.asking ? (
          unsaved.actions
        ) : (
          <>
            <StudioButton kind="quiet" disabled={busy} onClick={unsaved.close}>
              {tQuiz("cancel")}
            </StudioButton>
            <StudioButton
              kind="primary"
              disabled={busy || bank.drafts.uploading || (question !== null && !bank.dirty)}
              onClick={save}
              data-testid="save-bank-question"
            >
              {t("save")}
            </StudioButton>
          </>
        )
      }
    >
      <div className="grid grid-cols-1 gap-5" data-testid="bank-question">
        {unsaved.note}
        {bank.error !== null && <StudioNote tone="bad">{bank.error}</StudioNote>}
        {draft !== undefined && (
          <QuestionCard
            alone
            quiz={bank.drafts}
            question={draft}
            index={0}
            problems={tried ? bank.problems : []}
            autoFocus={question === null}
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <StudioField label={t("category")} hint={t("categoryHint")} optional={t("optional")}>
                {(field) => (
                  <>
                    <input
                      {...field}
                      list={listId}
                      maxLength={CATEGORY_LENGTH}
                      value={bank.category}
                      onChange={(e) => bank.setCategory(e.target.value)}
                      className={fieldClass}
                    />
                    <datalist id={listId}>
                      {categories.map((category) => (
                        <option key={category.id} value={category.name} />
                      ))}
                    </datalist>
                  </>
                )}
              </StudioField>
              <StudioField label={t("difficultyLabel")}>
                {(field) => (
                  <DifficultySelect
                    {...field}
                    value={bank.difficulty}
                    onChange={bank.setDifficulty}
                    any={t("noDifficulty")}
                  />
                )}
              </StudioField>
            </div>
          </QuestionCard>
        )}
      </div>
    </StudioDialog>
  );
}
