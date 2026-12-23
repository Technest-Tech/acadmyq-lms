"use client";

import { Award, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { useCertificateActions, useCertificateCandidates } from "@/components/courses/use-certificates";
import type { CertificatePage, CertificateRow } from "@/lib/studio-api";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { fieldClass, StudioField } from "../courses/fields";
import { StudioDialog } from "../dialog";
import { StudioEmpty, StudioNote } from "../feedback";
import { StudioListFailed, StudioListLoading } from "../list-states";
import { StudioSearch } from "../toolbar";

/** A certificate given by hand: to anyone who studies the course and has none, finished or not. */
export function IssueCertificateDialog({
  courses,
  courseId: from,
  onClose,
  onIssued,
}: {
  courses: CertificatePage["courses"];
  /** The course the list is narrowed to, if any: where the trainer already is. */
  courseId: string;
  onClose: () => void;
  onIssued: (certificate: CertificateRow) => void;
}) {
  const t = useTranslations("studio.certificates.register");
  const tLearners = useTranslations("studio.learners");
  const tForm = useTranslations("courses.form");
  const open = courses.filter((course) => course.open);
  const [courseId, setCourseId] = useState(open.some((c) => c.id === from) ? from : open.length === 1 ? open[0]!.id : "");
  const [learnerId, setLearnerId] = useState("");
  const candidates = useCertificateCandidates(courseId);
  const actions = useCertificateActions();
  const group = useId();
  const chosen = candidates.learners?.find((learner) => learner.id === learnerId);

  return (
    <StudioDialog
      open
      onClose={onClose}
      size="lg"
      title={t("issue.title")}
      description={t("issue.hint")}
      footer={
        <>
          <StudioButton kind="quiet" disabled={actions.busy} onClick={onClose}>
            {tForm("cancel")}
          </StudioButton>
          <StudioButton
            kind="primary"
            icon={Award}
            disabled={actions.busy || chosen === undefined}
            onClick={async () => {
              if (chosen === undefined) return;
              const certificate = await actions.issue(chosen.id, courseId);
              if (certificate !== null) onIssued(certificate);
            }}
            data-testid="issue-submit"
          >
            {t("issue.submit")}
          </StudioButton>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4" data-testid="issue-certificate">
        {actions.error !== null && <StudioNote tone="bad">{actions.error}</StudioNote>}
        <StudioField label={t("column.course")}>
          {(field) => (
            <select
              {...field}
              value={courseId}
              onChange={(e) => {
                actions.dismiss();
                setLearnerId("");
                setCourseId(e.target.value);
              }}
              className={fieldClass}
            >
              <option value="" disabled>
                {t("issue.chooseCourse")}
              </option>
              {open.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.title}
                </option>
              ))}
            </select>
          )}
        </StudioField>

        {courseId !== "" && (
          <div className="grid grid-cols-1 gap-2">
            <StudioSearch
              value={candidates.search}
              onChange={candidates.setSearch}
              label={tLearners("search")}
              placeholder={t("issue.searchPlaceholder")}
            />
            <div className="border-studio-rule rounded-studio-control overflow-hidden border">
              {candidates.failed ? (
                <StudioListFailed onRetry={candidates.retry}>{tLearners("failed")}</StudioListFailed>
              ) : candidates.learners === null ? (
                <StudioListLoading />
              ) : candidates.learners.length === 0 ? (
                <StudioEmpty compact icon={Users} title={t(candidates.searching ? "issue.noMatch" : "issue.nobody")} className="p-4" />
              ) : (
                <fieldset className="max-h-72 overflow-y-auto">
                  <legend className="sr-only">{t("column.learner")}</legend>
                  {candidates.learners.map((learner) => (
                    <label
                      key={learner.id}
                      className={cn(
                        "border-studio-rule hover:bg-studio-sunken has-checked:bg-studio-tint flex cursor-pointer items-start gap-3 border-b px-3.5 py-3 last:border-b-0",
                      )}
                    >
                      <input
                        type="radio"
                        name={group}
                        value={learner.id}
                        checked={learnerId === learner.id}
                        onChange={() => {
                          actions.dismiss();
                          setLearnerId(learner.id);
                        }}
                        className="studio-focus accent-studio-blue mt-[3px] size-[18px] shrink-0"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="text-studio-ink block text-sm font-bold [overflow-wrap:anywhere]">
                          <bdi>{learner.full_name}</bdi>
                        </span>
                        <span className="text-studio-muted block text-[13px] leading-[1.7] [overflow-wrap:anywhere]">
                          <bdi>{learner.email}</bdi>
                        </span>
                      </span>
                      <span className="text-studio-muted shrink-0 text-[13px] leading-[1.9] tabular-nums">
                        {tLearners("progressLabel", { done: learner.lessons_done, total: learner.lessons_total })}
                      </span>
                    </label>
                  ))}
                </fieldset>
              )}
            </div>
          </div>
        )}

        {chosen !== undefined && chosen.lessons_done < chosen.lessons_total && (
          <StudioNote tone="wait" data-testid="issue-unfinished">
            {t.rich("issue.unfinished", { name: () => <bdi>{chosen.full_name}</bdi> })}
          </StudioNote>
        )}
      </div>
    </StudioDialog>
  );
}
