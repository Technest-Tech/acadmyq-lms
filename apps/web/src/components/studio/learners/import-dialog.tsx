"use client";

import { Check, Download, FileSpreadsheet, LoaderCircle } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useCoursePick, useLearnerImport } from "@/components/courses/use-learner-intake";
import type { LearnerImportPreview, LearnerImportRow } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { useFilePick } from "../courses/uploads";
import { StudioDialog } from "../dialog";
import { StudioChip, StudioNote, type StudioTone } from "../feedback";
import { StudioTabs } from "../toolbar";
import { CoursePick } from "./course-pick";

const ACCEPT = ".xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const TONE: Record<LearnerImportRow["state"], StudioTone> = { new: "ok", existing: "info", duplicate: "wait", error: "bad" };

/** How many rows are drawn at a time. */
const STEP = 50;

/**
 * A list of students from Excel or CSV: pick the file, see what each row would do and why a row
 * cannot go in, pick the courses, then save. Nothing is written before the last press.
 */
export function ImportLearnersDialog({ onClose, onImported }: { onClose: () => void; onImported: () => void }) {
  const t = useTranslations("studio.learners.import");
  const tCourses = useTranslations("courses");
  const locale = useLocale();
  const pick = useCoursePick();
  const list = useLearnerImport({ onImported });
  const { preview, result, busy, error } = list;
  const file = useFilePick((picked) => void list.read(picked));

  if (result !== null) {
    return (
      <StudioDialog
        open
        onClose={onClose}
        size="md"
        title={t("doneTitle")}
        footer={
          <StudioButton kind="primary" icon={Check} onClick={onClose}>
            {t("close")}
          </StudioButton>
        }
      >
        <div className="grid grid-cols-1 gap-2 text-sm leading-[1.9]" data-testid="studio-import-done">
          <p className="text-studio-ink font-bold">{t("created", { count: result.created })}</p>
          {result.opened > 0 && <p>{t("opened", { count: result.opened })}</p>}
          {result.unchanged > 0 && <p className="text-studio-muted">{t("unchanged", { count: result.unchanged })}</p>}
          {result.skipped > 0 && <p className="text-studio-muted">{t("skipped", { count: result.skipped })}</p>}
          {result.created > 0 && <p className="text-studio-muted">{t("doneHint")}</p>}
        </div>
      </StudioDialog>
    );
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
              disabled={busy !== null || !list.worth(pick.picked.length)}
              onClick={() => void list.save(pick.picked)}
              data-testid="studio-import-submit"
            >
              {busy === "saving"
                ? t("saving")
                : preview.counts.new > 0
                  ? t("submit", { count: preview.counts.new })
                  : t("submitCourses")}
            </StudioButton>
          )}
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-5">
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
            {!preview.fits && (
              <StudioNote tone="bad" data-testid="studio-import-full">
                {tCourses("intake.error.full", { needed: preview.counts.new, left: preview.seats.left ?? 0 })}
              </StudioNote>
            )}
            <Rows preview={preview} />
            <CoursePick pick={pick} label={t("courses")} />
            <p className="text-studio-muted text-[13px] leading-[1.8]">
              {t("note")}
              {preview.fits && preview.seats.left !== null && ` ${t("seats", { left: formatNumber(preview.seats.left, locale) })}`}
            </p>
          </>
        )}
      </div>
    </StudioDialog>
  );
}

type RowTab = "all" | LearnerImportRow["state"];

/** Every row with what becomes of it. It opens on the errors when there are any: they need a decision. */
function Rows({ preview }: { preview: LearnerImportPreview }) {
  const t = useTranslations("studio.learners.import");
  const tIntake = useTranslations("courses.intake");
  const tLearners = useTranslations("studio.learners");
  const { rows, counts } = preview;
  const [tab, setTab] = useState<RowTab>(counts.error > 0 ? "error" : "all");
  const [limit, setLimit] = useState(STEP);
  const shown = tab === "all" ? rows : rows.filter((r) => r.state === tab);

  const states = (["new", "existing", "duplicate", "error"] as const).filter((s) => counts[s] > 0);

  function what(row: LearnerImportRow): string | null {
    if (row.reason !== null) return tIntake(`reason.${row.reason}`);
    if (row.same_as !== null) return t("sameAs", { line: row.same_as });
    return row.state === "existing" ? t("existingHint") : null;
  }

  return (
    <div className="border-studio-rule rounded-studio-control min-w-0 border" data-testid="studio-import-rows">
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
                <bdi>{row.full_name || "—"}</bdi>
              </span>
              <span className="text-studio-muted flex flex-wrap gap-x-3 text-[13px] [overflow-wrap:anywhere]">
                <bdi>{row.email || "—"}</bdi>
                {row.phone && <bdi dir="ltr">{row.phone}</bdi>}
              </span>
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
              {tLearners("more")}
            </StudioButton>
          </li>
        )}
      </ul>
    </div>
  );
}
