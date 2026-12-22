"use client";

import {
  ArrowUpRight,
  CalendarCheck2,
  CalendarClock,
  Check,
  CircleDot,
  Copy,
  Eye,
  EyeOff,
  Inbox,
  ListChecks,
  Mail,
  MessageSquareText,
  MoreHorizontal,
  Pencil,
  Phone,
  Plus,
  SearchX,
  Sparkles,
  Trash2,
  UserRound,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import {
  CheckOption,
  Field,
  inputClass,
  selectClass,
  textareaClass,
} from "@/components/courses/form-bits";
import {
  EmptyState,
  InitialsAvatar,
  PageHeader,
  Panel,
  SearchField,
  SegmentedFilter,
  StatCard,
  StatusPill,
  tableHeadClass,
  TableSkeleton,
  tdClass,
  thClass,
  trClass,
  type PillTone,
} from "@/components/courses/lms-ui";
import { StringList } from "@/components/courses/site-editor-bits";
import {
  bookingPresets,
  bookingWhatsappHref,
  formatPreferred,
  requestDetail,
  typedSlug,
  useBookingFormDraft,
  useBookingRequest,
  useBookings,
  type BookingTab,
} from "@/components/courses/use-bookings";
import { AlertBanner } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Modal } from "@/components/ui/modal";
import {
  BOOKING_STATUSES,
  type BookingForm,
  type BookingFormInput,
  type BookingRequestRow,
  type BookingStatus,
} from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { formatRelativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";

/**
 * Booking requests (docs/lms/13) — "احجز استشارة", "احجز كورس", whatever the client named them.
 *
 * Two halves on one page: the INBOX (every request from every form, open ones first, because the
 * screen exists to get people called back) and the FORMS (what the site asks, and where it shows
 * it). One page rather than two sidebar items: a client with one form thinks of this as "my
 * bookings", and the forms are its settings.
 */

const STATUS_TONE: Record<BookingStatus, PillTone> = {
  NEW: "amber",
  CONTACTED: "blue",
  CONFIRMED: "emerald",
  COMPLETED: "violet",
  CANCELLED: "slate",
};

export { bookingWhatsappHref };

export function BookingsManager() {
  const t = useTranslations("bookings");
  const locale = useLocale();
  const desk = useBookings();
  const { canManage, view, setView, summary, forms, siteUrl, rows, total, loading, alert } = desk;
  const { tab, setTab, search, setSearch, formId, setFormId, page, setPage, pages, busy } = desk;
  const { editing, deletingForm } = desk;
  const [openId, setOpenId] = useState<string | null>(null);

  const s = summary?.stats;
  const filtered = search.trim() !== "" || formId !== "" || (tab !== "open" && tab !== "all");
  const noForms = forms !== null && forms.length === 0;

  async function copyLink(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      desk.showAlert("success", t("alerts.copied"));
    } catch {
      desk.onError();
    }
  }

  return (
    <div className="space-y-5 pb-4">
      <PageHeader
        Icon={CalendarCheck2}
        color="teal"
        title={t("title")}
        subtitle={t("subtitle")}
        actions={
          canManage && (
            <Button size="lg" onClick={() => desk.startForm(null)}>
              <Plus /> {t("forms.new")}
            </Button>
          )
        }
      >
        <div
          role="tablist"
          className="no-scrollbar bg-muted/50 inline-flex max-w-full gap-1 overflow-x-auto rounded-xl border p-1"
        >
          {(["requests", "forms"] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={view === key}
              onClick={() => setView(key)}
              className={cn(
                "inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-sm font-semibold whitespace-nowrap transition-colors",
                view === key
                  ? "bg-card text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {key === "requests" ? (
                <Inbox className="size-4" aria-hidden />
              ) : (
                <ListChecks className="size-4" aria-hidden />
              )}
              {t(`view.${key}`)}
              {key === "requests" && (s?.new ?? 0) > 0 && (
                <span className="rounded-full bg-amber-500 px-1.5 text-[11px] font-bold text-white tabular-nums">
                  {formatNumber(s?.new ?? 0, locale)}
                </span>
              )}
              {key === "forms" && forms !== null && (
                <span className="text-muted-foreground text-xs tabular-nums">
                  {formatNumber(forms.length, locale)}
                </span>
              )}
            </button>
          ))}
        </div>
      </PageHeader>

      {alert && (
        <AlertBanner
          variant={alert.variant}
          message={alert.message}
          onDismiss={desk.dismissAlert}
        />
      )}

      {view === "requests" ? (
        <>
          {/* NEW first: it is the only tile that asks someone to pick up a phone. */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              Icon={CircleDot}
              color="amber"
              label={t("stat.new")}
              value={s?.new ?? null}
              hint={t("stat.newHint")}
              loading={!summary}
              locale={locale}
            />
            <StatCard
              Icon={Inbox}
              color="blue"
              label={t("stat.open")}
              value={s?.open ?? null}
              hint={t("stat.openHint")}
              loading={!summary}
              locale={locale}
            />
            <StatCard
              Icon={CalendarCheck2}
              color="emerald"
              label={t("stat.confirmed")}
              value={s?.confirmed ?? null}
              hint={s ? t("stat.completedHint", { count: s.completed }) : undefined}
              loading={!summary}
              locale={locale}
            />
            <StatCard
              Icon={Sparkles}
              color="violet"
              label={t("stat.thisMonth")}
              value={s?.this_month ?? null}
              hint={s ? t("stat.totalHint", { count: s.total }) : undefined}
              loading={!summary}
              locale={locale}
            />
          </div>

          <Panel flush>
            <div className="flex flex-wrap items-center gap-3 border-b px-4 py-3.5 sm:px-5">
              <div className="no-scrollbar max-w-full overflow-x-auto">
                <SegmentedFilter<BookingTab>
                  value={tab}
                  onChange={setTab}
                  locale={locale}
                  options={[
                    { value: "open", label: t("filter.open"), count: s?.open },
                    { value: "NEW", label: t("status.NEW"), count: s?.new },
                    { value: "CONFIRMED", label: t("status.CONFIRMED"), count: s?.confirmed },
                    { value: "COMPLETED", label: t("status.COMPLETED"), count: s?.completed },
                    { value: "CANCELLED", label: t("status.CANCELLED"), count: s?.cancelled },
                    { value: "all", label: t("filter.all"), count: s?.total },
                  ]}
                />
              </div>
              {forms !== null && forms.length > 1 && (
                <select
                  value={formId}
                  onChange={(e) => setFormId(e.target.value)}
                  aria-label={t("filter.form")}
                  className={cn(selectClass, "h-9 w-full min-w-0 text-sm sm:w-auto sm:min-w-44")}
                >
                  <option value="">{t("filter.allForms")}</option>
                  {forms.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.title}
                    </option>
                  ))}
                </select>
              )}
              <SearchField
                value={search}
                onChange={setSearch}
                placeholder={t("search")}
                className="w-full sm:ms-auto sm:w-64"
              />
            </div>

            {/* Cards on a phone: who, what, when, and the open button in one glance. */}
            {!loading && rows.length > 0 && (
              <ul className="divide-y sm:hidden">
                {rows.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      onClick={() => setOpenId(r.id)}
                      className="hover:bg-muted/40 w-full space-y-2 px-4 py-3.5 text-start transition-colors"
                    >
                      <div className="flex items-start gap-2.5">
                        <InitialsAvatar name={r.full_name} />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium" dir="auto">
                            {r.full_name}
                          </p>
                          <p className="text-muted-foreground truncate text-xs" dir="ltr">
                            {r.phone}
                          </p>
                        </div>
                        <StatusPill tone={STATUS_TONE[r.status]}>
                          {t(`status.${r.status}`)}
                        </StatusPill>
                      </div>
                      <p className="text-muted-foreground text-xs" dir="auto">
                        {r.form_title}
                        {requestDetail(r) && ` · ${requestDetail(r)}`}
                      </p>
                      <RequestWhen row={r} locale={locale} />
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <div
              className={cn("overflow-x-auto", !loading && rows.length > 0 && "hidden sm:block")}
            >
              <table className="w-full text-sm">
                <thead className={tableHeadClass}>
                  <tr>
                    <th className={thClass}>{t("col.name")}</th>
                    <th className={thClass}>{t("col.form")}</th>
                    <th className={thClass}>{t("col.details")}</th>
                    <th className={thClass}>{t("col.status")}</th>
                    <th className={thClass}>{t("col.received")}</th>
                    <th className={cn(thClass, "text-end")}>
                      <span className="sr-only">{t("col.actions")}</span>
                    </th>
                  </tr>
                </thead>
                {loading ? (
                  <TableSkeleton cols={6} />
                ) : rows.length === 0 ? (
                  <tbody>
                    <tr>
                      <td colSpan={6}>
                        {noForms ? (
                          <EmptyState
                            Icon={ListChecks}
                            color="teal"
                            title={t("emptyNoForms")}
                            description={t("emptyNoFormsHint")}
                            action={
                              canManage && (
                                <Button size="lg" onClick={() => setView("forms")}>
                                  <Plus /> {t("forms.new")}
                                </Button>
                              )
                            }
                          />
                        ) : filtered ? (
                          <EmptyState
                            Icon={SearchX}
                            color="slate"
                            title={t("emptySearch")}
                            action={
                              <Button
                                variant="outline"
                                onClick={() => {
                                  setSearch("");
                                  setFormId("");
                                  setTab("open");
                                }}
                              >
                                {t("clearFilters")}
                              </Button>
                            }
                          />
                        ) : (
                          <EmptyState
                            Icon={Inbox}
                            color="teal"
                            title={tab === "open" ? t("emptyOpen") : t("empty")}
                            description={t("emptyHint")}
                          />
                        )}
                      </td>
                    </tr>
                  </tbody>
                ) : (
                  <tbody className="divide-y">
                    {rows.map((r) => (
                      <tr
                        key={r.id}
                        className={cn(trClass, "cursor-pointer")}
                        onClick={() => setOpenId(r.id)}
                      >
                        <td className={tdClass}>
                          <div className="flex items-center gap-2.5">
                            <InitialsAvatar name={r.full_name} />
                            <div className="min-w-0">
                              <p className="truncate font-medium" dir="auto">
                                {r.full_name}
                              </p>
                              <p className="text-muted-foreground truncate text-xs" dir="ltr">
                                {r.phone}
                              </p>
                            </div>
                          </div>
                        </td>
                        <td className={cn(tdClass, "max-w-48")}>
                          <p className="truncate" dir="auto">
                            {r.form_title}
                          </p>
                        </td>
                        <td className={cn(tdClass, "max-w-64")}>
                          <p className="text-muted-foreground truncate text-xs" dir="auto">
                            {requestDetail(r) ?? "—"}
                          </p>
                          {r.preferred_date && (
                            <p className="mt-0.5 inline-flex items-center gap-1 text-xs font-medium">
                              <CalendarClock className="size-3.5" aria-hidden />
                              {formatPreferred(r, locale)}
                            </p>
                          )}
                        </td>
                        <td className={tdClass}>
                          <StatusPill tone={STATUS_TONE[r.status]}>
                            {t(`status.${r.status}`)}
                          </StatusPill>
                        </td>
                        <td
                          className={cn(tdClass, "text-muted-foreground text-xs whitespace-nowrap")}
                        >
                          {r.created_at ? formatRelativeTime(r.created_at, locale) : "—"}
                        </td>
                        <td className={cn(tdClass, "text-end")}>
                          <Button
                            variant="outline"
                            size="sm"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOpenId(r.id);
                            }}
                          >
                            {t("open")}
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                )}
              </table>
            </div>

            {pages > 1 && (
              <div className="flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 sm:px-5">
                <p className="text-muted-foreground text-xs">
                  {t("pageOf", { page, pages, total: formatNumber(total, locale) })}
                </p>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1}
                    onClick={() => setPage(page - 1)}
                  >
                    {t("prev")}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= pages}
                    onClick={() => setPage(page + 1)}
                  >
                    {t("next")}
                  </Button>
                </div>
              </div>
            )}
          </Panel>
        </>
      ) : (
        <FormsView
          forms={forms}
          siteUrl={siteUrl}
          canManage={canManage}
          locale={locale}
          onCreate={desk.startForm}
          onEdit={desk.editForm}
          onToggle={(f) => void desk.toggleForm(f)}
          onDelete={desk.askDeleteForm}
          onCopy={(url) => void copyLink(url)}
          onViewRequests={desk.showRequestsOf}
        />
      )}

      {openId && (
        <RequestDrawer
          requestId={openId}
          canManage={canManage}
          onClose={() => setOpenId(null)}
          onChanged={(what) => {
            desk.refresh();
            desk.showAlert(
              "success",
              t(what === "status" ? "alerts.statusSaved" : "alerts.noteSaved"),
            );
          }}
          onDeleted={() => {
            setOpenId(null);
            desk.refresh();
            desk.showAlert("success", t("alerts.requestDeleted"));
          }}
          onError={desk.onError}
        />
      )}

      {editing && (
        <FormEditor
          key={editing === "new" ? "new" : editing.id}
          form={editing === "new" ? null : editing}
          preset={desk.preset}
          siteUrl={siteUrl}
          busy={busy}
          onCancel={desk.closeForm}
          onSave={(input) => void desk.saveForm(input)}
        />
      )}

      <Modal
        open={deletingForm !== null}
        onClose={desk.cancelDeleteForm}
        title={t("confirm.deleteFormTitle")}
        footer={
          <>
            <Button variant="outline" onClick={desk.cancelDeleteForm} disabled={busy}>
              {t("cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => void desk.confirmDeleteForm()}
              disabled={busy}
            >
              {t("delete")}
            </Button>
          </>
        }
      >
        <p className="text-sm">
          <span className="font-semibold" dir="auto">
            {deletingForm?.title}
          </span>
          {" — "}
          <span className="text-muted-foreground">{t("confirm.deleteFormBody")}</span>
        </p>
      </Modal>
    </div>
  );
}

/* ─── Helpers ──────────────────────────────────────────────────────────────── */

function RequestWhen({ row, locale }: { row: BookingRequestRow; locale: string }) {
  return (
    <p className="text-muted-foreground flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
      {row.preferred_date && (
        <span className="text-foreground inline-flex items-center gap-1 font-medium">
          <CalendarClock className="size-3.5" aria-hidden />
          {formatPreferred(row, locale)}
        </span>
      )}
      {row.created_at && <span>{formatRelativeTime(row.created_at, locale)}</span>}
    </p>
  );
}

/* ─── The request drawer ───────────────────────────────────────────────────── */

/**
 * One request: who, how to reach them in one tap, what they asked for, and the two things staff
 * actually do with it — move it along and write down what was agreed.
 */
function RequestDrawer({
  requestId,
  canManage,
  onClose,
  onChanged,
  onDeleted,
  onError,
}: {
  requestId: string;
  canManage: boolean;
  onClose: () => void;
  onChanged: (what: "status" | "note") => void;
  onDeleted: () => void;
  onError: () => void;
}) {
  const t = useTranslations("bookings");
  const locale = useLocale();
  const { request, busy, note, setNote, noteDirty, setStatus, saveNote, remove } =
    useBookingRequest(requestId, { onChanged, onDeleted, onError });
  const [confirmDelete, setConfirmDelete] = useState(false);

  const whatsapp = request
    ? bookingWhatsappHref(
        request.phone,
        t("detail.whatsappText", { name: request.full_name, form: request.form_title }),
      )
    : null;

  return (
    <Modal
      open
      onClose={onClose}
      size="lg"
      title={request?.full_name ?? t("detail.title")}
      description={request?.form_title}
      footer={
        <>
          {canManage && request && (
            <Button
              variant="ghost"
              className="text-destructive hover:text-destructive me-auto"
              onClick={() => setConfirmDelete(true)}
              disabled={busy}
            >
              <Trash2 /> {t("delete")}
            </Button>
          )}
          <Button variant="outline" onClick={onClose}>
            {t("close")}
          </Button>
        </>
      }
    >
      {!request ? (
        <div className="space-y-3">
          <div className="bg-muted h-10 animate-pulse rounded-xl" />
          <div className="bg-muted h-24 animate-pulse rounded-xl" />
        </div>
      ) : confirmDelete ? (
        <div className="space-y-4">
          <p className="text-sm">
            <span className="font-semibold">{t("confirm.deleteRequestTitle")}</span>{" "}
            <span className="text-muted-foreground">{t("confirm.deleteRequestBody")}</span>
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirmDelete(false)} disabled={busy}>
              {t("cancel")}
            </Button>
            <Button variant="destructive" onClick={() => void remove()} disabled={busy}>
              {t("delete")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="space-y-5">
          {/* Reach them — the whole point of the request. */}
          <div className="flex flex-wrap gap-2">
            {whatsapp && (
              <a
                href={whatsapp}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(
                  buttonVariants({ size: "sm" }),
                  "bg-emerald-600 text-white hover:bg-emerald-700",
                )}
              >
                <MessageSquareText /> {t("detail.whatsapp")}
              </a>
            )}
            <a
              href={`tel:${request.phone.replace(/[^\d+]/g, "")}`}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              <Phone /> <span dir="ltr">{request.phone}</span>
            </a>
            {request.email && (
              <a
                href={`mailto:${request.email}`}
                className={buttonVariants({ variant: "outline", size: "sm" })}
              >
                <Mail /> <span className="max-w-48 truncate">{request.email}</span>
              </a>
            )}
          </div>

          <dl className="bg-muted/30 grid grid-cols-1 gap-x-6 gap-y-3 rounded-xl border p-4 text-sm sm:grid-cols-2">
            <DetailItem label={t("detail.form")} value={request.form_title} />
            <DetailItem
              label={t("detail.received")}
              value={
                request.created_at
                  ? new Date(request.created_at).toLocaleString(locale, {
                      day: "numeric",
                      month: "short",
                      year: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })
                  : null
              }
            />
            {request.course_title && (
              <DetailItem label={t("detail.course")} value={request.course_title} />
            )}
            {request.choice && <DetailItem label={t("detail.choice")} value={request.choice} />}
            {request.preferred_date && (
              <DetailItem label={t("detail.preferred")} value={formatPreferred(request, locale)} />
            )}
            {request.learner && (
              <DetailItem
                label={t("detail.account")}
                value={
                  <span className="inline-flex items-center gap-1.5">
                    <UserRound className="size-3.5" aria-hidden />
                    {request.learner.email ?? request.learner.full_name}
                  </span>
                }
              />
            )}
            {request.message && (
              <div className="sm:col-span-2">
                <dt className="text-muted-foreground text-xs font-medium">{t("detail.message")}</dt>
                <dd className="mt-1 leading-relaxed whitespace-pre-line" dir="auto">
                  {request.message}
                </dd>
              </div>
            )}
          </dl>

          <div className="space-y-2">
            <p className="text-sm font-medium">{t("detail.status")}</p>
            <div className="flex flex-wrap gap-2">
              {BOOKING_STATUSES.map((status) => {
                const active = request.status === status;
                return (
                  <button
                    key={status}
                    type="button"
                    disabled={!canManage || busy || active}
                    onClick={() => void setStatus(status)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-default",
                      active
                        ? "border-primary bg-primary/10 text-primary"
                        : "hover:bg-muted text-muted-foreground disabled:opacity-60",
                    )}
                  >
                    {active && <Check className="size-3.5" aria-hidden />}
                    {t(`status.${status}`)}
                  </button>
                );
              })}
            </div>
            {request.handled_by_name && (
              <p className="text-muted-foreground text-xs">
                {t("detail.handledBy", { name: request.handled_by_name })}
              </p>
            )}
          </div>

          <Field label={t("detail.note")} hint={canManage ? t("detail.noteHint") : undefined}>
            <textarea
              className={textareaClass}
              rows={3}
              value={note}
              dir="auto"
              disabled={!canManage}
              placeholder={t("detail.notePlaceholder")}
              onChange={(e) => setNote(e.target.value)}
            />
          </Field>
          {canManage && (
            <div className="flex justify-end">
              <Button size="sm" disabled={!noteDirty || busy} onClick={() => void saveNote()}>
                {t("detail.saveNote")}
              </Button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function DetailItem({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs font-medium">{label}</dt>
      <dd className="mt-0.5 font-medium break-words" dir="auto">
        {value ?? "—"}
      </dd>
    </div>
  );
}

/* ─── The forms ────────────────────────────────────────────────────────────── */

function FormsView({
  forms,
  siteUrl,
  canManage,
  locale,
  onCreate,
  onEdit,
  onToggle,
  onDelete,
  onCopy,
  onViewRequests,
}: {
  forms: BookingForm[] | null;
  siteUrl: string | null;
  canManage: boolean;
  locale: string;
  onCreate: (preset: BookingFormInput | null) => void;
  onEdit: (form: BookingForm) => void;
  onToggle: (form: BookingForm) => void;
  onDelete: (form: BookingForm) => void;
  onCopy: (url: string) => void;
  onViewRequests: (form: BookingForm) => void;
}) {
  const t = useTranslations("bookings");
  const words = (key: "consultation" | "course") => ({
    title: t(`presets.${key}.title`),
    description: t(`presets.${key}.description`),
  });
  const presets = bookingPresets(
    { consultation: words("consultation"), course: words("course") },
    forms ?? [],
  );

  if (forms === null) {
    return (
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {Array.from({ length: 2 }).map((_, i) => (
          <div key={i} className="bg-muted h-40 animate-pulse rounded-2xl" />
        ))}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {!siteUrl && forms.length > 0 && (
        <AlertBanner variant="info" message={t("forms.noSiteYet")} />
      )}

      {forms.length > 0 && (
        <ul className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {forms.map((form) => (
            <li key={form.id}>
              <FormCard
                form={form}
                canManage={canManage}
                locale={locale}
                onEdit={() => onEdit(form)}
                onToggle={() => onToggle(form)}
                onDelete={() => onDelete(form)}
                onCopy={onCopy}
                onViewRequests={() => onViewRequests(form)}
              />
            </li>
          ))}
        </ul>
      )}

      {canManage && (
        <Panel
          Icon={Sparkles}
          color="teal"
          title={forms.length === 0 ? t("forms.emptyTitle") : t("forms.addAnother")}
        >
          {forms.length === 0 && (
            <p className="text-muted-foreground mb-4 text-sm">{t("forms.emptyHint")}</p>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            {presets.map((p) => (
              <button
                key={p.key}
                type="button"
                onClick={() => onCreate(p.input)}
                className="hover:border-primary/50 hover:bg-primary/5 rounded-xl border p-4 text-start transition-colors"
              >
                <span className="flex items-center gap-2 text-sm font-semibold">
                  {p.key === "consultation" ? (
                    <CalendarClock className="text-primary size-4" aria-hidden />
                  ) : (
                    <CalendarCheck2 className="text-primary size-4" aria-hidden />
                  )}
                  {p.input.title}
                </span>
                <span className="text-muted-foreground mt-1 block text-xs">
                  {t(`presets.${p.key}.hint`)}
                </span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => onCreate(null)}
              className="hover:border-primary/50 hover:bg-primary/5 rounded-xl border border-dashed p-4 text-start transition-colors"
            >
              <span className="flex items-center gap-2 text-sm font-semibold">
                <Plus className="text-primary size-4" aria-hidden />
                {t("presets.blank.title")}
              </span>
              <span className="text-muted-foreground mt-1 block text-xs">
                {t("presets.blank.hint")}
              </span>
            </button>
          </div>
        </Panel>
      )}

      {!canManage && forms.length === 0 && (
        <div className="bg-card rounded-2xl shadow-sm ring-1 ring-foreground/[0.06]">
          <EmptyState Icon={ListChecks} color="teal" title={t("forms.emptyTitle")} />
        </div>
      )}
    </div>
  );
}

function FormCard({
  form,
  canManage,
  locale,
  onEdit,
  onToggle,
  onDelete,
  onCopy,
  onViewRequests,
}: {
  form: BookingForm;
  canManage: boolean;
  locale: string;
  onEdit: () => void;
  onToggle: () => void;
  onDelete: () => void;
  onCopy: (url: string) => void;
  onViewRequests: () => void;
}) {
  const t = useTranslations("bookings");
  const live = form.status === "ACTIVE";
  const asks = [
    t("forms.asks.contact"),
    form.ask_email && t("forms.asks.email"),
    form.ask_course && t("forms.asks.course"),
    form.ask_date && t("forms.asks.date"),
    form.choices.length > 0 && (form.choice_label || t("forms.asks.choice")),
    form.ask_message && t("forms.asks.message"),
  ].filter((v): v is string => Boolean(v));

  return (
    <article
      className={cn(
        "bg-card flex h-full flex-col gap-4 rounded-2xl p-4 shadow-sm ring-1 ring-foreground/[0.06] sm:p-5",
        !live && "opacity-75",
      )}
    >
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-teal-500 to-emerald-500 text-white shadow-sm">
          <CalendarCheck2 className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="truncate font-semibold" dir="auto">
              {form.title}
            </h3>
            <StatusPill tone={live ? "emerald" : "slate"}>
              {t(live ? "forms.live" : "forms.hidden")}
            </StatusPill>
          </div>
          <p className="text-muted-foreground mt-0.5 truncate font-mono text-xs" dir="ltr">
            /book/{form.slug}
          </p>
        </div>
        {canManage && (
          <DropdownMenu>
            <DropdownMenuTrigger>
              <button
                type="button"
                aria-label={t("forms.more")}
                className="text-muted-foreground hover:bg-muted hover:text-foreground flex size-8 shrink-0 items-center justify-center rounded-lg transition-colors"
              >
                <MoreHorizontal className="size-4" aria-hidden />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onClick={onEdit}>
                <Pencil /> {t("forms.edit")}
              </DropdownMenuItem>
              {form.url && live && (
                <DropdownMenuItem onClick={() => onCopy(form.url as string)}>
                  <Copy /> {t("forms.copyLink")}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={onToggle}>
                {live ? <EyeOff /> : <Eye />} {t(live ? "forms.hide" : "forms.show")}
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem destructive onClick={onDelete}>
                <Trash2 /> {t("delete")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {form.description && (
        <p className="text-muted-foreground line-clamp-2 text-sm" dir="auto">
          {form.description}
        </p>
      )}

      <div className="flex flex-wrap gap-1.5">
        {asks.map((a) => (
          <span
            key={a}
            className="bg-muted rounded-md px-2 py-0.5 text-[11px] font-medium"
            dir="auto"
          >
            {a}
          </span>
        ))}
      </div>

      <div className="text-muted-foreground flex flex-wrap gap-x-4 gap-y-1 text-xs">
        <span>{t(form.show_in_nav ? "forms.inNav" : "forms.notInNav")}</span>
        <span>{t(form.show_on_home ? "forms.onHome" : "forms.notOnHome")}</span>
      </div>

      <div className="mt-auto flex flex-wrap items-center gap-2 border-t pt-3">
        <Button variant="outline" size="sm" onClick={onViewRequests}>
          <Inbox />
          {t("forms.requests", { count: form.requests_total })}
          {form.requests_new > 0 && (
            <span className="rounded-full bg-amber-500 px-1.5 text-[11px] font-bold text-white tabular-nums">
              {formatNumber(form.requests_new, locale)}
            </span>
          )}
        </Button>
        {form.url && live && (
          <a
            href={form.url}
            target="_blank"
            rel="noopener noreferrer"
            className={cn(buttonVariants({ variant: "ghost", size: "sm" }), "ms-auto")}
          >
            <ArrowUpRight /> {t("forms.view")}
          </a>
        )}
      </div>
    </article>
  );
}

/* ─── The form editor ──────────────────────────────────────────────────────── */

function FormEditor({
  form,
  preset,
  siteUrl,
  busy,
  onCancel,
  onSave,
}: {
  form: BookingForm | null;
  preset: BookingFormInput | null;
  siteUrl: string | null;
  busy: boolean;
  onCancel: () => void;
  onSave: (input: BookingFormInput) => void;
}) {
  const t = useTranslations("bookings");
  const { draft, patch, slugValid, ready: complete, input } = useBookingFormDraft(form, preset);
  const { title, slug, description, choices } = draft;
  const ready = complete && !busy;

  function submit() {
    if (ready) onSave(input());
  }

  const optional = t("editor.optional");

  return (
    <Modal
      open
      onClose={onCancel}
      size="lg"
      title={form ? t("editor.editTitle") : t("editor.newTitle")}
      description={t("editor.hint")}
      footer={
        <>
          <Button variant="outline" onClick={onCancel} disabled={busy}>
            {t("cancel")}
          </Button>
          <Button onClick={submit} disabled={!ready}>
            {form ? t("editor.save") : t("editor.create")}
          </Button>
        </>
      }
    >
      <form
        className="space-y-6"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <section className="space-y-4">
          <Field label={t("editor.title")} hint={t("editor.titleHint")}>
            <input
              className={inputClass}
              value={title}
              dir="auto"
              autoFocus
              maxLength={120}
              onChange={(e) => patch({ title: e.target.value })}
              placeholder={t("presets.consultation.title")}
            />
          </Field>
          <Field
            label={t("editor.slug")}
            hint={slugValid ? t("editor.slugHint") : t("editor.slugInvalid")}
            optional={form ? undefined : optional}
          >
            <div
              className={cn(
                "flex items-center overflow-hidden rounded-lg border",
                !slugValid && "border-destructive",
              )}
              dir="ltr"
            >
              <span className="text-muted-foreground bg-muted/50 max-w-[45%] shrink-0 truncate border-e px-2.5 py-2 text-xs">
                {siteUrl ? `${siteUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "")}` : ""}/book/
              </span>
              <input
                className="h-9 min-w-0 flex-1 bg-transparent px-2.5 text-sm outline-none"
                value={slug}
                maxLength={80}
                placeholder={form ? undefined : "consultation"}
                onChange={(e) => patch({ slug: typedSlug(e.target.value) })}
              />
            </div>
          </Field>
          <Field
            label={t("editor.description")}
            hint={t("editor.descriptionHint")}
            optional={optional}
          >
            <textarea
              className={textareaClass}
              rows={2}
              dir="auto"
              maxLength={2000}
              value={description}
              onChange={(e) => patch({ description: e.target.value })}
            />
          </Field>
        </section>

        <section className="space-y-3">
          <div>
            <h3 className="text-sm font-semibold">{t("editor.questions")}</h3>
            <p className="text-muted-foreground text-xs">{t("editor.alwaysAsked")}</p>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <CheckOption
              checked={draft.ask_course}
              onChange={(on) => patch({ ask_course: on })}
              label={t("editor.askCourse")}
              hint={t("editor.askCourseHint")}
            />
            <CheckOption
              checked={draft.ask_date}
              onChange={(on) => patch({ ask_date: on })}
              label={t("editor.askDate")}
              hint={t("editor.askDateHint")}
            />
            <CheckOption
              checked={draft.ask_email}
              onChange={(on) => patch({ ask_email: on })}
              label={t("editor.askEmail")}
              hint={t("editor.askEmailHint")}
            />
            <CheckOption
              checked={draft.ask_message}
              onChange={(on) => patch({ ask_message: on })}
              label={t("editor.askMessage")}
              hint={t("editor.askMessageHint")}
            />
          </div>
          <div className="space-y-3 rounded-xl border p-3">
            <Field
              label={t("editor.choiceLabel")}
              hint={t("editor.choiceLabelHint")}
              optional={optional}
            >
              <input
                className={inputClass}
                value={draft.choice_label}
                dir="auto"
                maxLength={80}
                placeholder={t("editor.choiceLabelPlaceholder")}
                onChange={(e) => patch({ choice_label: e.target.value })}
              />
            </Field>
            <StringList
              items={choices}
              onChange={(next) => patch({ choices: next })}
              addLabel={t("editor.addChoice")}
              placeholder={t("editor.choicePlaceholder")}
              max={12}
              maxLabel={t("editor.maxChoices")}
            />
          </div>
        </section>

        <section className="space-y-3">
          <h3 className="text-sm font-semibold">{t("editor.placement")}</h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <CheckOption
              checked={draft.show_in_nav}
              onChange={(on) => patch({ show_in_nav: on })}
              label={t("editor.inNav")}
            />
            <CheckOption
              checked={draft.show_on_home}
              onChange={(on) => patch({ show_on_home: on })}
              label={t("editor.onHome")}
            />
          </div>
          <CheckOption
            checked={draft.live}
            onChange={(on) => patch({ live: on })}
            label={t("editor.live")}
            hint={t("editor.liveHint")}
          />
        </section>

        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label={t("editor.submitLabel")}
            hint={t("editor.submitLabelHint")}
            optional={optional}
          >
            <input
              className={inputClass}
              value={draft.submit_label}
              dir="auto"
              maxLength={60}
              onChange={(e) => patch({ submit_label: e.target.value })}
            />
          </Field>
          <Field label={t("editor.success")} hint={t("editor.successHint")} optional={optional}>
            <input
              className={inputClass}
              value={draft.success_message}
              dir="auto"
              maxLength={1000}
              onChange={(e) => patch({ success_message: e.target.value })}
            />
          </Field>
        </section>
      </form>
    </Modal>
  );
}
