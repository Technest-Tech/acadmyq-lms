"use client";

import { Award, Download, FileDown, Lock, Palette, Plus, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import type { CertLang } from "@/components/certificates/certificate-designs";
import { CERTIFICATES_IN_A_FILE, useCertificates, type CertificateTab } from "@/components/courses/use-certificates";
import { useFlash } from "@/components/courses/use-flash";
import { certificateDate } from "@/components/learn/use-certificate";
import { formatNumber } from "@/lib/money";
import { printCertificates, type CertificateRow } from "@/lib/studio-api";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { StudioChip, StudioEmpty, StudioNote } from "../feedback";
import { StudioList, StudioListRow } from "../list";
import { STUDIO_CELL, StudioListFailed, StudioListLoading, StudioNoMatch } from "../list-states";
import { StudioPageHeader, StudioPanel } from "../panel";
import { StudioTable, StudioTd, StudioTh, StudioTr } from "../table";
import { studioFieldClass, StudioSearch, StudioTabs } from "../toolbar";
import { CertificateDialog } from "./certificate-dialog";
import { IssueCertificateDialog } from "./issue-dialog";
import { CertificateLanguage } from "./language";
import { useCertificatePdf } from "./use-certificate-pdf";

/**
 * `/lms/certificates`: every certificate the trainer's learners were given. Found by name, email or
 * number; opened, taken as one PDF of several or an Excel list; given by hand, put right or taken
 * back. Whoever sees the learners sees them; the rest, and the certificate's own look one page away,
 * is for whoever manages the courses.
 */
export function StudioCertificatesScreen() {
  const t = useTranslations("studio.certificates.register");
  const tCourses = useTranslations("courses");
  const tSales = useTranslations("courses.sales");
  const locale = useLocale();
  const { can } = useAuth();
  const allowed = can("learner.read");
  const canManage = can("course.manage");
  const list = useCertificates({ enabled: allowed });
  const { flash, show, dismiss } = useFlash();
  const [open, setOpen] = useState<CertificateRow | null>(null);
  const [issuing, setIssuing] = useState(false);
  const [lang, setLang] = useState<CertLang>(locale === "ar" ? "ar" : "en");
  const pdf = useCertificatePdf();

  if (!allowed) return <StudioEmpty icon={Lock} title={tCourses("noAccess")} />;

  const { rows, total, counts, loading, failed, unread, narrowed, picked } = list;
  const none = !unread && counts.all === 0 && !narrowed;
  const number = (value: number) => formatNumber(value, locale);

  async function downloadPicked() {
    dismiss();
    const course = list.courses.find((one) => one.id === list.courseId)?.title ?? "";
    // In the order they are listed, not the order they were ticked.
    const ids = rows.filter((row) => picked.includes(row.id)).map((row) => row.id);
    const made = await pdf.save(async () => (await printCertificates(ids)).certificates, {
      lang,
      name: () => [t("title"), course],
    });
    if (made === "saved") {
      list.pickAll(false);
      show("success", t("pdf.saved", { count: ids.length }));
    } else if (made === "failed") show("error", t("pdf.failed"));
  }

  const issue = canManage && list.courses.some((course) => course.open) && (
    <StudioButton
      kind="primary"
      size="lg"
      icon={Plus}
      onClick={() => {
        dismiss();
        setIssuing(true);
      }}
      data-testid="certificate-issue"
    >
      {t("issue.open")}
    </StudioButton>
  );
  const look = canManage && (
    <StudioButton size="lg" icon={Palette} href="/lms/certificates/design">
      {t("design")}
    </StudioButton>
  );

  return (
    <div data-testid="studio-certificates">
      <StudioPageHeader
        title={t("title")}
        subtitle={t("subtitle")}
        action={
          none ? undefined : (
            <>
              <StudioButton
                size="lg"
                icon={Download}
                disabled={list.busy || rows.length === 0}
                onClick={async () => {
                  dismiss();
                  if (!(await list.exportRows())) show("error", t("exportFailed"));
                }}
                data-testid="certificates-export"
              >
                {tSales("export")}
              </StudioButton>
              {look}
              {issue}
            </>
          )
        }
      />

      {flash !== null && (
        <StudioNote tone={flash.variant === "error" ? "bad" : "info"} className="mb-[14px] lg:mb-5" data-testid="certificates-alert">
          {flash.message}
        </StudioNote>
      )}

      <StudioPanel flush aria-busy={loading}>
        {!none && !unread && (
          <>
            <StudioTabs<CertificateTab>
              label={t("column.status")}
              value={list.tab}
              onChange={list.setTab}
              options={[
                { value: "all", label: t("status.all"), count: counts.all },
                { value: "VALID", label: t("status.VALID"), count: counts.valid },
                { value: "REVOKED", label: t("status.REVOKED"), count: counts.revoked },
              ]}
              className="pt-1"
            />
            <div className="border-studio-rule grid grid-cols-1 gap-3 border-b px-4 py-3.5 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] md:px-6">
              <StudioSearch value={list.search} onChange={list.setSearch} label={t("search")} placeholder={t("searchPlaceholder")} />
              <select
                aria-label={t("column.course")}
                value={list.courseId}
                onChange={(e) => list.setCourseId(e.target.value)}
                className={studioFieldClass}
              >
                <option value="">{t("allCourses")}</option>
                {list.courses.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.title}
                  </option>
                ))}
              </select>
            </div>
          </>
        )}

        {picked.length > 0 && (
          <div
            className="bg-studio-tint border-studio-rule flex flex-wrap items-center gap-x-4 gap-y-3 border-b px-4 py-3 md:px-6"
            data-testid="certificates-picked"
          >
            <p className="text-studio-blue-ink me-auto text-sm font-bold" role="status">
              {pdf.progress === null
                ? t("picked", { count: picked.length })
                : pdf.progress.total === 0
                  ? t("pdf.making")
                  : t("pdf.progress", { done: number(pdf.progress.done + 1), total: number(pdf.progress.total) })}
              {list.pickedFull && pdf.progress === null && (
                <span className="text-studio-muted block text-[13px] font-normal">{t("pickedFull", { max: number(CERTIFICATES_IN_A_FILE) })}</span>
              )}
            </p>
            {pdf.progress === null ? (
              <>
                <CertificateLanguage lang={lang} onLang={setLang} />
                <StudioButton size="sm" icon={FileDown} onClick={() => void downloadPicked()} data-testid="certificates-pdf">
                  {t("pdf.several")}
                </StudioButton>
                <StudioButton size="sm" kind="quiet" icon={X} onClick={() => list.pickAll(false)}>
                  {t("unpick")}
                </StudioButton>
              </>
            ) : (
              <StudioButton size="sm" kind="quiet" onClick={pdf.stop}>
                {t("pdf.stop")}
              </StudioButton>
            )}
          </div>
        )}

        {failed && unread ? (
          <StudioListFailed data-testid="certificates-failed" onRetry={list.refresh}>
            {t("failed")}
          </StudioListFailed>
        ) : unread ? (
          <StudioListLoading data-testid="certificates-loading" />
        ) : none ? (
          <StudioEmpty
            icon={Award}
            title={t("empty")}
            hint={t("emptyHint")}
            action={
              canManage ? (
                <div className="flex flex-wrap justify-center gap-2">
                  {look}
                  {issue}
                </div>
              ) : undefined
            }
          />
        ) : rows.length === 0 ? (
          <StudioNoMatch icon={Award} searching={narrowed} emptyTab={t("emptyTab")} onShowAll={list.clear} />
        ) : (
          <div className={cn("transition-opacity", loading && "opacity-60")}>
            {failed && (
              <StudioListFailed onRetry={list.refresh}>{t("failed")}</StudioListFailed>
            )}
            <Rows list={list} locked={pdf.progress !== null} onOpen={setOpen} />
            {rows.length < total && (
              <div className="border-studio-rule flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 md:px-6">
                <p className="text-studio-muted text-[13px]">{t("shown", { shown: number(rows.length), total: number(total) })}</p>
                <StudioButton size="sm" disabled={list.busy} onClick={() => void list.more()}>
                  {t("more")}
                </StudioButton>
              </div>
            )}
          </div>
        )}
      </StudioPanel>

      {open !== null && (
        <CertificateDialog
          certificate={open}
          canManage={canManage}
          onClose={() => setOpen(null)}
          onChanged={(now, what) => {
            setOpen(what === "renamed" ? now : null);
            show("success", t(`done.${what}`, { name: now.learner_name }));
            list.refresh();
          }}
        />
      )}
      {issuing && (
        <IssueCertificateDialog
          courses={list.courses}
          courseId={list.courseId}
          onClose={() => setIssuing(false)}
          onIssued={(certificate) => {
            setIssuing(false);
            show("success", t("done.issued", { name: certificate.learner_name }));
            list.refresh();
          }}
        />
      )}
      {pdf.stage}
    </div>
  );
}

