"use client";

import { BadgeCheck, ExternalLink, FileText, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { duplicatePaidOrder } from "@/components/courses/course-errors";
import { deskActions, orderMoved } from "@/components/courses/order-actions";
import {
  ApiError,
  approveCourseOrder,
  fetchCourseOrderReceipt,
  getCourseOrder,
  rejectCourseOrder,
  type CourseOrderDetail,
  type CourseOrderReceipt,
} from "@/lib/api";
import { formatMoney } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import { StudioButton } from "../button";
import { StudioDialog } from "../dialog";
import { StudioChip, StudioNote, StudioSkeleton, type StudioTone } from "../feedback";

const ORDER_TONE: Record<CourseOrderDetail["status"], StudioTone> = {
  AWAITING_PAYMENT: "neutral",
  UNDER_REVIEW: "wait",
  PAID: "ok",
  REJECTED: "bad",
  CANCELLED: "neutral",
  REFUNDED: "neutral",
};

/**
 * One order, opened for a decision without leaving the page: who paid, what for, how much, the
 * receipt they sent, and the two answers (accept and open the course, or refuse with a reason the
 * buyer will read).
 *
 * It is the same decision the Orders page offers, through the same endpoints, by the same table
 * (`deskActions`: what each status accepts, and nothing at all without `course_order.manage`). What
 * only the Orders page does (cancel, refund, the full history) stays there, one link away.
 *
 * Words shared with that page come from its own `courses.sales` strings, so a status or a payment
 * method can never be named two ways.
 */
export function OrderReviewDialog({
  orderId,
  onClose,
  onDecided,
}: {
  /** The order to open; `null` keeps the dialog closed. */
  orderId: string | null;
  onClose: () => void;
  /** After an accept or a refusal went through: the caller re-reads its lists. */
  onDecided: () => void;
}) {
  const t = useTranslations("studio.review");
  const tSales = useTranslations("courses.sales");
  const locale = useLocale();
  const { can } = useAuth();
  const reasonId = useId();

  const [order, setOrder] = useState<CourseOrderDetail | null>(null);
  const [receipts, setReceipts] = useState<CourseOrderReceipt[]>([]);
  const [loadFailed, setLoadFailed] = useState(false);
  const [mode, setMode] = useState<"view" | "reject" | "approve">("view");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [refusal, setRefusal] = useState<string | null>(null);

  useEffect(() => {
    setOrder(null);
    setReceipts([]);
    setLoadFailed(false);
    setMode("view");
    setReason("");
    setRefusal(null);
    if (orderId === null) return;
    let alive = true;
    getCourseOrder(orderId)
      .then((r) => {
        if (!alive) return;
        setOrder(r.order);
        setReceipts(r.receipts);
      })
      .catch(() => alive && setLoadFailed(true));
    return () => {
      alive = false;
    };
  }, [orderId]);

  const decide = async (act: () => Promise<unknown>) => {
    setBusy(true);
    setRefusal(null);
    try {
      await act();
      onDecided();
      onClose();
    } catch (error) {
      setMode("view");
      // The buyer already paid for this in another order: say which one, here.
      const paid = duplicatePaidOrder(error);
      if (paid !== null) {
        setRefusal(tSales("duplicatePaid", { number: paid }));
        return;
      }
      if (!orderMoved(error instanceof ApiError ? (error.body as { code?: string } | null)?.code : undefined)) {
        setRefusal(t("failed"));
        return;
      }
      // Decided elsewhere, or cancelled by the buyer, while this was open: show the order as it now
      // is, with the decisions that still apply, and bring the lists behind it up to date.
      setRefusal(tSales("stateChanged"));
      onDecided();
      const now = await getCourseOrder(order!.id).catch(() => null);
      if (now === null) {
        setOrder(null);
        setLoadFailed(true);
        return;
      }
      setOrder(now.order);
      setReceipts(now.receipts);
    } finally {
      setBusy(false);
    }
  };

  const canManage = can("course_order.manage");
  const actions = order === null ? null : deskActions(order.status, canManage);
  const waiting = order !== null && deskActions(order.status, true).reject;
  const dateTime = (iso: string | null) =>
    iso === null
      ? ""
      : new Intl.DateTimeFormat(numeralLocale(locale), { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

  const footer =
    order === null || actions === null ? undefined : (
      <div className="flex flex-wrap items-center justify-end gap-2">
        {mode === "view" ? (
          <>
            <StudioButton kind="quiet" href="/lms/sales" onClick={onClose} className="me-auto">
              {t("allOrders")}
            </StudioButton>
            {actions.reject && (
              <StudioButton kind="danger" icon={X} disabled={busy} onClick={() => setMode("reject")} data-testid="studio-review-reject">
                {tSales("reject")}
              </StudioButton>
            )}
            {actions.approve && (
              <StudioButton
                kind="primary"
                icon={BadgeCheck}
                disabled={busy}
                onClick={() => (actions.confirmApprove ? setMode("approve") : void decide(() => approveCourseOrder(order.id)))}
                data-testid="studio-review-approve"
              >
                {tSales("approve")}
              </StudioButton>
            )}
          </>
        ) : mode === "approve" ? (
          <>
            <StudioButton kind="quiet" disabled={busy} onClick={() => setMode("view")}>
              {tSales("back")}
            </StudioButton>
            <StudioButton
              kind="primary"
              icon={BadgeCheck}
              disabled={busy}
              onClick={() => void decide(() => approveCourseOrder(order.id))}
              data-testid="studio-review-confirm-approve"
            >
              {tSales("confirmApprove")}
            </StudioButton>
          </>
        ) : (
          <>
            <StudioButton kind="quiet" disabled={busy} onClick={() => setMode("view")}>
              {tSales("back")}
            </StudioButton>
            <StudioButton
              kind="danger"
              disabled={busy || reason.trim().length < 3}
              onClick={() => void decide(() => rejectCourseOrder(order.id, reason.trim()))}
              data-testid="studio-review-confirm-reject"
            >
              {tSales("confirmReject")}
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
      {loadFailed ? (
        <StudioNote tone="bad">{t("loadFailed")}</StudioNote>
      ) : order === null ? (
        <div className="grid grid-cols-1 gap-3 py-4" data-testid="studio-review-loading">
          <StudioSkeleton className="h-5 w-1/3" />
          <StudioSkeleton className="h-36 w-full" />
        </div>
      ) : mode === "approve" ? (
        <div className="grid grid-cols-1 gap-4">
          <StudioNote tone="wait">{tSales("approveRejectedWarning")}</StudioNote>
          {order.rejection_reason && (
            <StudioNote tone="bad">
              {tSales("rejectedFor")}: {order.rejection_reason}
            </StudioNote>
          )}
        </div>
      ) : mode === "reject" ? (
        <div className="grid grid-cols-1 gap-4">
          <StudioNote tone="wait">{tSales("rejectWarning")}</StudioNote>
          <div className="grid grid-cols-1 gap-1.5">
            <label htmlFor={reasonId} className="text-studio-ink text-sm font-bold">
              {tSales("rejectReason")}
            </label>
            <textarea
              id={reasonId}
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={tSales("rejectReasonPlaceholder")}
              className="studio-focus bg-studio-field border-studio-rule-strong text-studio-ink placeholder:text-studio-muted rounded-studio-control w-full border px-3 py-2.5 text-sm leading-[1.8]"
            />
            <p className="text-studio-muted text-[13px]">{tSales("rejectReasonHint")}</p>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-5" data-testid="studio-review-order">
          {refusal !== null && <StudioNote tone="bad">{refusal}</StudioNote>}
          {waiting && <StudioNote tone="info">{canManage ? t("checkMoney") : t("readOnly")}</StudioNote>}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <StudioChip tone={ORDER_TONE[order.status]}>{tSales(`status.${order.status}`)}</StudioChip>
            <strong className="text-studio-ink text-[22px] leading-[1.4] font-extrabold">
              {formatMoney({ amount: order.price_minor, currency: order.currency }, locale)}
            </strong>
          </div>

          <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
            <Fact label={tSales("col.buyer")} value={order.learner.full_name ?? order.buyer_name ?? "—"} />
            <Fact
              label={tSales("col.method")}
              value={order.payment_method_type ? tSales(`method.${order.payment_method_type}`) : "—"}
            />
            {(order.learner.phone ?? order.buyer_phone) && (
              <Fact label={tSales("col.phone")} value={order.learner.phone ?? order.buyer_phone ?? ""} ltr />
            )}
            {(order.learner.email ?? order.buyer_email) && (
              <Fact label={tSales("col.email")} value={order.learner.email ?? order.buyer_email ?? ""} ltr />
            )}
            {order.submitted_at && <Fact label={tSales("submittedAt")} value={dateTime(order.submitted_at)} />}
          </dl>

          <div className="grid grid-cols-1 gap-3">
            <h3 className="text-studio-ink text-sm font-bold">{tSales("receipts")}</h3>
            {receipts.length === 0 ? (
              <p className="text-studio-muted border-studio-rule rounded-studio-control border border-dashed px-4 py-6 text-center text-sm">
                {tSales("noReceipt")}
              </p>
            ) : (
              receipts.map((receipt) => (
                <ReceiptView key={receipt.id} orderId={order.id} receipt={receipt} currency={order.currency} when={dateTime(receipt.created_at)} />
              ))
            )}
          </div>
        </div>
      )}
    </StudioDialog>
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
  currency,
  when,
}: {
  orderId: string;
  receipt: CourseOrderReceipt;
  currency: string;
  when: string;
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

  const tone: StudioTone = receipt.review_status === "APPROVED" ? "ok" : receipt.review_status === "REJECTED" ? "bad" : "wait";

  return (
    <div className="border-studio-rule rounded-studio-control grid grid-cols-1 gap-3 border p-3" data-testid="studio-review-receipt">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StudioChip tone={tone}>{tSales(`receiptStatus.${receipt.review_status}`)}</StudioChip>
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
        {receipt.note && <Fact label={tSales("note")} value={receipt.note} />}
      </dl>
    </div>
  );
}
