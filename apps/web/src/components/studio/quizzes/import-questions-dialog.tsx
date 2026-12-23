"use client";

import { Check, Download, FileSpreadsheet, LoaderCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useQuestionImport } from "@/components/courses/use-question-bank";
import type { ImportedQuestion, QuestionImportPreview, QuestionImportRow } from "@/lib/api";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { useFilePick } from "../courses/uploads";
import { StudioDialog } from "../dialog";
import { StudioChip, StudioNote, type StudioTone } from "../feedback";
import { StudioTabs } from "../toolbar";

const ACCEPT = ".xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const TONE: Record<QuestionImportRow["state"], StudioTone> = { good: "ok", existing: "info", duplicate: "wait", error: "bad" };

/** How many rows are drawn at a time. */
const STEP = 50;

/**
 * Questions from Excel or CSV: pick the file, see what each row would be and why a row cannot go in,
 * then take the good ones. For the bank (`into="bank"`) they are saved there, and a question the bank
 * already has is left out. For a quiz that is being written (`into="quiz"`) they are handed to
 * `onTake` and saved with the quiz. Nothing is written before the last press.
 */
export function ImportQuestionsDialog({
  into,
  onClose,
  onTake,
}: {
  into: "bank" | "quiz";
  onClose: () => void;
  /** The rows that were taken: already saved for the bank, still to be saved for a quiz. */
  onTake: (questions: ImportedQuestion[]) => void;
}) {
  const t = useTranslations("studio.quizzes.bank.import");
  const tCourses = useTranslations("courses");
  const list = useQuestionImport();
  const { preview, busy, error } = list;
  const file = useFilePick((picked) => void list.read(picked));

  // A quiz may ask what the bank also holds; the bank does not hold the same question twice.
  const taken = (preview?.rows ?? []).flatMap((row) =>
    row.question !== null && (row.state === "good" || (into === "quiz" && row.state === "existing"))
      ? [row.question]
      : [],
  );

  async function take() {
    if (into === "bank" && !(await list.toBank(taken))) return;
    onTake(taken);
  }

  return (
    <StudioDialog
      open
      onClose={onClose}
      size="xl"
      title={t("title")}
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          <StudioButton kind="quiet" disabled={busy === "saving"} onClick={onClose}>
            {tCourses("form.cancel")}
          </StudioButton>
          {preview !== null && (
            <StudioButton
              kind="primary"
              icon={Check}
              disabled={busy !== null || taken.length === 0}
              onClick={() => void take()}
              data-testid="questions-import-submit"
            >
              {busy === "saving" ? t("saving") : t(into === "bank" ? "submit" : "submitQuiz", { count: taken.length })}
            </StudioButton>
          )}
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-5" data-testid="questions-import">
        {error !== null && <StudioNote tone="bad">{error}</StudioNote>}

        <div
          {...file.drop}
          className={cn(
            "border-studio-rule-strong rounded-studio-control flex flex-wrap items-center gap-x-4 gap-y-3 border border-dashed p-4",
            file.over && "border-studio-blue bg-studio-tint",
          )}
        >
          {file.field(ACCEPT, t("choose"))}
          {busy === "reading" ? (
            <LoaderCircle className="text-studio-blue size-6 shrink-0 animate-spin" aria-hidden />
          ) : (
            <FileSpreadsheet className="text-studio-blue size-6 shrink-0" aria-hidden strokeWidth={1.7} />
          )}
          <div className="min-w-0 flex-1 basis-[15em]">
            <p className="text-studio-ink text-sm font-bold [overflow-wrap:anywhere]" aria-live="polite">
              {busy === "reading" ? t("reading") : list.fileName !== null ? <bdi>{list.fileName}</bdi> : t("format")}
            </p>
            <p className="text-studio-muted text-[13px] leading-[1.7]">{t("formatHint")}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <StudioButton size="sm" kind="quiet" icon={Download} onClick={() => void list.template()}>
              {t("template")}
            </StudioButton>
            <StudioButton size="sm" kind={preview === null ? "primary" : "outline"} disabled={busy !== null} onClick={file.open}>
              {t(list.fileName === null ? "choose" : "another")}
            </StudioButton>
          </div>
        </div>

        {preview !== null && (
          <>
            <Rows preview={preview} into={into} />
            <p className="text-studio-muted text-[13px] leading-[1.8]">{t(into === "bank" ? "note" : "noteQuiz")}</p>
          </>
        )}
      </div>
    </StudioDialog>
  );
}

