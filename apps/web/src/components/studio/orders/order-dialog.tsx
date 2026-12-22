"use client";

import { BadgeCheck, Ban, ExternalLink, FileText, StickyNote, Undo2, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import type { RefundKeptReason } from "@/components/courses/course-errors";
import { deskActions, receiptState, type ReceiptState } from "@/components/courses/order-actions";
import { useOrderReview, type OrderReview } from "@/components/courses/use-order-review";
import { fetchCourseOrderReceipt, type CourseOrderDetail, type CourseOrderReceipt } from "@/lib/api";
import { formatMoney } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import { StudioButton } from "../button";
import { StudioDialog } from "../dialog";
import { StudioChip, StudioNote, StudioSkeleton, type StudioTone } from "../feedback";
import { StudioCheck, studioFieldClass } from "../toolbar";
import { orderHistory } from "./order-history";

/** How each order state reads, here and in the orders list. */
export const ORDER_TONE: Record<CourseOrderDetail["status"], StudioTone> = {
  AWAITING_PAYMENT: "neutral",
  UNDER_REVIEW: "wait",
  PAID: "ok",
  REJECTED: "bad",
  CANCELLED: "neutral",
  REFUNDED: "neutral",
};

/**
 * One order, opened for a decision without leaving the page: who bought, what, how much, the
 * receipt they sent, what happened to it so far, and every answer its status still takes.
 *
 * It is the studio's ONLY order dialog: the overview's "awaiting review" card and the orders page
 * open the same one. The rules (what each status accepts, nothing at all without
 * `course_order.manage`, what a refused decision means) are `useOrderReview`'s, shared with the
 * school's sales drawer.
 *
 * Words shared with that drawer come from its own `courses.sales` strings, so a status or a payment
 * method can never be named two ways.
 */
export function OrderDialog({
  orderId,
  onClose,
  onDecided,
  linkToOrders = false,
}: {
  /** The order to open; `null` keeps the dialog closed. */
  orderId: string | null;
  onClose: () => void;
  /** After a decision went through, or the order turned out to have changed: re-read the lists. */
  onDecided: () => void;
  /** Offer the way to the orders page, from a page that is not it. */
  linkToOrders?: boolean;
}) {
  const t = useTranslations("studio.review");
  const tSales = useTranslations("courses.sales");
  const locale = useLocale();
  const { can } = useAuth();
  const canManage = can("course_order.manage");

  /** The refund went through and the buyer still has the item: said here, before the dialog goes. */
  const [kept, setKept] = useState<RefundKeptReason | null>(null);
  /** The note for the office, saved with an acceptance. Null while nobody asked for the field. */
  const [note, setNote] = useState<string | null>(null);

  const review = useOrderReview(orderId, {
    canManage,
    onDecided: (reason) => {
      onDecided();
      if (reason === null) {
        onClose();
        return;
      }
      setKept(reason);
      review.setStep("view");
      review.reload();
    },
    onMoved: onDecided,
  });
  const { order, receipts, step, setStep, busy, refusal, actions } = review;

  useEffect(() => {
    setKept(null);
    setNote(null);
  }, [orderId]);

  const refusalText =
    refusal === null
      ? null
      : refusal.kind === "duplicate"
        ? tSales("duplicatePaid", { number: refusal.number })
        : refusal.kind === "moved"
          ? tSales("stateChanged")
          : t("failed");

  const waiting = order !== null && deskActions(order.status, true).reject;
  const moment = (iso: string | null | undefined, withTime = true) =>
    iso
      ? new Intl.DateTimeFormat(numeralLocale(locale), {
          dateStyle: "medium",
          ...(withTime ? { timeStyle: "short" as const } : {}),
        }).format(new Date(iso))
      : "";

  const back = (
    <StudioButton kind="quiet" disabled={busy} onClick={() => setStep("view")}>
      {tSales("back")}
    </StudioButton>
  );

  const footer =
    order === null || actions === null ? undefined : (
      <div className="flex w-full flex-wrap items-center justify-end gap-2">
        {step === "view" ? (
          <>
            {linkToOrders && (
              <StudioButton kind="quiet" href="/lms/sales" onClick={onClose} className="me-auto">
                {t("allOrders")}
              </StudioButton>
            )}
            {actions.cancel && (
              <StudioButton kind="quiet" icon={Ban} disabled={busy} onClick={() => setStep("cancel")} data-testid="studio-review-cancel">
                {tSales("cancel")}
              </StudioButton>
            )}
            {actions.refund && (
              <StudioButton kind="danger" icon={Undo2} disabled={busy} onClick={() => setStep("refund")} data-testid="studio-review-refund">
                {tSales("refund")}
              </StudioButton>
            )}
            {actions.reject && (
              <StudioButton kind="danger" icon={X} disabled={busy} onClick={() => setStep("reject")} data-testid="studio-review-reject">
                {tSales("reject")}
              </StudioButton>
            )}
            {actions.approve && (
              <StudioButton
                kind="primary"
                icon={BadgeCheck}
                disabled={busy}
                onClick={() => (actions.confirmApprove ? setStep("approve") : void review.approve(note ?? undefined))}
                data-testid="studio-review-approve"
              >
                {tSales("approve")}
              </StudioButton>
            )}
          </>
        ) : step === "approve" ? (
          <>
            {back}
            <StudioButton
              kind="primary"
              icon={BadgeCheck}
              disabled={busy}
              onClick={() => void review.approve(note ?? undefined)}
              data-testid="studio-review-confirm-approve"
            >
              {tSales("confirmApprove")}
            </StudioButton>
          </>
        ) : step === "reject" ? (
          <>
            {back}
            <StudioButton
              kind="danger"
              disabled={busy || !review.canReject}
              onClick={() => void review.reject()}
              data-testid="studio-review-confirm-reject"
            >
              {tSales("confirmReject")}
            </StudioButton>
          </>
        ) : step === "refund" ? (
          <>
            {back}
            <StudioButton kind="danger" icon={Undo2} disabled={busy} onClick={() => void review.refund()} data-testid="studio-review-confirm-refund">
              {tSales("confirmRefund")}
            </StudioButton>
          </>
        ) : (
          <>
            {back}
            <StudioButton kind="danger" icon={Ban} disabled={busy} onClick={() => void review.cancel()} data-testid="studio-review-confirm-cancel">
              {t("confirmCancel")}
            </StudioButton>
          </>
        )}
      </div>
    );

  return (
    <StudioDialog
      open={orderId !== null}
      onClose={onClose}
      size="lg"
      title={order ? `${tSales("orderTitle")} ${order.order_number}` : tSales("orderTitle")}
      description={order?.item_title ?? order?.course_title ?? undefined}
      footer={footer}
    >
      {review.loadFailed ? (
        <StudioNote tone="bad">{t("loadFailed")}</StudioNote>
      ) : order === null ? (
        <div className="grid grid-cols-1 gap-3 py-4" data-testid="studio-review-loading">
          <StudioSkeleton className="h-5 w-1/3" />
          <StudioSkeleton className="h-36 w-full" />
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5" data-testid={step === "view" ? "studio-review-order" : `studio-review-step-${step}`}>
          {/* Whatever step it happened on, and before anything else on it. */}
          {refusalText !== null && <StudioNote tone="bad">{refusalText}</StudioNote>}
          {kept !== null && <StudioNote tone="wait">{tSales(`refundKept.${kept}`)}</StudioNote>}

          {step === "view" ? (
            <>
              {waiting && <StudioNote tone="info">{canManage ? t("checkMoney") : t("readOnly")}</StudioNote>}

              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <StudioChip tone={ORDER_TONE[order.status]}>{tSales(`status.${order.status}`)}</StudioChip>
                <strong className="text-studio-ink text-[22px] leading-[1.4] font-extrabold">
                  {formatMoney({ amount: order.price_minor, currency: order.currency }, locale)}
                </strong>
                {(order.discount_minor ?? 0) > 0 && (
                  <s className="text-studio-muted text-[15px]">
                    <span className="sr-only">{t("listPrice")} </span>
                    {formatMoney({ amount: order.list_price_minor ?? order.price_minor, currency: order.currency }, locale)}
                  </s>
                )}
                {order.item_type === "PRODUCT" && (
                  <StudioChip tone="info" dot={false}>
                    {tSales("itemBook")}
                  </StudioChip>
                )}
              </div>

              {order.rejection_reason && <Reason label={tSales("rejectedFor")} text={order.rejection_reason} />}

              <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                <Fact label={tSales("col.buyer")} value={order.learner.full_name ?? order.buyer_name ?? "—"} />
                <Fact
                  label={tSales("col.method")}
                  value={order.payment_method_type ? tSales(`method.${order.payment_method_type}`) : "—"}
                />
                {order.coupon_code && (
                  <Fact
                    label={t("coupon")}
                    value={t("couponOff", {
                      code: order.coupon_code,
                      amount: formatMoney({ amount: order.discount_minor ?? 0, currency: order.currency }, locale),
                    })}
                  />
                )}
                {(order.learner.phone ?? order.buyer_phone) && (
                  <Fact label={tSales("col.phone")} value={order.learner.phone ?? order.buyer_phone ?? ""} ltr />
                )}
                {(order.learner.email ?? order.buyer_email) && (
                  <Fact label={tSales("col.email")} value={order.learner.email ?? order.buyer_email ?? ""} ltr />
                )}
                <Fact
                  label={tSales("access")}
                  value={
                    order.enrollment?.status === "ACTIVE"
                      ? tSales("accessActive")
                      : order.enrollment
                        ? tSales("accessRevoked")
                        : tSales("accessNone")
                  }
                />
                {order.terms_accepted_at && <Fact label={tSales("termsAccepted")} value={moment(order.terms_accepted_at)} />}
                {order.staff_note && note === null && <Fact label={t("note")} value={order.staff_note} />}
              </dl>

              <div className="grid grid-cols-1 gap-3">
                <h3 className="text-studio-ink text-sm font-bold">{tSales("receipts")}</h3>
                {receipts.length === 0 ? (
                  <p className="text-studio-muted border-studio-rule rounded-studio-control border border-dashed px-4 py-6 text-center text-sm">
                    {tSales("noReceipt")}
                  </p>
                ) : (
                  receipts.map((receipt) => (
                    <ReceiptView
                      key={receipt.id}
                      orderId={order.id}
                      receipt={receipt}
                      state={receiptState(order.status, receipt)}
                      currency={order.currency}
                      when={moment(receipt.created_at)}
                      paidOn={moment(receipt.paid_at, false)}
                    />
                  ))
                )}
              </div>

              <History order={order} receipts={receipts} moment={moment} />

              {actions?.approve && (
                <OfficeNote value={note} saved={order.staff_note} onChange={setNote} />
              )}
            </>
          ) : step === "approve" ? (
            <>
              <StudioNote tone="wait">{tSales("approveRejectedWarning")}</StudioNote>
              {order.rejection_reason && <Reason label={tSales("rejectedFor")} text={order.rejection_reason} />}
            </>
          ) : step === "cancel" ? (
            <StudioNote tone="wait">{t("cancelWarning")}</StudioNote>
          ) : (
            <ReasonStep review={review} refund={step === "refund"} />
          )}
        </div>
      )}
    </StudioDialog>
  );
}

/** The words a refusal or a refund carries. A refusal's reach the buyer as they are. */
function ReasonStep({ review, refund }: { review: OrderReview; refund: boolean }) {
  const tSales = useTranslations("courses.sales");
  const id = useId();

  return (
    <>
      <StudioNote tone="wait">{tSales(refund ? "refundWarning" : "rejectWarning")}</StudioNote>
      <div className="grid grid-cols-1 gap-1.5">
        <label htmlFor={id} className="text-studio-ink text-sm font-bold">
          {tSales(refund ? "refundReason" : "rejectReason")}
        </label>
        <textarea
          id={id}
          rows={3}
          value={review.reason}
          onChange={(e) => review.setReason(e.target.value)}
          placeholder={refund ? undefined : tSales("rejectReasonPlaceholder")}
          className={`${studioFieldClass} py-2.5 leading-[1.8]`}
        />
        {!refund && <p className="text-studio-muted text-[13px]">{tSales("rejectReasonHint")}</p>}
      </div>
      {refund && (
        <StudioCheck
          checked={review.keepAccess}
          onChange={review.setKeepAccess}
          label={tSales("keepAccess")}
          hint={tSales("keepAccessHint")}
        />
      )}
    </>
  );
}

/** A note only the office reads. Closed until asked for: most orders need none. */
function OfficeNote({
  value,
  saved,
  onChange,
}: {
  value: string | null;
  saved: string | null;
  onChange: (value: string) => void;
}) {
  const t = useTranslations("studio.review");
  const id = useId();

  if (value === null) {
    return (
      <StudioButton kind="quiet" size="sm" icon={StickyNote} onClick={() => onChange(saved ?? "")} className="justify-self-start">
        {t("addNote")}
      </StudioButton>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-1.5">
      <label htmlFor={id} className="text-studio-ink text-sm font-bold">
        {t("note")}
      </label>
      <textarea
        id={id}
        rows={2}
        maxLength={1000}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`${studioFieldClass} py-2.5 leading-[1.8]`}
      />
      <p className="text-studio-muted text-[13px]">{t("noteHint")}</p>
    </div>
  );
}

/** What happened to the order, oldest first, with the words that went with it. */
function History({
  order,
  receipts,
  moment,
}: {
  order: CourseOrderDetail;
  receipts: CourseOrderReceipt[];
  moment: (iso: string) => string;
}) {
  const t = useTranslations("studio.review");
  const events = orderHistory(order, receipts);
  if (events.length === 0) return null;

  return (
    <div className="grid grid-cols-1 gap-3">
      <h3 className="text-studio-ink text-sm font-bold">{t("history")}</h3>
      <ol className="border-studio-rule ms-[5px] grid grid-cols-1 gap-3 border-s ps-4" data-testid="studio-order-history">
        {events.map((event) => (
          <li key={event.key} className="relative text-sm">
            <span className="bg-studio-rule-strong absolute -start-[21px] top-[7px] size-[9px] rounded-full" aria-hidden />
            <span className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="text-studio-ink font-bold">{t(`event.${event.kind}`)}</span>
              <time dateTime={event.at} className="text-studio-muted text-[13px]">
                {moment(event.at)}
              </time>
            </span>
            {event.note && <span className="text-studio-muted block leading-[1.8] [overflow-wrap:anywhere]">{event.note}</span>}
          </li>
        ))}
      </ol>
    </div>
  );
}

function Reason({ label, text }: { label: string; text: ReactNode }) {
  return (
    <StudioNote tone="bad" className="[overflow-wrap:anywhere]">
      {label}: {text}
    </StudioNote>
  );
}

function Fact({ label, value, ltr = false }: { label: string; value: string; ltr?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-studio-muted text-[13px]">{label}</dt>
      <dd className="text-studio-ink font-bold [overflow-wrap:anywhere]">
        {ltr ? (
          <span dir="ltr" className="inline-block">
            {value}
          </span>
        ) : (
          value
        )}
      </dd>
    </div>
  );
}

/** A receipt: the file the buyer sent (fetched through its guarded endpoint) and what they wrote with it. */
function ReceiptView({
  orderId,
  receipt,
  state,
  currency,
  when,
  paidOn,
}: {
  orderId: string;
  receipt: CourseOrderReceipt;
  state: ReceiptState;
  currency: string;
  when: string;
  /** The day the buyer says they transferred the money, when they gave one. */
  paidOn: string;
}) {
  const tSales = useTranslations("courses.sales");
  const locale = useLocale();
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let made: string | null = null;
    let alive = true;
    fetchCourseOrderReceipt(orderId, receipt.id)
      .then((u) => {
        made = u;
        if (alive) setUrl(u);
        else URL.revokeObjectURL(u);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
      if (made !== null) URL.revokeObjectURL(made);
    };
  }, [orderId, receipt.id]);

  const tone: StudioTone = state === "APPROVED" ? "ok" : state === "REJECTED" ? "bad" : state === "CLOSED" ? "neutral" : "wait";

  return (
    <div className="border-studio-rule rounded-studio-control grid grid-cols-1 gap-3 border p-3" data-testid="studio-review-receipt">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StudioChip tone={tone}>{tSales(`receiptStatus.${state}`)}</StudioChip>
        <span className="text-studio-muted text-[13px]">{when}</span>
      </div>

      {failed ? (
        <p className="text-studio-muted py-4 text-center text-sm">{tSales("receiptUnavailable")}</p>
      ) : url === null ? (
        <StudioSkeleton className="h-40 w-full" />
      ) : receipt.is_pdf ? (
        <StudioButton href={url} external kind="soft" icon={FileText} block>
          {tSales("openPdf")}
          <ExternalLink aria-hidden />
        </StudioButton>
      ) : (
        <a href={url} target="_blank" rel="noreferrer" className="studio-focus bg-studio-sunken block rounded-[8px]">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={tSales("receiptAlt")} className="max-h-80 w-full rounded-[8px] object-contain" />
        </a>
      )}

      <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
        {receipt.sender_name && <Fact label={tSales("senderName")} value={receipt.sender_name} />}
        {receipt.sender_reference && <Fact label={tSales("senderReference")} value={receipt.sender_reference} ltr />}
        {receipt.amount_minor !== null && (
          <Fact label={tSales("statedAmount")} value={formatMoney({ amount: receipt.amount_minor, currency }, locale)} />
        )}
        {paidOn !== "" && <Fact label={tSales("paidAt")} value={paidOn} />}
        {receipt.note && <Fact label={tSales("note")} value={receipt.note} />}
      </dl>
    </div>
  );
}
