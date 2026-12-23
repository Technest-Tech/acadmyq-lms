"use client";

import { ArrowRight, FileSpreadsheet, Library, Lock, Pencil, Plus, Tag, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useFlash } from "@/components/courses/use-flash";
import { CATEGORY_LENGTH, useQuestionBank } from "@/components/courses/use-question-bank";
import type { BankQuestion } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { ConfirmDialog } from "../courses/confirm-dialog";
import { fieldClass, StudioField } from "../courses/fields";
import { StudioDialog } from "../dialog";
import { StudioChip, StudioEmpty, StudioNote } from "../feedback";
import { StudioList } from "../list";
import { StudioListFailed, StudioListLoading, StudioNoMatch } from "../list-states";
import { StudioMenu } from "../menu";
import { StudioPageHeader, StudioPanel } from "../panel";
import { StudioSearch } from "../toolbar";
import { CategorySelect, DifficultySelect } from "./bank-fields";
import { BankQuestionDialog } from "./bank-question-dialog";
import { ImportQuestionsDialog } from "./import-questions-dialog";

/**
 * `/lms/quizzes/bank` in the studio: the questions the trainer keeps to use again, by category and
 * difficulty. A question gets into a quiz from the quiz's own builder, as a copy or by a random draw;
 * here they are written, brought in from a file, changed and put away.
 */
