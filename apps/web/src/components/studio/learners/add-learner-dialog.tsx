"use client";

import { Check, Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { useAddLearner, useCoursePick } from "@/components/courses/use-learner-intake";
import type { CourseLearnerRow, LearnerAddStatus } from "@/lib/api";
import { StudioButton } from "../button";
import { StudioDialog } from "../dialog";
import { StudioNote } from "../feedback";
import { StudioField, studioFieldClass } from "../toolbar";
import { CoursePick } from "./course-pick";

/**
 * A student typed in by the trainer, or more courses for one who has an account (`learner`). No
 * password is asked for: the student gets a link and chooses it.
 */
export function AddLearnerDialog({
  learner,
  onClose,
  onAdded,
}: {
  learner: CourseLearnerRow | null;
  onClose: () => void;
  onAdded: (status: LearnerAddStatus, email: string) => void;
}) {
  const t = useTranslations("studio.learners.add");
  const tCourses = useTranslations("courses");
  const id = useId();
  const pick = useCoursePick();
  const form = useAddLearner({ learner, onAdded });

  return (
    <StudioDialog
      open
      onClose={onClose}
      size="lg"
      title={learner === null ? t("title") : t("giveTitle", { name: learner.full_name })}
      footer={
        <div className="flex w-full flex-wrap items-center justify-end gap-2">
          <StudioButton kind="quiet" disabled={form.busy} onClick={onClose}>
            {tCourses("form.cancel")}
          </StudioButton>
          <StudioButton
            type="submit"
            form={id}
            kind="primary"
            icon={learner === null ? Plus : Check}
            disabled={form.busy || !form.ready || (learner !== null && pick.picked.length === 0)}
            data-testid="studio-learner-add-submit"
          >
            {t(learner === null ? "submit" : "giveSubmit")}
          </StudioButton>
        </div>
      }
    >
      <form
        id={id}
        noValidate
        className="grid grid-cols-1 gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          void form.submit(pick.picked);
        }}
      >
        {form.error !== null && <StudioNote tone="bad">{form.error}</StudioNote>}

        {learner === null && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <StudioField label={tCourses("learners.column.name")} className="sm:col-span-2">
              <input
                value={form.name}
                onChange={(e) => form.setName(e.target.value)}
                maxLength={255}
                autoComplete="off"
                dir="auto"
                className={studioFieldClass}
              />
            </StudioField>
            <StudioField label={tCourses("learners.column.email")} hint={t("emailHint")}>
              <input
                type="email"
                inputMode="email"
                value={form.email}
                onChange={(e) => form.setEmail(e.target.value)}
                maxLength={255}
                autoComplete="off"
                spellCheck={false}
                dir="ltr"
                className={studioFieldClass}
              />
            </StudioField>
            <StudioField label={t("phone")}>
              <input
                type="tel"
                inputMode="tel"
                value={form.phone}
                onChange={(e) => form.setPhone(e.target.value)}
                maxLength={32}
                autoComplete="off"
                dir="ltr"
                className={studioFieldClass}
              />
            </StudioField>
          </div>
        )}

        <CoursePick pick={pick} label={t("courses")} />

        <p className="text-studio-muted text-[13px] leading-[1.8]">{t(learner === null ? "note" : "giveNote")}</p>
      </form>
    </StudioDialog>
  );
}