type RowTab = "all" | QuestionImportRow["state"];

/** Every row with what becomes of it. It opens on the errors when there are any: they need a decision. */
function Rows({ preview, into }: { preview: QuestionImportPreview; into: "bank" | "quiz" }) {
  const t = useTranslations("studio.quizzes.bank.import");
  const tBuilder = useTranslations("studio.quizzes.builder");
  const tBank = useTranslations("studio.quizzes.bank");
  const { rows, counts } = preview;
  const [tab, setTab] = useState<RowTab>(counts.error > 0 ? "error" : "all");
  const [limit, setLimit] = useState(STEP);
  const shown = tab === "all" ? rows : rows.filter((r) => r.state === tab);
  const states = (["good", "existing", "duplicate", "error"] as const).filter((s) => counts[s] > 0);

  function what(row: QuestionImportRow): string | null {
    if (row.reason !== null) return t(`reason.${row.reason}`);
    if (row.same_as !== null) return t("sameAs", { line: row.same_as });
    return row.state === "existing" ? t(into === "bank" ? "existingHint" : "existingHintQuiz") : null;
  }

  return (
    <div className="border-studio-rule rounded-studio-control min-w-0 border" data-testid="questions-import-rows">
      <StudioTabs<RowTab>
        label={t("rows")}
        value={tab}
        onChange={(next) => {
          setTab(next);
          setLimit(STEP);
        }}
        options={[
          { value: "all", label: t("state.all"), count: rows.length },
          ...states.map((s) => ({ value: s, label: t(`state.${s}`), count: counts[s] })),
        ]}
      />
      <ul className="divide-studio-rule max-h-72 divide-y overflow-y-auto">
        {shown.slice(0, limit).map((row) => (
          <li key={row.line} className="flex flex-wrap items-start gap-x-3 gap-y-1.5 px-4 py-2.5 text-sm md:px-6">
            <span className="text-studio-muted min-w-8 text-[13px] leading-[1.9] tabular-nums" title={t("line", { line: row.line })}>
              {row.line}
            </span>
            <span className="min-w-0 flex-1 basis-[13em]">
              <span className="text-studio-ink block font-bold [overflow-wrap:anywhere]">
                <bdi>{row.prompt || "—"}</bdi>
              </span>
              {row.question !== null && (
                <span className="text-studio-muted flex flex-wrap gap-x-3 text-[13px] [overflow-wrap:anywhere]">
                  <span>{tBuilder(`types.${row.question.type}`)}</span>
                  {row.question.category !== null && <bdi>{row.question.category}</bdi>}
                  {row.question.difficulty !== null && <span>{tBuilder(`difficulty.${row.question.difficulty}`)}</span>}
                </span>
              )}
            </span>
            <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              {what(row) !== null && <span className="text-studio-muted text-[13px]">{what(row)}</span>}
              <StudioChip tone={TONE[row.state]}>{t(`state.${row.state}`)}</StudioChip>
            </span>
          </li>
        ))}
        {shown.length > limit && (
          <li className="px-4 py-2.5 text-center">
            <StudioButton size="sm" kind="quiet" onClick={() => setLimit((n) => n + STEP)}>
              {tBank("more")}
            </StudioButton>
          </li>
        )}
      </ul>
    </div>
  );
}
