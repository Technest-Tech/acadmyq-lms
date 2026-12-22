"use client";

import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  FileUp,
  Hourglass,
  Loader2,
  PlayCircle,
  Receipt,
  RefreshCw,
  Upload,
  XCircle,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { receiptState } from "@/components/courses/order-actions";
import { useLearnHref, useLearnLook } from "@/components/learn/context";
import { RECEIPT_ACCEPT, RECEIPT_MAX_MB } from "@/components/learn/learn-errors";
import { LearnOrderPage } from "@/components/learn/new/order";
import { Container, CtaButton } from "@/components/learn/sections";
import { orderTime, useOrder, useReceiptForm, type OrderView } from "@/components/learn/use-order";
import type { LearnOrder } from "@/lib/learn-api";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { OrderStatusPill } from "../status-pill";

/**
 * One order's status page (docs/lms/10 §3) — «طلبك قيد المراجعة», and the four other things it can
 * be. This is the screen the buyer bookmarks: it holds the order number, the account to pay, the
 * upload box, and — when the client refuses a receipt — the reason, in the client's own words, with
 * the upload box still open so a corrected receipt is one step away.
 *
 * The status drives everything. There is no separate "success page" and "failure page": an order has
 * a state, and this page renders it. At every state it answers the same four questions (V1-08), so
 * that nobody has to call the academy to ask: what happened, what happens next, whose turn it is,
 * and the one thing the learner can do now.
 *
 *   AWAITING_PAYMENT  the learner's turn   send the money, upload the receipt
 *   UNDER_REVIEW      the academy's turn   wait; refresh; a wrong receipt can be replaced
 *   REJECTED          the learner's turn   read the academy's reason, upload a correct receipt
 *   PAID              nobody's             open the course (or the book); contact the academy if
 *                                          it stopped the access afterwards
 *   REFUNDED          nobody's             open it if access was kept, else the item's page
 *   CANCELLED         nobody's             order again from the item's page
 *
 * An order overtaken by another for the same item says that instead, and leads to the other one.
 *
 * All of that is decided in `useOrder`; this file is the classic drawing of it,
 * components/learn/new/order.tsx the course platform's.
 */
export default function OrderPage() {
  return useLearnLook() === "new" ? <LearnOrderPage /> : <ClassicOrder />;
}

