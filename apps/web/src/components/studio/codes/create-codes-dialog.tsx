"use client";

import { Check, Copy, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { MAX_CODES, useCopyText, useIssueCodes, type CodeUses } from "@/components/courses/use-access-codes";
import type { CourseRow } from "@/lib/api";
import { StudioButton } from "../button";
import { StudioDialog } from "../dialog";
import { StudioNote } from "../feedback";
import { StudioSegmented } from "../segmented";
import { StudioCheck, StudioField, studioFieldClass } from "../toolbar";
import { CodeText } from "./code-text";

/**
 * Issue one code or many, then hand them over: the same window shows what was made, ready to copy.
 * It opens on one code for one learner, the commonest case for a trainer paid outside the site.
 *
 * A course that would refuse the code today (codes switched off, or not published) says so beside
 * its name. It can still be picked: the trainer may be about to change that.
 */
export function CreateCodesDialog({
  courses,
  onClose,
  onIssued,
}: {
  /** Null when the courses could not be read. */
  courses: CourseRow[] | null;
  onClose: () => void;
  /** Codes were made: re-read the list. The window stays open on them. */
  onIssued: () => void;
}) {
  const t = useTranslations("studio.codes");
  const tCourses = useTranslations("courses");
  const id = useId();
  const [made, setMade] = useState<string[] | null>(null);
  const { copied, copy } = useCopyText();
  const form = useIssueCodes({
    initialCount: 1,
    onIssued: (codes) => {
      setMade(codes);
      onIssued();
    },
  });

  if (made !== null) {
    const all = made.join("\n");
    return (
      <StudioDialog
        open
        onClose={onClose}
        size="md"
        title={t("madeTitle", { count: made.length })}
        footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <StudioButton kind="quiet" onClick={onClose}>
              {t("done")}
            </StudioButton>
            <StudioButton kind="primary" icon={copied === all ? Check : Copy} onClick={() => copy(all)} data-testid="studio-codes-copy-all">
              <span aria-live="polite">{copied === all ? t("copied") : t("copyAll", { count: made.length })}</span>
            </StudioButton>
          </div>
        }
      >
        <div className="grid grid-cols-1 gap-3" data-testid="studio-codes-made">
          <p className="text-studio-muted text-sm leading-[1.8]">{t("madeHint")}</p>
          <ul className="bg-studio-sunken rounded-studio-control grid max-h-72 grid-cols-1 gap-x-4 gap-y-2 overflow-y-auto p-4 min-[400px]:grid-cols-2">
            {made.map((code) => (
              <li key={code}>
                <CodeText code={code} />
              </li>
            ))}
          </ul>
        </div>
      </StudioDialog>
    );
  }

  return (
    <StudioDialog
      open
      onClose={onClose}
      size="lg"
      title={t("create")}
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          <StudioButton kind="quiet" disabled={form.busy} onClick={onClose}>
            {tCourses("form.cancel")}
          </StudioButton>
          <StudioButton type="submit" form={id} kind="primary" icon={Plus} disabled={form.busy || !form.ready} data-testid="studio-codes-submit">
            {t("form.submit")}
          </StudioButton>
        </div>
      }
    >
      <form
        id={id}
        className="grid grid-cols-1 gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          void form.submit();
        }}
      >
        {form.error !== null && <StudioNote tone="bad">{form.error}</StudioNote>}

        <fieldset className="grid min-w-0 grid-cols-1 gap-2">
          <legend className="text-studio-ink mb-2 text-sm font-bold">{t("form.courses")}</legend>
          {courses === null ? (
            <StudioNote tone="bad">{t("form.coursesFailed")}</StudioNote>
          ) : courses.length === 0 ? (
            <StudioNote tone="wait">{t("emptyNoCourses")}</StudioNote>
          ) : (
            <div className="-m-1 grid max-h-64 grid-cols-1 gap-2 overflow-y-auto p-1">
              {courses.map((course) => (
                <StudioCheck
                  key={course.id}
                  checked={form.picked.includes(course.id)}
                  onChange={() => form.togglePick(course.id)}
                  label={<bdi>{course.title}</bdi>}
                  hint={!course.code_enabled ? t("form.codesOff") : course.status !== "PUBLISHED" ? t("form.notLive") : undefined}
                />
              ))}
            </div>
          )}
        </fieldset>

        <div className="grid grid-cols-1 gap-2">
          <span className="text-studio-ink text-sm font-bold">{t("form.uses")}</span>
          <StudioSegmented<CodeUses>
            label={t("form.uses")}
            value={form.uses}
            onChange={form.setUses}
            options={[
              { value: "once", label: t("form.once") },
              { value: "limited", label: t("form.limited") },
              { value: "unlimited", label: t("form.unlimited") },
            ]}
            className="max-w-full justify-self-start"
          />
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {form.uses === "limited" && (
            <StudioField label={t("form.limit")}>
              <input
                type="number"
                inputMode="numeric"
                min={1}
                max={100000}
                value={form.limit}
                onChange={(e) => form.setLimit(e.target.value)}
                className={studioFieldClass}
              />
            </StudioField>
          )}
          <StudioField label={t("form.count")} hint={t("form.countHint")}>
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_CODES}
              value={form.count}
              onChange={(e) => form.setCount(e.target.value)}
              className={studioFieldClass}
            />
          </StudioField>
          <StudioField label={t("form.expires")} hint={t("form.expiresHint")}>
            <input type="date" value={form.expires} onChange={(e) => form.setExpires(e.target.value)} className={studioFieldClass} />
          </StudioField>
        </div>

        <StudioField label={t("form.label")}>
          <input
            maxLength={120}
            value={form.label}
            onChange={(e) => form.setLabel(e.target.value)}
            placeholder={tCourses("codes.form.labelPlaceholder")}
            className={studioFieldClass}
          />
        </StudioField>
      </form>
    </StudioDialog>
  );
}
