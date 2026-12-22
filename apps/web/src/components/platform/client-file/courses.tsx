"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useToast } from "@/components/ui/toast";
import {
  ApiError,
  setLmsCourseStatus,
  setLmsLearnerStatus,
  type LmsAcademyCourse,
  type LmsAcademyLearner,
  type LmsCourseStatus,
} from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { PfFormDialog } from "../form-dialog";
import { longDay } from "../format";
import { PfDetail, PfEmpty, PfPanel, PfTag, type Tone } from "../parts";
import { PfTable, type PfColumn } from "../table";
import { useClientFile } from "./context";

const COURSE_TONE: Record<LmsCourseStatus, Tone> = { PUBLISHED: "green", DRAFT: "orange", ARCHIVED: "gray" };

/** The refusals whose own words are written for the client's owner, said here for the person who can lift them. */
const REFUSED: Record<string, "atCourses" | "atLearners" | "notPurchasable" | "notReady"> = {
  course_limit_reached: "atCourses",
  learner_limit_reached: "atLearners",
  course_not_purchasable: "notPurchasable",
  course_content_not_ready: "notReady",
};

function useRefusal() {
  const t = useTranslations("platform.file.courses");
  return (e: unknown): Error => {
    const code = e instanceof ApiError ? (e.body as { code?: string } | undefined)?.code : undefined;
    const known = code !== undefined && Object.hasOwn(REFUSED, code) ? REFUSED[code] : undefined;
    return known !== undefined ? new Error(t(known)) : e instanceof Error ? e : new Error(t("failed"));
  };
}

/** «الكورسات والطلاب»: what this client publishes and who signs in to it, with the way to stop either. */
export function CoursesTab() {
  const t = useTranslations("platform.file");
  const { courses } = useClientFile();
  if (!courses) {
    return (
      <PfPanel>
        <PfEmpty title={t("unread")} />
      </PfPanel>
    );
  }
  return (
    <div className="pf-pile" data-testid="client-lms-tab">
      <Courses rows={courses.courses} />
      <Learners rows={courses.learners} />
      <div className="pf-two">
        <Numbers />
        <Latest />
      </div>
    </div>
  );
}

function Courses({ rows }: { rows: readonly LmsAcademyCourse[] }) {
  const t = useTranslations("platform.file.courses");
  const tStatus = useTranslations("adminLms.courseStatus");
  const locale = useLocale();
  const toast = useToast();
  const { can } = useAuth();
  const { id, reload } = useClientFile();
  const refusal = useRefusal();
  const [ask, setAsk] = useState<{ course: LmsAcademyCourse; to: LmsCourseStatus } | null>(null);
  const manages = can("platform.manage");
  const word = (to: LmsCourseStatus) => t(to === "PUBLISHED" ? "publish" : to === "DRAFT" ? "unpublish" : "archive");

  const columns: PfColumn<LmsAcademyCourse>[] = [
    { key: "title", label: t("course"), cell: (row) => <b>{row.title}</b> },
    { key: "status", label: t("status"), cell: (row) => <PfTag tone={COURSE_TONE[row.status]}>{tStatus(row.status)}</PfTag> },
    { key: "lessons", label: t("lessons"), cell: (row) => formatNumber(row.lessons, locale) },
    { key: "learners", label: t("learners"), cell: (row) => formatNumber(row.learners, locale) },
    ...(manages
      ? [
          {
            key: "act",
            label: t("action"),
            cell: (row: LmsAcademyCourse) => (
              <span className="pf-acts">
                {row.status === "PUBLISHED" ? (
                  <button type="button" className="pf-btn" onClick={() => setAsk({ course: row, to: "DRAFT" })} data-testid={`lms-course-unpublish-${row.id}`}>
                    {t("unpublish")}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="pf-btn"
                    disabled={row.lessons === 0}
                    title={row.lessons === 0 ? t("needsLesson") : undefined}
                    onClick={() => setAsk({ course: row, to: "PUBLISHED" })}
                    data-testid={`lms-course-publish-${row.id}`}
                  >
                    {t(row.status === "ARCHIVED" ? "republish" : "publish")}
                  </button>
                )}
                {row.status !== "ARCHIVED" && (
                  <button type="button" className="pf-btn" onClick={() => setAsk({ course: row, to: "ARCHIVED" })} data-testid={`lms-course-archive-${row.id}`}>
                    {t("archive")}
                  </button>
                )}
              </span>
            ),
          },
        ]
      : []),
  ];

  return (
    <PfPanel title={t("title")} data-testid="client-courses">
      <PfTable columns={columns} rows={rows} rowKey={(row) => row.id} limit={4} empty={<PfEmpty title={t("none")} />} />
      {ask !== null && (
        <PfFormDialog
          title={word(ask.to)}
          explain={
            <>
              {ask.course.title}
              <br />
              {t(ask.to === "PUBLISHED" ? "publishExplain" : ask.to === "DRAFT" ? "unpublishExplain" : "archiveExplain")}
            </>
          }
          submit={word(ask.to)}
          danger={ask.to !== "PUBLISHED"}
          onClose={() => setAsk(null)}
          onSubmit={async () => {
            await setLmsCourseStatus(id, ask.course.id, ask.to).catch((e: unknown) => {
              throw refusal(e);
            });
            toast.success(t("courseDone"));
            reload();
          }}
          data-testid="course-dialog"
        />
      )}
    </PfPanel>
  );
}