export function StudioQuestionBankScreen() {
  const t = useTranslations("studio.quizzes.bank");
  const tBuilder = useTranslations("studio.quizzes.builder");
  const tCourses = useTranslations("courses");
  const tNav = useTranslations("studio.nav");
  const locale = useLocale();
  const { can } = useAuth();
  const allowed = can("course.read");
  const canManage = can("course.manage");
  const bank = useQuestionBank({ enabled: allowed });
  const { flash, show, dismiss } = useFlash();
  /** The question that is open: one of the bank's, or "new". */
  const [editing, setEditing] = useState<BankQuestion | "new" | null>(null);
  const [deleting, setDeleting] = useState<BankQuestion | null>(null);
  const [importing, setImporting] = useState(false);
  const [renaming, setRenaming] = useState(false);

  if (!allowed) return <StudioEmpty icon={Lock} title={tCourses("noAccess")} />;

  const { questions, total, categories, loading, failed, filtered } = bank;
  const none = !bank.unread && total === 0 && !filtered;
  const chosen = categories.find((category) => category.id === bank.category);

  async function confirmDelete() {
    if (deleting === null) return;
    if (await bank.remove(deleting)) {
      setDeleting(null);
      show("success", t("deleted"));
    } else {
      show("error", tCourses("alerts.failed"));
    }
  }

  const actions = canManage && (
    <>
      <StudioButton
        kind="outline"
        size="lg"
        icon={FileSpreadsheet}
        onClick={() => {
          dismiss();
          setImporting(true);
        }}
      >
        {t("importAction")}
      </StudioButton>
      <StudioButton
        kind="primary"
        size="lg"
        icon={Plus}
        onClick={() => {
          dismiss();
          setEditing("new");
        }}
        data-testid="bank-add"
      >
        {t("add")}
      </StudioButton>
    </>
  );

  return (
    <div data-testid="studio-question-bank">
      <StudioButton kind="quiet" size="sm" icon={ArrowRight} href="/lms/quizzes" className="mb-2 ltr:[&_svg]:rotate-180">
        {tNav("lmsQuizzes")}
      </StudioButton>
      <StudioPageHeader
        title={t("title")}
        subtitle={none || bank.unread ? t("subtitle") : t("count", { count: total, shown: formatNumber(total, locale) })}
        action={none ? undefined : actions}
      />

      {flash !== null && deleting === null && (
        <StudioNote
          tone={flash.variant === "error" ? "bad" : "info"}
          className="mb-[14px] lg:mb-5"
          data-testid="bank-alert"
        >
          {flash.message}
        </StudioNote>
      )}

      <StudioPanel flush aria-busy={loading}>
        {!none && !bank.unread && (
          <div className="border-studio-rule grid grid-cols-1 gap-3 border-b px-4 py-3.5 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:px-6">
            <StudioSearch
              value={bank.search}
              onChange={bank.setSearch}
              label={t("search")}
              placeholder={t("searchPlaceholder")}
            />
            <CategorySelect
              value={bank.category}
              onChange={bank.setCategory}
              categories={categories}
              all={t("allCategories")}
              label={t("category")}
            />
            <DifficultySelect
              value={bank.difficulty}
              onChange={bank.setDifficulty}
              any={t("anyDifficulty")}
              label={t("difficultyLabel")}
            />
            {canManage && chosen !== undefined && (
              <StudioButton kind="quiet" icon={Tag} onClick={() => setRenaming(true)}>
                {t("renameCategory")}
              </StudioButton>
            )}
          </div>
        )}
        {failed && bank.unread ? (
          <StudioListFailed data-testid="bank-failed" onRetry={bank.refresh}>
            {t("failed")}
          </StudioListFailed>
        ) : bank.unread ? (
          <StudioListLoading data-testid="bank-loading" />
        ) : none ? (
          <StudioEmpty
            icon={Library}
            title={t("empty")}
            hint={t("emptyHint")}
            action={actions ? <div className="flex flex-wrap justify-center gap-2">{actions}</div> : undefined}
          />
        ) : questions.length === 0 ? (
          <StudioNoMatch icon={Library} searching emptyTab="" onShowAll={bank.clear} />
        ) : (
          <div className={cn("transition-opacity", loading && "opacity-60")}>
            <StudioList className="px-4 md:px-6" data-testid="bank-rows">
              {questions.map((question) => (
                <li key={question.id} className="flex flex-wrap items-start gap-x-4 gap-y-2 py-3.5">
                  <div className="min-w-0 flex-1 basis-[16em]">
                    <p className="text-studio-ink text-[15px] leading-[1.8] font-bold [overflow-wrap:anywhere]">
                      <bdi>{question.prompt}</bdi>
                    </p>
                    <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1.5">
                      <StudioChip dot={false}>{tBuilder(`types.${question.type}`)}</StudioChip>
                      {question.category !== null && (
                        <StudioChip tone="info" dot={false}>
                          <bdi>{question.category}</bdi>
                        </StudioChip>
                      )}
                      {question.difficulty !== null && (
                        <StudioChip
                          tone={question.difficulty === "EASY" ? "ok" : question.difficulty === "HARD" ? "bad" : "wait"}
                          dot={false}
                        >
                          {tBuilder(`difficulty.${question.difficulty}`)}
                        </StudioChip>
                      )}
                      <span className="text-studio-muted text-[13px]">
                        {tBuilder("points", { count: question.points })}
                      </span>
                    </p>
                  </div>
                  {canManage && (
                    <div className="flex items-center gap-1">
                      <StudioButton
                        kind="soft"
                        size="sm"
                        icon={Pencil}
                        onClick={() => {
                          dismiss();
                          setEditing(question);
                        }}
                        aria-label={t("editNamed", { title: question.prompt })}
                      >
                        {t("edit")}
                      </StudioButton>
                      <StudioMenu
                        label={t("menu", { title: question.prompt })}
                        groups={[
                          [
                            {
                              icon: Trash2,
                              label: t("delete"),
                              destructive: true,
                              onClick: () => {
                                dismiss();
                                setDeleting(question);
                              },
                            },
                          ],
                        ]}
                      />
                    </div>
                  )}
                </li>
              ))}
            </StudioList>
            {questions.length < total && (
              <div className="border-studio-rule border-t px-4 py-3 text-center">
                <StudioButton kind="quiet" size="sm" disabled={bank.busy} onClick={() => void bank.more()}>
                  {t("more")}
                </StudioButton>
              </div>
            )}
          </div>
        )}
      </StudioPanel>

      {editing !== null && (
        <BankQuestionDialog
          question={editing === "new" ? null : editing}
          categories={categories}
          onClose={() => setEditing(null)}
          onSaved={() => {
            show("success", t(editing === "new" ? "added" : "saved"));
            setEditing(null);
            bank.refresh();
          }}
        />
      )}

      {importing && (
        <ImportQuestionsDialog
          into="bank"
          onClose={() => setImporting(false)}
          onTake={(taken) => {
            setImporting(false);
            bank.refresh();
            show("success", t("import.done", { count: taken.length }));
          }}
        />
      )}

      {renaming && chosen !== undefined && (
        <RenameCategory
          name={chosen.name}
          busy={bank.busy}
          onClose={() => setRenaming(false)}
          onSave={async (name) => {
            if (await bank.rename(chosen.id, name)) {
              setRenaming(false);
              show("success", t("renamed"));
            } else {
              show("error", tCourses("alerts.failed"));
            }
          }}
        />
      )}

      <ConfirmDialog
        open={deleting !== null}
        title={t("deleteTitle")}
        body={t("deleteBody")}
        confirmLabel={t("delete")}
        busy={bank.busy}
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

/** Another name for a category. A name another category has joins the two, and the page says so first. */
function RenameCategory({
  name,
  busy,
  onClose,
  onSave,
}: {
  name: string;
  busy: boolean;
  onClose: () => void;
  onSave: (name: string) => void;
}) {
  const t = useTranslations("studio.quizzes.bank");
  const tQuiz = useTranslations("courses.quiz");
  const [value, setValue] = useState(name);
  const next = value.trim();

  return (
    <StudioDialog
      open
      size="sm"
      onClose={onClose}
      title={t("renameCategory")}
      footer={
        <>
          <StudioButton kind="quiet" disabled={busy} onClick={onClose}>
            {tQuiz("cancel")}
          </StudioButton>
          <StudioButton
            kind="primary"
            disabled={busy || next === "" || next === name}
            onClick={() => onSave(next)}
            data-testid="rename-category-save"
          >
            {t("renameSave")}
          </StudioButton>
        </>
      }
    >
      <StudioField label={t("renameLabel")} hint={t("renameHint")}>
        {(field) => (
          <input
            {...field}
            autoFocus
            maxLength={CATEGORY_LENGTH}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className={fieldClass}
          />
        )}
      </StudioField>
    </StudioDialog>
  );
}
