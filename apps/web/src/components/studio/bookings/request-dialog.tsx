"use client";

import { CalendarClock, Check, Mail, MessageCircle, Phone, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import {
  bookingWhatsappHref,
  formatPreferred,
  useBookingRequest,
} from "@/components/courses/use-bookings";
import { useFlash } from "@/components/courses/use-flash";
import { BOOKING_STATUSES, type BookingStatus } from "@/lib/api";
import { numeralLocale } from "@/lib/numerals";
import { cn } from "@/lib/utils";
import { StudioButton, studioButtonClass } from "../button";
import { StudioField, textareaFieldClass } from "../courses/fields";
import { StudioDialog } from "../dialog";
import { StudioNote, StudioSkeleton, type StudioTone } from "../feedback";
import { StudioFact } from "../list-states";
import { useUnsavedDialog } from "../unsaved";

/** How each state of a request reads, here and in the list. */
export const BOOKING_TONE: Record<BookingStatus, StudioTone> = {
  NEW: "wait",
  CONTACTED: "info",
  CONFIRMED: "ok",
  COMPLETED: "neutral",
  CANCELLED: "neutral",
};

/**
 * One booking request: who asked and how to reach them in one press, what they asked for, and the two
 * things done with it, which are moving it along and writing down what was agreed. A note that was
 * typed and not saved is asked about before the window closes.
 */
export function BookingRequestDialog({
  requestId,
  canManage,
  onClose,
  onChanged,
  onDeleted,
}: {
  requestId: string;
  canManage: boolean;
  onClose: () => void;
  /** Its state or its note was saved: re-read the list and the counts. */
  onChanged: () => void;
  onDeleted: () => void;
}) {
  const t = useTranslations("studio.bookings.request");
  const tOld = useTranslations("bookings");
  const tManage = useTranslations("studio.courses");
  const locale = useLocale();
  const { session } = useAuth();
  const { flash, show, dismiss } = useFlash();
  const [deleting, setDeleting] = useState(false);

  const desk = useBookingRequest(requestId, {
    onChanged: (what) => {
      show("success", tOld(what === "status" ? "alerts.statusSaved" : "alerts.noteSaved"));
      onChanged();
    },
    onDeleted,
    onError: () => show("error", tOld("alerts.failed")),
  });
  const { request, busy, note } = desk;
  const unsaved = useUnsavedDialog(desk.noteDirty, onClose);

  const whatsapp =
    request &&
    bookingWhatsappHref(
      request.phone,
      tOld("detail.whatsappText", { name: request.full_name, form: request.form_title }),
    );
  // When it arrived is told in the academy's time; the time the visitor asked for is never converted.
  const received =
    request?.created_at &&
    new Intl.DateTimeFormat(numeralLocale(locale), {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: session?.academy?.timezone,
    }).format(new Date(request.created_at));

  const footer = unsaved.asking ? (
    unsaved.actions
  ) : request === null || !canManage ? undefined : deleting ? (
    <>
      <StudioButton kind="quiet" disabled={busy} onClick={() => setDeleting(false)}>
        {tOld("cancel")}
      </StudioButton>
      <StudioButton
        kind="danger"
        icon={Trash2}
        disabled={busy}
        onClick={() => void desk.remove()}
        data-testid="confirm-delete-request"
      >
        {t("delete")}
      </StudioButton>
    </>
  ) : (
    <>
      <StudioButton
        kind="danger"
        icon={Trash2}
        disabled={busy}
        onClick={() => {
          dismiss();
          setDeleting(true);
        }}
        className="me-auto"
      >
        {t("delete")}
      </StudioButton>
      <StudioButton
        kind="primary"
        disabled={!desk.noteDirty || busy}
        onClick={() => void desk.saveNote()}
        data-testid="save-note"
      >
        {tOld("detail.saveNote")}
      </StudioButton>
    </>
  );

  return (
    <StudioDialog
      open
      onClose={unsaved.close}
      size="lg"
      title={request?.full_name ?? tOld("detail.title")}
      description={request?.form_title}
      footer={footer}
    >
      {request === null ? (
        desk.loadFailed ? (
          <StudioNote
            tone="bad"
            data-testid="request-failed"
            action={
              <StudioButton
                size="sm"
                onClick={() => {
                  dismiss();
                  desk.reload();
                }}
              >
                {tManage("retry")}
              </StudioButton>
            }
          >
            {t("failed")}
          </StudioNote>
        ) : (
          <div className="grid grid-cols-1 gap-3 py-4" data-testid="request-loading">
            <StudioSkeleton className="h-11 w-2/3" />
            <StudioSkeleton className="h-36 w-full" />
          </div>
        )
      ) : (
        <div className="grid grid-cols-1 gap-5" data-testid="studio-booking-request">
          {unsaved.note}
          {flash !== null && (
            <StudioNote tone={flash.variant === "error" ? "bad" : "info"}>
              {flash.message}
            </StudioNote>
          )}

          {deleting ? (
            <p className="text-studio-muted text-sm leading-[1.9]">
              <strong className="text-studio-ink">{tOld("confirm.deleteRequestTitle")}</strong>
              <br />
              {t("deleteBody")}
            </p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                {whatsapp && (
                  <StudioButton kind="soft" icon={MessageCircle} href={whatsapp} external>
                    {tOld("detail.whatsapp")}
                  </StudioButton>
                )}
                <a
                  href={`tel:${request.phone.replace(/[^\d+]/g, "")}`}
                  className={studioButtonClass({})}
                >
                  <Phone aria-hidden strokeWidth={1.85} />
                  <bdi dir="ltr">{request.phone}</bdi>
                </a>
                {request.email && (
                  <a
                    href={`mailto:${request.email}`}
                    className={studioButtonClass({ className: "max-w-full shrink" })}
                  >
                    <Mail aria-hidden strokeWidth={1.85} />
                    <bdi className="min-w-0 [overflow-wrap:anywhere]">{request.email}</bdi>
                  </a>
                )}
              </div>

              <dl className="border-studio-rule rounded-studio-control grid grid-cols-1 gap-x-6 gap-y-3 border p-4 text-sm sm:grid-cols-2">
                {request.preferred_date && (
                  <StudioFact label={t("preferred")} className="sm:col-span-2">
                    <span className="inline-flex items-center gap-2">
                      <CalendarClock
                        className="text-studio-blue size-[18px] shrink-0"
                        aria-hidden
                      />
                      {formatPreferred(request, numeralLocale(locale))}
                    </span>
                  </StudioFact>
                )}
                {request.course_title && (
                  <StudioFact label={t("course")}>
                    <bdi>{request.course_title}</bdi>
                  </StudioFact>
                )}
                {request.choice && (
                  <StudioFact label={tOld("detail.choice")}>
                    <bdi>{request.choice}</bdi>
                  </StudioFact>
                )}
                {received && <StudioFact label={tOld("detail.received")}>{received}</StudioFact>}
                {request.learner && (
                  <StudioFact label={t("account")}>
                    <bdi>{request.learner.email ?? request.learner.full_name}</bdi>
                  </StudioFact>
                )}
                {request.message && (
                  <StudioFact label={tOld("detail.message")} className="sm:col-span-2">
                    <span
                      dir="auto"
                      className="block leading-[1.8] font-normal whitespace-pre-line"
                    >
                      {request.message}
                    </span>
                  </StudioFact>
                )}
              </dl>

              <div className="grid grid-cols-1 gap-2">
                <span id="booking-status" className="text-studio-ink text-sm font-bold">
                  {tOld("detail.status")}
                </span>
                <div role="group" aria-labelledby="booking-status" className="flex flex-wrap gap-2">
                  {BOOKING_STATUSES.map((status) => {
                    const on = request.status === status;
                    return (
                      <button
                        key={status}
                        type="button"
                        aria-pressed={on}
                        // The state it is in stays reachable, and a press on it does nothing.
                        disabled={!canManage || busy}
                        onClick={() => {
                          if (!on) void desk.setStatus(status);
                        }}
                        className={cn(
                          "studio-focus studio-press rounded-studio-control inline-flex min-h-10 items-center gap-1.5 border px-3.5 text-sm font-bold",
                          on
                            ? "border-studio-blue bg-studio-tint text-studio-blue-ink"
                            : "border-studio-rule-strong text-studio-muted hover:text-studio-blue-ink disabled:opacity-60",
                        )}
                      >
                        {on && <Check className="size-4" aria-hidden />}
                        {tOld(`status.${status}`)}
                      </button>
                    );
                  })}
                </div>
                {request.handled_by_name && (
                  <p className="text-studio-muted text-[13px]">
                    {tOld("detail.handledBy", { name: request.handled_by_name })}
                  </p>
                )}
              </div>

              <StudioField label={t("note")} hint={canManage ? t("noteHint") : undefined}>
                {(field) => (
                  <textarea
                    {...field}
                    rows={3}
                    maxLength={2000}
                    dir="auto"
                    value={note}
                    disabled={!canManage}
                    placeholder={canManage ? t("notePlaceholder") : undefined}
                    onChange={(e) => desk.setNote(e.target.value)}
                    className={textareaFieldClass}
                  />
                )}
              </StudioField>
            </>
          )}
        </div>
      )}
    </StudioDialog>
  );
}
