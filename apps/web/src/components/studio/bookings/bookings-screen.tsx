"use client";

import { CalendarCheck2, Inbox, Link2, Lock, Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import {
  formatPreferred,
  requestDetail,
  useBookings,
  type BookingTab,
  type BookingView,
} from "@/components/courses/use-bookings";
import type { BookingRequestRow, BookingStatus, BookingSummary } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import { formatRelativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { StudioChip, StudioEmpty, StudioNote } from "../feedback";
import { StudioInitial, StudioList, StudioListRow } from "../list";
import { STUDIO_CELL, StudioListFailed, StudioListLoading, StudioNoMatch } from "../list-states";
import { StudioPageHeader, StudioPanel } from "../panel";
import { StudioSegmented } from "../segmented";
import { useStudioData } from "../studio-data";
import { StudioTable, StudioTd, StudioTh, StudioTr } from "../table";
import { studioFieldClass, StudioSearch, StudioTabs } from "../toolbar";
import { ConfirmDialog } from "../courses/confirm-dialog";
import { BookingFormDialog } from "./form-dialog";
import { BookingForms } from "./forms-view";
import { BOOKING_TONE, BookingRequestDialog } from "./request-dialog";
import { useExplainForm } from "./use-explain-form";

/** `/lms/bookings` in the studio. Without `booking.read` it says so and asks the server for nothing. */
export function StudioBookingsScreen() {
  const t = useTranslations("bookings");
  const { can } = useAuth();
  return can("booking.read") ? <Bookings /> : <StudioEmpty icon={Lock} title={t("noAccess")} />;
}

/**
 * The requests visitors sent, open ones first, and the forms they sent them through. A request opens
 * in a window over the list; after anything changes, the frame's own count of new requests is read
 * again, so the sidebar's badge follows.
 */
function Bookings() {
  const t = useTranslations("studio.bookings");
  const tOld = useTranslations("bookings");
  const tNav = useTranslations("studio.nav");
  const { refresh: refreshStudio } = useStudioData();
  const desk = useBookings({ explain: useExplainForm() });
  const { alert, canManage, view, forms } = desk;
  const [openId, setOpenId] = useState<string | null>(null);
  const dialogOpen = openId !== null || desk.editing !== null || desk.deletingForm !== null;
  // With no form at all there is nothing to switch between: the page is about making the first one.
  const noForms = forms !== null && !desk.formsFailed && forms.length === 0;
  const nothingYet = noForms && desk.summary !== null && desk.summary.stats.total === 0;
  const error = alert?.variant === "error" ? alert.message : null;

  return (
    <div data-testid="studio-bookings">
      <StudioPageHeader
        title={tNav("lmsBookings")}
        action={
          canManage && !nothingYet ? (
            <StudioButton
              kind={view === "forms" ? "primary" : "outline"}
              size="lg"
              icon={Plus}
              onClick={() => {
                desk.dismissAlert();
                desk.startForm(null);
              }}
              data-testid="studio-create-form"
            >
              {t("create")}
            </StudioButton>
          ) : undefined
        }
      />

      {/* Over an open dialog the words are in the dialog; here they would be behind it. */}
      {alert !== null && !dialogOpen && !desk.loadFailed && (
        <StudioNote
          tone={alert.variant === "error" ? "bad" : "info"}
          className="mb-[14px] lg:mb-5"
          data-testid="studio-bookings-alert"
        >
          {alert.message}
        </StudioNote>
      )}

      {!nothingYet && (
        <div className="mb-[14px] lg:mb-5">
          <StudioSegmented<BookingView>
            label={t("view")}
            value={view}
            onChange={desk.setView}
            options={[
              { value: "requests", label: tOld("view.requests") },
              { value: "forms", label: tOld("view.forms") },
            ]}
          />
        </div>
      )}

      {view === "forms" || nothingYet ? (
        <BookingForms desk={desk} />
      ) : (
        <Requests desk={desk} onOpen={setOpenId} />
      )}

      {openId !== null && (
        <BookingRequestDialog
          key={openId}
          requestId={openId}
          canManage={canManage}
          onClose={() => setOpenId(null)}
          onChanged={() => {
            desk.refresh();
            refreshStudio();
          }}
          onDeleted={() => {
            setOpenId(null);
            desk.refresh();
            refreshStudio();
            desk.showAlert("success", tOld("alerts.requestDeleted"));
          }}
        />
      )}

      {desk.editing !== null && (
        <BookingFormDialog
          key={desk.editing === "new" ? "new" : desk.editing.id}
          form={desk.editing === "new" ? null : desk.editing}
          preset={desk.preset}
          siteUrl={desk.siteUrl}
          busy={desk.busy}
          error={error}
          onClose={() => {
            desk.dismissAlert();
            desk.closeForm();
          }}
          onSave={(input) => {
            desk.dismissAlert();
            void desk.saveForm(input);
          }}
        />
      )}

      <ConfirmDialog
        open={desk.deletingForm !== null}
        title={tOld("confirm.deleteFormTitle")}
        body={
          <>
            <strong className="text-studio-ink [overflow-wrap:anywhere]">
              <bdi>{desk.deletingForm?.title}</bdi>
            </strong>
            <br />
            {t("deleteFormBody")}
          </>
        }
        confirmLabel={t("deleteForm")}
        busy={desk.busy}
        error={error}
        onCancel={() => {
          desk.dismissAlert();
          desk.cancelDeleteForm();
        }}
        onConfirm={() => void desk.confirmDeleteForm()}
      />
    </div>
  );
}

export type BookingDesk = ReturnType<typeof useBookings>;

const TABS: BookingTab[] = [
  "open",
  "NEW",
  "CONTACTED",
  "CONFIRMED",
  "COMPLETED",
  "CANCELLED",
  "all",
];

function tabCount(stats: BookingSummary["stats"], tab: BookingTab): number {
  if (tab === "all") return stats.total;
  if (tab === "open") return stats.open;
  return stats[tab.toLowerCase() as Lowercase<BookingStatus>];
}

function Requests({ desk, onOpen }: { desk: BookingDesk; onOpen: (id: string) => void }) {
  const t = useTranslations("studio.bookings");
  const tOld = useTranslations("bookings");
  const locale = useLocale();
  const { rows, forms, tab, page, pages, loading } = desk;
  const stats = desk.summary?.stats ?? null;
  const searching = desk.search.trim() !== "" || desk.formId !== "";
  const none = stats?.total === 0 && !searching;

  return (
    <StudioPanel flush aria-busy={loading}>
      {!none && (
        <>
          <StudioTabs<BookingTab>
            label={t("tabs")}
            value={tab}
            onChange={desk.setTab}
            options={TABS.map((value) => ({
              value,
              label:
                value === "open" || value === "all"
                  ? tOld(`filter.${value}`)
                  : tOld(`status.${value}`),
              // The counts are of every request; next to a searched list they would say something else.
              count: stats === null || searching ? undefined : tabCount(stats, value),
            }))}
            className="pt-1"
          />
          <div className="border-studio-rule flex flex-wrap items-center gap-2.5 border-b px-4 py-3.5 md:px-6">
            <StudioSearch
              value={desk.search}
              onChange={desk.setSearch}
              label={t("search")}
              placeholder={t("searchPlaceholder")}
              className="min-w-0 flex-1 basis-56 md:max-w-sm"
            />
            {forms !== null && (forms.length > 1 || desk.formId !== "") && (
              <select
                aria-label={tOld("filter.form")}
                value={desk.formId}
                onChange={(e) => desk.setFormId(e.target.value)}
                className={cn(studioFieldClass, "md:w-56")}
              >
                <option value="">{tOld("filter.allForms")}</option>
                {forms.map((form) => (
                  <option key={form.id} value={form.id}>
                    {form.title}
                  </option>
                ))}
              </select>
            )}
          </div>
        </>
      )}

      {desk.loadFailed ? (
        <StudioListFailed
          data-testid="studio-bookings-failed"
          onRetry={() => {
            desk.dismissAlert();
            desk.refresh();
          }}
        >
          {t("failed")}
        </StudioListFailed>
      ) : loading && rows.length === 0 ? (
        <StudioListLoading data-testid="studio-bookings-loading" />
      ) : none ? (
        <StudioEmpty
          icon={Inbox}
          title={t("empty")}
          hint={t("emptyHint")}
          action={
            <StudioButton icon={Link2} onClick={() => desk.setView("forms")}>
              {t("toForms")}
            </StudioButton>
          }
        />
      ) : rows.length === 0 ? (
        <StudioNoMatch
          icon={CalendarCheck2}
          searching={searching}
          emptyTab={tab === "open" ? t("emptyOpen") : t("emptyTab")}
          onShowAll={() => {
            desk.setSearch("");
            desk.setFormId("");
            desk.setTab("all");
          }}
        />
      ) : (
        <div className={cn("transition-opacity", loading && "opacity-60")}>
          <RequestRows rows={rows} onOpen={onOpen} />
          {pages > 1 && (
            <div className="border-studio-rule flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 md:px-6">
              <p className="text-studio-muted text-[13px]">
                {t("pageOf", {
                  page: formatNumber(page, locale),
                  pages: formatNumber(pages, locale),
                })}
              </p>
              <div className="flex gap-2">
                <StudioButton
                  size="sm"
                  disabled={page <= 1 || loading}
                  onClick={() => desk.setPage(page - 1)}
                >
                  {tOld("prev")}
                </StudioButton>
                <StudioButton
                  size="sm"
                  disabled={page >= pages || loading}
                  onClick={() => desk.setPage(page + 1)}
                >
                  {tOld("next")}
                </StudioButton>
              </div>
            </div>
          )}
        </div>
      )}
    </StudioPanel>
  );
}

function RequestRows({
  rows,
  onOpen,
}: {
  rows: BookingRequestRow[];
  onOpen: (id: string) => void;
}) {
  const t = useTranslations("studio.bookings");
  const tOld = useTranslations("bookings");
  const locale = useLocale();

  const cells = rows.map((row, i) => ({
    row,
    tone: i % 2 === 1 ? ("warm" as const) : ("blue" as const),
    about: requestDetail(row),
    preferred: row.preferred_date ? formatPreferred(row, numeralLocale(locale)) : null,
    received: row.created_at ? formatRelativeTime(row.created_at, locale) : "—",
    status: <StudioChip tone={BOOKING_TONE[row.status]}>{tOld(`status.${row.status}`)}</StudioChip>,
    label: t("openNamed", { name: row.full_name }),
  }));

  return (
    <>
      <StudioList className="px-4 md:hidden" data-testid="studio-bookings-cards">
        {cells.map(({ row, tone, about, preferred, received, status, label }) => (
          <StudioListRow
            key={row.id}
            onClick={() => onOpen(row.id)}
            label={label}
            leading={<StudioInitial name={row.full_name} tone={tone} className="self-start" />}
            title={<bdi>{row.full_name}</bdi>}
            meta={
              <span className="grid grid-cols-1 gap-1.5">
                <span>
                  <bdi>{row.form_title}</bdi>
                  {about && (
                    <>
                      {" · "}
                      <bdi>{about}</bdi>
                    </>
                  )}
                </span>
                {preferred && <strong className="text-studio-ink">{preferred}</strong>}
                <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  {status}
                  <span>{received}</span>
                </span>
              </span>
            }
          />
        ))}
      </StudioList>

      <div className="hidden md:block" data-testid="studio-bookings-table">
        <StudioTable
          caption={tOld("title")}
          head={
            <>
              <StudioTh className={STUDIO_CELL}>{tOld("col.name")}</StudioTh>
              <StudioTh className={STUDIO_CELL}>{t("about")}</StudioTh>
              <StudioTh className={STUDIO_CELL}>{t("request.preferred")}</StudioTh>
              <StudioTh className={STUDIO_CELL}>{tOld("col.status")}</StudioTh>
              <StudioTh className={STUDIO_CELL}>{tOld("col.received")}</StudioTh>
            </>
          }
        >
          {cells.map(({ row, tone, about, preferred, received, status, label }) => (
            <StudioTr key={row.id} onClick={() => onOpen(row.id)}>
              <StudioTd className={STUDIO_CELL}>
                <button
                  type="button"
                  aria-label={label}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpen(row.id);
                  }}
                  className="studio-focus group flex min-h-10 min-w-[10rem] items-center gap-3 rounded-[6px] text-start"
                >
                  <StudioInitial name={row.full_name} tone={tone} />
                  <span className="min-w-0">
                    <span className="group-hover:text-studio-blue-ink block font-bold [overflow-wrap:anywhere]">
                      <bdi>{row.full_name}</bdi>
                    </span>
                    <span className="text-studio-muted block text-[13px] whitespace-nowrap">
                      <bdi dir="ltr">{row.phone}</bdi>
                    </span>
                  </span>
                </button>
              </StudioTd>
              <StudioTd className={STUDIO_CELL}>
                <span className="block min-w-[8rem] [overflow-wrap:anywhere]">
                  <bdi>{row.form_title}</bdi>
                </span>
                {about && (
                  <span className="text-studio-muted block text-[13px] [overflow-wrap:anywhere]">
                    <bdi>{about}</bdi>
                  </span>
                )}
              </StudioTd>
              <StudioTd className={STUDIO_CELL}>{preferred ?? "—"}</StudioTd>
              <StudioTd className={STUDIO_CELL}>{status}</StudioTd>
              <StudioTd className={cn(STUDIO_CELL, "text-studio-muted whitespace-nowrap")}>
                {received}
              </StudioTd>
            </StudioTr>
          ))}
        </StudioTable>
      </div>
    </>
  );
}