function Learners({ rows }: { rows: readonly LmsAcademyLearner[] }) {
  const t = useTranslations("platform.file.courses");
  const locale = useLocale();
  const toast = useToast();
  const { can } = useAuth();
  const { id, reload } = useClientFile();
  const refusal = useRefusal();
  const [ask, setAsk] = useState<LmsAcademyLearner | null>(null);
  const manages = can("platform.manage");

  const columns: PfColumn<LmsAcademyLearner>[] = [
    {
      key: "name",
      label: t("learner"),
      cell: (row) => (
        <>
          <b>{row.full_name}</b>
          <small dir="ltr">{row.email}</small>
        </>
      ),
    },
    { key: "status", label: t("signIn"), cell: (row) => <PfTag tone={row.status === "ACTIVE" ? "green" : "red"}>{t(row.status === "ACTIVE" ? "active" : "blocked")}</PfTag> },
    { key: "enrollments", label: t("enrollments"), cell: (row) => formatNumber(row.enrollments, locale) },
    { key: "last", label: t("lastLogin"), cell: (row) => (row.last_login_at === null ? t("never") : longDay(row.last_login_at, locale)) },
    ...(manages
      ? [
          {
            key: "act",
            label: t("action"),
            cell: (row: LmsAcademyLearner) => (
              <button type="button" className="pf-btn" onClick={() => setAsk(row)} data-testid={`lms-learner-toggle-${row.id}`}>
                {t(row.status === "ACTIVE" ? "block" : "unblock")}
              </button>
            ),
          },
        ]
      : []),
  ];
  const blocking = ask?.status === "ACTIVE";

  return (
    <PfPanel title={t("learnersTitle")} data-testid="client-learners">
      <PfTable columns={columns} rows={rows} rowKey={(row) => row.id} limit={5} empty={<PfEmpty title={t("noLearners")} />} />
      {ask !== null && (
        <PfFormDialog
          title={t(blocking ? "block" : "unblock")}
          explain={
            <>
              {ask.full_name}
              <br />
              {t(blocking ? "blockExplain" : "unblockExplain")}
            </>
          }
          submit={t(blocking ? "block" : "unblock")}
          danger={blocking}
          onClose={() => setAsk(null)}
          onSubmit={async () => {
            await setLmsLearnerStatus(id, ask.id, blocking ? "BLOCKED" : "ACTIVE").catch((e: unknown) => {
              throw refusal(e);
            });
            toast.success(t("learnerDone"));
            reload();
          }}
          data-testid="learner-dialog"
        />
      )}
    </PfPanel>
  );
}

function Numbers() {
  const t = useTranslations("platform.file.courses");
  const locale = useLocale();
  const { courses } = useClientFile();
  if (!courses) return null;
  const { stats } = courses;
  const n = (value: number) => formatNumber(value, locale);
  const of = (part: number, whole: number) => t("of", { part: n(part), whole: n(whole) });
  return (
    <PfPanel title={t("numbers")} data-testid="client-lms-numbers">
      <div className="pf-pad">
        <PfDetail label={t("number.courses")}>{of(stats.courses_published, stats.courses_total)}</PfDetail>
        <PfDetail label={t("number.lessons")}>{n(stats.lessons)}</PfDetail>
        <PfDetail label={t("number.learners")}>{of(stats.active_learners, stats.learners)}</PfDetail>
        <PfDetail label={t("number.enrollments")}>{of(stats.active_enrollments, stats.enrollments)}</PfDetail>
        <PfDetail label={t("number.codes")}>{of(stats.redeemed_codes, stats.codes)}</PfDetail>
        <PfDetail label={t("number.completed")}>{n(stats.completed_lessons)}</PfDetail>
        <PfDetail label={t("number.quizzes")}>{n(stats.quiz_attempts)}</PfDetail>
        <PfDetail label={t("number.certificates")}>{n(stats.certificates)}</PfDetail>
        <PfDetail label={t("number.failed")}>{stats.media_failed > 0 ? <PfTag tone="red">{n(stats.media_failed)}</PfTag> : n(0)}</PfDetail>
      </div>
    </PfPanel>
  );
}

function Latest() {
  const t = useTranslations("platform.file.courses");
  const locale = useLocale();
  const { courses } = useClientFile();
  const rows = courses?.recent_enrollments ?? [];
  return (
    <PfPanel title={t("latest")} data-testid="client-latest">
      {rows.length === 0 ? (
        <PfEmpty title={t("noEnrollments")} />
      ) : (
        <div className="pf-pad">
          {rows.map((row) => (
            <PfDetail key={row.id} label={row.learner_name} hint={row.course_title}>
              {longDay(row.enrolled_at, locale)}
            </PfDetail>
          ))}
        </div>
      )}
    </PfPanel>
  );
}