function ClassicOrder() {
  const t = useTranslations("learn");
  const locale = useLocale();
  const href = useLearnHref();
  const { missing, loadError, retry, view } = useOrder();

  if (missing) {
    return (
      <Container className="py-24 text-center">
        <p className="text-muted-foreground text-sm">{t("orders.notFound")}</p>
        <CtaButton variant="outline" className="mt-6" href={href("/orders")}>
          {t("orders.title")}
        </CtaButton>
      </Container>
    );
  }

  if (loadError && !view) {
    return (
      <Container className="py-24 text-center">
        <p className="text-destructive text-sm">{loadError}</p>
        <CtaButton variant="outline" className="mt-6" onClick={retry}>
          {t("orders.retry")}
        </CtaButton>
      </Container>
    );
  }

  if (!view) {
    return (
      <Container className="py-24 text-center">
        <Loader2 className="text-muted-foreground mx-auto size-6 animate-spin" />
      </Container>
    );
  }

  const { order, status, overtaken, isBook, receipts } = view;
  const banner = overtaken ? BANNERS.UNDER_REVIEW : BANNERS[status];

  return (
    <Container className="py-10 sm:py-14">
      <div className="mx-auto max-w-3xl space-y-6">
        {/* The headline state — an icon, a sentence, and what happens next. */}
        <div className={cn("flex items-start gap-4 rounded-2xl border p-5", banner.wrap)}>
          <banner.Icon className={cn("mt-0.5 size-6 shrink-0", banner.icon)} aria-hidden />
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-bold">{view.headline}</h1>
            <p className="mt-1 text-sm leading-relaxed opacity-90">{view.text}</p>
            {/* The academy's own words, labelled as theirs and shown as written. */}
            {view.rejection && (
              <div className="bg-background/60 mt-3 rounded-lg p-3 text-sm">
                <p className="text-xs font-semibold opacity-80">{t("orders.rejectionLabel")}</p>
                <p className="mt-1 font-medium break-words whitespace-pre-line">{view.rejection}</p>
              </div>
            )}
            {view.refundNote && (
              <div className="bg-background/60 mt-3 rounded-lg p-3 text-sm">
                <p className="text-xs font-semibold opacity-80">{t("orders.refundLabel")}</p>
                <p className="mt-1 break-words whitespace-pre-line">{view.refundNote}</p>
              </div>
            )}
            {/* Whose turn it is. */}
            {view.who && <p className="mt-3 text-sm font-semibold">{view.who}</p>}
          </div>
        </div>

        {overtaken && view.otherHref && (
          <CtaButton href={view.otherHref} className="w-full sm:w-auto">
            {t("orders.openOther", { number: overtaken.order_number })}
          </CtaButton>
        )}

        {/* The one action of a finished order. An unfinished one acts through the upload box. */}
        {view.openHref && (
          <CtaButton href={view.openHref} className="w-full sm:w-auto">
            <PlayCircle className="size-4" aria-hidden />
            {t(isBook ? "orders.openBook" : "orders.openCourse")}
          </CtaButton>
        )}
        {view.contactHref && (
          <CtaButton href={view.contactHref} className="w-full sm:w-auto">
            {t("orders.contact")}
          </CtaButton>
        )}
        {view.backToItemHref && (
          <CtaButton href={view.backToItemHref} variant="outline" className="w-full sm:w-auto">
            {t(isBook ? "orders.backToBook" : "orders.backToCourse")}
          </CtaButton>
        )}
        {view.orderAgainHref && (
          <CtaButton href={view.orderAgainHref} className="w-full sm:w-auto">
            {t("orders.orderAgain")}
          </CtaButton>
        )}
        {view.canRefresh && (
          <CtaButton variant="outline" className="w-full sm:w-auto" onClick={view.refresh}>
            <RefreshCw className="size-4" aria-hidden />
            {t("orders.refresh")}
          </CtaButton>
        )}

        {/* Order facts */}
        <div className="bg-card space-y-3 rounded-2xl border p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-muted-foreground text-xs">{t("orders.number")}</p>
              <p className="font-mono text-lg font-bold">{order.order_number}</p>
            </div>
            <OrderStatusPill status={order.status} />
          </div>
          <dl className="grid grid-cols-1 gap-2 border-t pt-3 text-sm sm:grid-cols-2">
            <Fact label={t(isBook ? "orders.book" : "orders.course")} value={view.title} />
            <Fact
              label={t("orders.amount")}
              value={formatMoney({ amount: order.price_minor, currency: order.currency }, locale)}
            />
            <Fact label={t("orders.placed")} value={orderTime(order.created_at, locale)} />
            {order.confirmed_at && (
              <Fact label={t("orders.confirmed")} value={orderTime(order.confirmed_at, locale)} />
            )}
          </dl>
        </div>

        {view.showUpload && <ReceiptForm view={view} />}
        {view.canReplaceReceipt && (
          <button
            type="button"
            onClick={view.replaceReceipt}
            className="text-muted-foreground hover:text-foreground text-sm underline underline-offset-4"
          >
            {t("orders.otherReceipt")}
          </button>
        )}

        {receipts.length > 0 && (
          <div className="bg-card space-y-3 rounded-2xl border p-5">
            <h2 className="flex items-center gap-2 text-sm font-bold">
              <Receipt className="size-4" aria-hidden />
              {t("orders.yourReceipts")}
            </h2>
            <ul className="space-y-2">
              {receipts.map((r) => {
                const state = receiptState(status, r);
                return (
                  <li
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm"
                  >
                    <span className="text-muted-foreground text-xs">
                      {orderTime(r.created_at, locale)}
                    </span>
                    <span className="flex items-center gap-2">
                      {r.sender_reference && (
                        <span className="text-muted-foreground font-mono text-xs">
                          {r.sender_reference}
                        </span>
                      )}
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-xs font-semibold",
                          state === "APPROVED"
                            ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
                            : state === "REJECTED"
                              ? "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300"
                              : state === "CLOSED"
                                ? "bg-muted text-muted-foreground"
                                : "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300",
                        )}
                      >
                        {t(`orders.receiptStatus.${state}`)}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </div>
        )}

        {/* A refused action, or a refresh that could not reach the site: the page keeps what it had. */}
        {view.error && (
          <p className="text-destructive text-sm" role="alert">
            {view.error}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <Link href={href("/orders")} className="text-muted-foreground text-sm hover:underline">
            {t("orders.allOrders")}
          </Link>
          {/* A rejected order can be closed too: that is the step that lets a fresh one be placed. */}
          {view.canCancel && (
            <button
              type="button"
              onClick={view.askCancel}
              className="text-muted-foreground hover:text-destructive text-sm underline"
            >
              {t("orders.cancel")}
            </button>
          )}
        </div>

        {view.confirmingCancel && (
          <div className="bg-muted/50 space-y-3 rounded-2xl border p-4">
            <p className="text-sm leading-relaxed">{view.cancelWarning}</p>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={view.cancel}
                disabled={view.busy}
                className="border-destructive/40 text-destructive hover:bg-destructive/10 inline-flex h-10 items-center gap-2 rounded-xl border px-4 text-sm font-semibold disabled:opacity-50"
              >
                {view.busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {t("orders.cancelYes")}
              </button>
              <button
                type="button"
                onClick={view.keep}
                disabled={view.busy}
                className="hover:bg-muted inline-flex h-10 items-center rounded-xl border px-4 text-sm font-semibold disabled:opacity-50"
              >
                {t("orders.cancelKeep")}
              </button>
            </div>
          </div>
        )}
      </div>
    </Container>
  );
}

const BANNERS: Record<LearnOrder["status"], { Icon: typeof Clock; wrap: string; icon: string }> = {
  AWAITING_PAYMENT: {
    Icon: Clock,
    wrap: "border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900/50 dark:bg-blue-950/40 dark:text-blue-100",
    icon: "text-blue-600 dark:text-blue-400",
  },
  UNDER_REVIEW: {
    Icon: Hourglass,
    wrap: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900/50 dark:bg-amber-950/40 dark:text-amber-100",
    icon: "text-amber-600 dark:text-amber-400",
  },
  PAID: {
    Icon: CheckCircle2,
    wrap: "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900/50 dark:bg-emerald-950/40 dark:text-emerald-100",
    icon: "text-emerald-600 dark:text-emerald-400",
  },
  REJECTED: {
    Icon: AlertTriangle,
    wrap: "border-rose-200 bg-rose-50 text-rose-900 dark:border-rose-900/50 dark:bg-rose-950/40 dark:text-rose-100",
    icon: "text-rose-600 dark:text-rose-400",
  },
  CANCELLED: {
    Icon: XCircle,
    wrap: "bg-muted/50 text-foreground",
    icon: "text-muted-foreground",
  },
  REFUNDED: {
    Icon: Copy,
    wrap: "border-violet-200 bg-violet-50 text-violet-900 dark:border-violet-900/50 dark:bg-violet-950/40 dark:text-violet-100",
    icon: "text-violet-600 dark:text-violet-400",
  },
};

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}

/** The upload box. Its rules are `useReceiptForm`. */
function ReceiptForm({ view }: { view: OrderView }) {
  const t = useTranslations("learn");
  const { methods, lapsed } = view;
  const form = useReceiptForm(view);
  const { method, file, busy, error } = form;

  return (
    <form onSubmit={form.submit} className="bg-card space-y-4 rounded-2xl border p-5">
      <h2 className="flex items-center gap-2 text-sm font-bold">
        <FileUp className="size-4" aria-hidden />
        {view.uploadTitle}
      </h2>

      {/* The academy switched its last receiving account off after this order was placed, or
          its plan lapsed and it takes no new payments. */}
      {!method && (
        <p className="bg-muted/50 text-muted-foreground rounded-xl p-4 text-xs">
          {lapsed ? t("orders.siteLapsed") : t("orders.noMethod")}
        </p>
      )}

      {method && (
        <div className="bg-muted/50 space-y-2 rounded-xl p-4">
          <p className="text-muted-foreground text-xs">{t("orders.payTo")}</p>
          <p className="font-semibold">{method.label || t(`checkout.method.${method.type}`)}</p>
          {method.account_number && (
            <p dir="ltr" className="font-mono text-lg font-bold">
              {method.account_number}
            </p>
          )}
          {method.account_name && (
            <p className="text-muted-foreground text-xs">{method.account_name}</p>
          )}
          {method.instructions && (
            <p className="text-muted-foreground text-xs whitespace-pre-line">
              {method.instructions}
            </p>
          )}
          {methods.length > 1 && (
            <select
              value={method.id}
              onChange={(e) => form.chooseMethod(e.target.value)}
              className="border-input bg-background mt-2 h-9 w-full rounded-lg border px-2 text-sm"
            >
              {methods.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label || t(`checkout.method.${m.type}`)}
                </option>
              ))}
            </select>
          )}
        </div>
      )}

      <label className="hover:border-primary/50 flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed p-6 text-center transition-colors">
        <Upload className="text-muted-foreground size-6" aria-hidden />
        <span className="max-w-full text-sm font-medium break-all">
          {file ? file.name : t("orders.chooseFile")}
        </span>
        <span className="text-muted-foreground text-xs">
          {t("orders.fileHint", { max: RECEIPT_MAX_MB })}
        </span>
        <input
          type="file"
          accept={RECEIPT_ACCEPT}
          className="hidden"
          onChange={(e) => form.choose(e.target.files?.[0] ?? null)}
        />
      </label>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="space-y-1.5">
          <span className="text-sm font-medium">{t("orders.senderName")}</span>
          <input
            value={form.senderName}
            onChange={(e) => form.setSenderName(e.target.value)}
            className="border-input bg-background h-10 w-full rounded-lg border px-3 text-sm"
          />
        </label>
        <label className="space-y-1.5">
          <span className="text-sm font-medium">{t("orders.reference")}</span>
          <input
            value={form.reference}
            onChange={(e) => form.setReference(e.target.value)}
            dir="ltr"
            className="border-input bg-background h-10 w-full rounded-lg border px-3 text-sm"
          />
        </label>
      </div>

      {error && <p className="text-destructive text-sm">{error}</p>}

      {/* A real submit button, not a CtaButton: this lives inside a <form>, and Enter in the
          reference field should send it exactly as the click does. */}
      <button
        type="submit"
        disabled={!file || busy}
        className="bg-primary text-primary-foreground inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl px-6 text-sm font-semibold shadow-lg transition-all hover:scale-[1.02] active:scale-100 disabled:pointer-events-none disabled:opacity-60 sm:w-auto"
      >
        {busy ? (
          <Loader2 className="size-4 animate-spin" aria-hidden />
        ) : (
          <Upload className="size-4" aria-hidden />
        )}
        {t("orders.submitReceipt")}
      </button>
    </form>
  );
}