/** Ticking one is for the PDF of several: a certificate that was taken back has none. */
function Pick({
  row,
  list,
  locked,
}: {
  row: CertificateRow;
  list: ReturnType<typeof useCertificates>;
  locked: boolean;
}) {
  const t = useTranslations("studio.certificates.register");
  const on = list.picked.includes(row.id);
  if (row.status !== "VALID") return null;
  return (
    <input
      type="checkbox"
      aria-label={t("pick", { name: row.learner_name, course: row.course_title })}
      checked={on}
      disabled={locked || (!on && list.pickedFull)}
      onChange={(e) => list.pick(row.id, e.target.checked)}
      className="studio-focus accent-studio-blue block size-[18px] shrink-0 cursor-pointer disabled:cursor-default"
    />
  );
}

function Rows({
  list,
  locked,
  onOpen,
}: {
  list: ReturnType<typeof useCertificates>;
  /** A PDF is being made: what goes into it does not change under it. */
  locked: boolean;
  onOpen: (row: CertificateRow) => void;
}) {
  const t = useTranslations("studio.certificates.register");
  const locale = useLocale();
  const { rows } = list;
  const chip = (row: CertificateRow) => (
    <StudioChip tone={row.status === "VALID" ? "ok" : "bad"}>{t(`status.${row.status}`)}</StudioChip>
  );

  return (
    <>
      <StudioList className="px-4 md:hidden" data-testid="certificates-cards">
        {rows.map((row) => (
          <li key={row.id} className="flex items-start gap-1">
            <span className="flex w-7 shrink-0 pt-[18px]">
              <Pick row={row} list={list} locked={locked} />
            </span>
            <ul className="min-w-0 flex-1">
              <StudioListRow
                onClick={() => onOpen(row)}
                label={t("openOne", { name: row.learner_name, course: row.course_title })}
                title={<bdi>{row.learner_name}</bdi>}
                meta={
                  <span className="grid grid-cols-1 gap-1">
                    <bdi>{row.course_title}</bdi>
                    <span>
                      {certificateDate(row.issued_on, locale)} · <bdi dir="ltr">{row.serial}</bdi>
                    </span>
                    {row.status === "REVOKED" && <span className="mt-0.5">{chip(row)}</span>}
                  </span>
                }
              />
            </ul>
          </li>
        ))}
      </StudioList>

      <div className="hidden md:block" data-testid="certificates-table">
        <StudioTable
          caption={t("title")}
          head={
            <>
              <StudioTh className={cn(STUDIO_CELL, "w-10")}>
                <input
                  type="checkbox"
                  aria-label={t("pickAll")}
                  checked={list.allPicked}
                  disabled={locked || rows.every((row) => row.status !== "VALID")}
                  onChange={(e) => list.pickAll(e.target.checked)}
                  className="studio-focus accent-studio-blue block size-[18px] cursor-pointer disabled:cursor-default"
                />
              </StudioTh>
              <StudioTh className={STUDIO_CELL}>{t("column.learner")}</StudioTh>
              <StudioTh className={STUDIO_CELL}>{t("column.course")}</StudioTh>
              <StudioTh className={STUDIO_CELL}>{t("column.serial")}</StudioTh>
              <StudioTh className={STUDIO_CELL}>{t("column.issued")}</StudioTh>
              <StudioTh className={STUDIO_CELL}>{t("column.status")}</StudioTh>
            </>
          }
        >
          {rows.map((row) => (
            <StudioTr key={row.id} onClick={() => onOpen(row)}>
              <td className={cn("px-4 py-3.5 align-middle", STUDIO_CELL)} onClick={(e) => e.stopPropagation()}>
                <Pick row={row} list={list} locked={locked} />
              </td>
              <StudioTd className={STUDIO_CELL}>
                <button
                  type="button"
                  aria-label={t("openOne", { name: row.learner_name, course: row.course_title })}
                  className="studio-focus text-start"
                >
                  <span className="text-studio-ink block font-bold [overflow-wrap:anywhere]">
                    <bdi>{row.learner_name}</bdi>
                  </span>
                  <span className="text-studio-muted block text-[13px] [overflow-wrap:anywhere]">
                    <bdi>{row.learner_email}</bdi>
                  </span>
                </button>
              </StudioTd>
              <StudioTd className={cn(STUDIO_CELL, "[overflow-wrap:anywhere]")}>
                <bdi>{row.course_title}</bdi>
              </StudioTd>
              <StudioTd className={cn(STUDIO_CELL, "whitespace-nowrap tabular-nums")}>
                <bdi dir="ltr">{row.serial}</bdi>
              </StudioTd>
              <StudioTd className={cn(STUDIO_CELL, "whitespace-nowrap")}>{certificateDate(row.issued_on, locale)}</StudioTd>
              <StudioTd className={STUDIO_CELL}>{chip(row)}</StudioTd>
            </StudioTr>
          ))}
        </StudioTable>
      </div>
    </>
  );
}
