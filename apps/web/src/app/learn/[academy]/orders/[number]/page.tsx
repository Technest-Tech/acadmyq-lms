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
import { useParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent } from "react";
import { receiptState } from "@/components/courses/order-actions";
import { useLearn, useLearnHref } from "@/components/learn/context";
import {
  RECEIPT_ACCEPT,
  RECEIPT_MAX_MB,
  learnError,
  receiptProblem,
} from "@/components/learn/learn-errors";
import { Container, CtaButton } from "@/components/learn/sections";
import {
  LearnApiError,
  learnCancelOrder,
  learnChooseMethod,
  learnOrder,
  learnReplacingOrder,
  learnUploadReceipt,
  type LearnCheckout,
  type LearnOrder,
  type LearnOrderPointer,
  type LearnOrderReceipt,
  type LearnPaymentMethod,
} from "@/lib/learn-api";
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
 */
export default function OrderPage() {
  const t = useTranslations("learn");
  const locale = useLocale();
  const href = useLearnHref();
  const { academy, learner, loading: authLoading, openAuth, refresh, lapsed } = useLearn();
  const params = useParams<{ number: string }>();
  const number = params.number;

  const [order, setOrder] = useState<LearnOrder | null>(null);
  const [course, setCourse] = useState<LearnCheckout["course"] | null>(null);
  const [receipts, setReceipts] = useState<LearnOrderReceipt[]>([]);
  const [methods, setMethods] = useState<LearnPaymentMethod[]>([]);
  /** Another order for the same item that this one should give way to (see `learnOrder`). */
  const [continueWith, setContinueWith] = useState<LearnOrderPointer | null>(null);
  /** Whether the item is open for this learner right now. Undefined from an API that does not say. */
  const [access, setAccess] = useState<boolean | undefined>(undefined);
  const [isBook, setIsBook] = useState(false);
  const [missing, setMissing] = useState(false);
  /** The order could not be READ (a dropped connection, a server error): not the same as missing. */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);
  /** Cancelling is two steps: someone who already sent the money must not lose the order to a slip. */
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  /** Under review, the upload box is put away until the learner says the receipt was the wrong one. */
  const [replacingReceipt, setReplacingReceipt] = useState(false);

  useEffect(() => {
    if (!authLoading && learner === null) openAuth("login");
  }, [authLoading, learner, openAuth]);

  useEffect(() => {
    if (learner === null) return;
    learnOrder(academy, number)
      .then((r) => {
        setOrder(r.order);
        setCourse(r.course);
        setReceipts(r.receipts);
        setMethods(r.payment_methods);
        setContinueWith(r.continue_with ?? null);
        setAccess(r.has_access);
        setIsBook((r.item?.item_type ?? r.order.item_type) === "PRODUCT");
        setLoadError(null);
        setConfirmingCancel(false);
        setReplacingReceipt(false);
      })
      .catch((e) => {
        if (e instanceof LearnApiError && e.status === 404) setMissing(true);
        else setLoadError(learnError(e, t));
      });
  }, [academy, number, learner, reloadToken, t]);

  // An approval creates the enrollment, so /me has to be re-read for the player link to work.
  useEffect(() => {
    if (order?.status === "PAID") void refresh();
  }, [order?.status, refresh]);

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

  if (loadError && !order) {
    return (
      <Container className="py-24 text-center">
        <p className="text-destructive text-sm">{loadError}</p>
        <CtaButton
          variant="outline"
          className="mt-6"
          onClick={() => {
            setLoadError(null);
            setReloadToken((n) => n + 1);
          }}
        >
          {t("orders.retry")}
        </CtaButton>
      </Container>
    );
  }

  if (!order || learner === null) {
    return (
      <Container className="py-24 text-center">
        <Loader2 className="text-muted-foreground mx-auto size-6 animate-spin" />
      </Container>
    );
  }

  const status = order.status;
  const unfinished = ["AWAITING_PAYMENT", "UNDER_REVIEW", "REJECTED"].includes(status);
  // An order another one has overtaken takes no more receipts: the money belongs on the other one.
  const canUpload = unfinished && !continueWith;
  const banner = continueWith && unfinished ? BANNERS.UNDER_REVIEW : BANNERS[status];

  // An API that does not say (a rolling deploy) is read the way the page always read it: a paid
  // order opens the item, a refunded one does not.
  const hasAccess = access ?? status === "PAID";
  const slug = course?.slug ?? order.item_slug ?? order.course_slug ?? null;
  /** Where the item is USED: the player for a course, the book's own page (its downloads) for a book. */
  const openHref = slug === null ? null : href(isBook ? `/b/${slug}` : `/watch/${slug}`);
  /** Where the item is SOLD: the page a new order starts from. */
  const itemHref = slug === null ? null : href(isBook ? `/b/${slug}` : `/c/${slug}`);

  // An order another one has overtaken is not the one to pay, whatever its own status says.
  const overtaken = unfinished ? continueWith : null;
  // No account to pay into (the last one was switched off, or the site lapsed): the page must not
  // tell the learner to send money to "the account below" when there is none.
  const noAccount = status === "AWAITING_PAYMENT" && methods.length === 0;

  const headline = overtaken
    ? overtaken.status === "PAID"
      ? "ALREADY_PAID"
      : "REPLACED"
    : noAccount
      ? "AWAITING_NO_ACCOUNT"
      : status !== "PAID"
        ? status
        : !hasAccess
          ? "PAID_NO_ACCESS"
          : isBook
            ? "PAID_BOOK"
            : "PAID";

  const showUpload = canUpload && (status !== "UNDER_REVIEW" || replacingReceipt);

  async function cancel() {
    setBusy(true);
    setError(null);
    try {
      await learnCancelOrder(academy, number);
      setReloadToken((n) => n + 1);
    } catch (e) {
      setError(learnError(e, t, t("orders.failed")));
      setConfirmingCancel(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Container className="py-10 sm:py-14">
      <div className="mx-auto max-w-3xl space-y-6">
        {/* The headline state — an icon, a sentence, and what happens next. */}
        <div className={cn("flex items-start gap-4 rounded-2xl border p-5", banner.wrap)}>
          <banner.Icon className={cn("mt-0.5 size-6 shrink-0", banner.icon)} aria-hidden />
          <div className="min-w-0 flex-1">
            <h1 className="text-lg font-bold">{t(`orders.headline.${headline}`)}</h1>
            <p className="mt-1 text-sm leading-relaxed opacity-90">
              {headline === "ALREADY_PAID" || headline === "REPLACED"
                ? t(headline === "ALREADY_PAID" ? "orders.alreadyPaid" : "orders.replaced", {
                    number: overtaken?.order_number ?? "",
                  })
                : t(
                    `orders.explain.${status === "REFUNDED" && hasAccess ? "REFUNDED_KEPT" : headline}`,
                  )}
            </p>
            {/* The academy's own words, labelled as theirs and shown as written. */}
            {status === "REJECTED" && !overtaken && order.rejection_reason && (
              <div className="bg-background/60 mt-3 rounded-lg p-3 text-sm">
                <p className="text-xs font-semibold opacity-80">{t("orders.rejectionLabel")}</p>
                <p className="mt-1 font-medium break-words whitespace-pre-line">
                  {order.rejection_reason}
                </p>
              </div>
            )}
            {status === "REFUNDED" && order.refund_reason && (
              <div className="bg-background/60 mt-3 rounded-lg p-3 text-sm">
                <p className="text-xs font-semibold opacity-80">{t("orders.refundLabel")}</p>
                <p className="mt-1 break-words whitespace-pre-line">{order.refund_reason}</p>
              </div>
            )}
            {/* Whose turn it is. */}
            {!overtaken && (
              <p className="mt-3 text-sm font-semibold">
                {t(
                  `orders.who.${
                    headline === "PAID_NO_ACCESS" || headline === "AWAITING_NO_ACCOUNT"
                      ? headline
                      : status
                  }`,
                )}
              </p>
            )}
          </div>
        </div>

        {overtaken && (
          <CtaButton href={href(`/orders/${overtaken.order_number}`)} className="w-full sm:w-auto">
            {t("orders.openOther", { number: overtaken.order_number })}
          </CtaButton>
        )}

        {/* The one action of a finished order. An unfinished one acts through the upload box. */}
        {(status === "PAID" || status === "REFUNDED") && hasAccess && openHref && (
          <CtaButton href={openHref} className="w-full sm:w-auto">
            <PlayCircle className="size-4" aria-hidden />
            {t(isBook ? "orders.openBook" : "orders.openCourse")}
          </CtaButton>
        )}
        {headline === "PAID_NO_ACCESS" && (
          <CtaButton href={href("/contact")} className="w-full sm:w-auto">
            {t("orders.contact")}
          </CtaButton>
        )}
        {status === "REFUNDED" && !hasAccess && itemHref && (
          <CtaButton href={itemHref} variant="outline" className="w-full sm:w-auto">
            {t(isBook ? "orders.backToBook" : "orders.backToCourse")}
          </CtaButton>
        )}
        {status === "CANCELLED" && itemHref && (
          <CtaButton href={itemHref} className="w-full sm:w-auto">
            {t("orders.orderAgain")}
          </CtaButton>
        )}
        {status === "UNDER_REVIEW" && !overtaken && (
          <CtaButton
            variant="outline"
            className="w-full sm:w-auto"
            onClick={() => setReloadToken((n) => n + 1)}
          >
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
            <Fact
              label={t(isBook ? "orders.book" : "orders.course")}
              value={order.course_title ?? course?.title ?? "—"}
            />
            <Fact
              label={t("orders.amount")}
              value={formatMoney({ amount: order.price_minor, currency: order.currency }, locale)}
            />
            <Fact label={t("orders.placed")} value={fmt(order.created_at, locale)} />
            {order.confirmed_at && (
              <Fact label={t("orders.confirmed")} value={fmt(order.confirmed_at, locale)} />
            )}
          </dl>
        </div>

        {showUpload && (
          <ReceiptForm
            academy={academy}
            number={number}
            title={t(status === "REJECTED" ? "orders.uploadAgainTitle" : "orders.uploadTitle")}
            methods={methods}
            lapsed={lapsed}
            selectedMethodId={order.payment_method_id}
            onMethodChange={async (id) => {
              await learnChooseMethod(academy, number, id);
              setReloadToken((n) => n + 1);
            }}
            onUploaded={() => setReloadToken((n) => n + 1)}
            onReplaced={setContinueWith}
          />
        )}
        {canUpload && status === "UNDER_REVIEW" && !replacingReceipt && (
          <button
            type="button"
            onClick={() => setReplacingReceipt(true)}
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
                      {fmt(r.created_at, locale)}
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
        {(error ?? loadError) && (
          <p className="text-destructive text-sm" role="alert">
            {error ?? loadError}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 border-t pt-4">
          <Link href={href("/orders")} className="text-muted-foreground text-sm hover:underline">
            {t("orders.allOrders")}
          </Link>
          {/* A rejected order can be closed too: that is the step that lets a fresh one be placed. */}
          {unfinished && !confirmingCancel && (
            <button
              type="button"
              onClick={() => {
                setError(null);
                setConfirmingCancel(true);
              }}
              className="text-muted-foreground hover:text-destructive text-sm underline"
            >
              {t("orders.cancel")}
            </button>
          )}
        </div>

        {unfinished && confirmingCancel && (
          <div className="bg-muted/50 space-y-3 rounded-2xl border p-4">
            <p className="text-sm leading-relaxed">
              {t(status === "UNDER_REVIEW" ? "orders.cancelWarnReview" : "orders.cancelWarn")}
            </p>
            <div className="flex flex-wrap gap-3">
              <button
                type="button"
                onClick={cancel}
                disabled={busy}
                className="border-destructive/40 text-destructive hover:bg-destructive/10 inline-flex h-10 items-center gap-2 rounded-xl border px-4 text-sm font-semibold disabled:opacity-50"
              >
                {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {t("orders.cancelYes")}
              </button>
              <button
                type="button"
                onClick={() => setConfirmingCancel(false)}
                disabled={busy}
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

/**
 * The upload box. Only the file is required — a buyer standing in a bank queue should not have to
 * fill a form to prove they paid; the reference and amount help the reviewer and are optional.
 */
function ReceiptForm({
  academy,
  number,
  title,
  methods,
  lapsed = false,
  selectedMethodId,
  onMethodChange,
  onUploaded,
  onReplaced,
}: {
  academy: string;
  number: string;
  /** "Upload your receipt", or "upload a correct one" after a refusal. */
  title: string;
  methods: LearnPaymentMethod[];
  /**
   * The trainer's plan lapsed: the API sends no accounts, so nobody is asked to send new money, but
   * a transfer already made can still be proven here and waits for the trainer's review.
   */
  lapsed?: boolean;
  selectedMethodId: string | null;
  onMethodChange: (id: string) => Promise<void>;
  onUploaded: () => void;
  /** The API refused the receipt because another order for the same item has taken over. */
  onReplaced: (other: LearnOrderPointer) => void;
}) {
  const t = useTranslations("learn");
  const [file, setFile] = useState<File | null>(null);
  const [senderName, setSenderName] = useState("");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const method = methods.find((m) => m.id === selectedMethodId) ?? methods[0] ?? null;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      await learnUploadReceipt(academy, number, {
        receipt: file,
        payment_method_id: method?.id ?? null,
        sender_name: senderName.trim() || undefined,
        sender_reference: reference.trim() || undefined,
      });
      setFile(null);
      setSenderName("");
      setReference("");
      onUploaded();
    } catch (err) {
      const other = learnReplacingOrder(err);
      if (other) {
        // The page shows where to go instead, in the site's language, and puts this form away.
        onReplaced(other);
        return;
      }
      // Too big, the wrong kind of file, an account that was switched off meanwhile: each has its
      // own line. Anything else is "could not upload, try again", never the server's sentence.
      setError(learnError(err, t, t("orders.uploadFailed")));
    } finally {
      setBusy(false);
    }
  }

  /** Checked the moment the file is picked, by the API's own rule, before any upload starts. */
  function choose(picked: File | null) {
    const problem = picked ? receiptProblem(picked) : null;
    if (problem) {
      setFile(null);
      setError(
        problem === "receipt_too_large"
          ? t("errors.receiptTooLarge", { max: RECEIPT_MAX_MB })
          : t("errors.receiptWrongType"),
      );
      return;
    }
    setError(null);
    setFile(picked);
  }

  return (
    <form onSubmit={submit} className="bg-card space-y-4 rounded-2xl border p-5">
      <h2 className="flex items-center gap-2 text-sm font-bold">
        <FileUp className="size-4" aria-hidden />
        {title}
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
              onChange={(e) => {
                setError(null);
                onMethodChange(e.target.value).catch((err) => setError(learnError(err, t)));
              }}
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
          onChange={(e) => choose(e.target.files?.[0] ?? null)}
        />
      </label>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className="space-y-1.5">
          <span className="text-sm font-medium">{t("orders.senderName")}</span>
          <input
            value={senderName}
            onChange={(e) => setSenderName(e.target.value)}
            className="border-input bg-background h-10 w-full rounded-lg border px-3 text-sm"
          />
        </label>
        <label className="space-y-1.5">
          <span className="text-sm font-medium">{t("orders.reference")}</span>
          <input
            value={reference}
            onChange={(e) => setReference(e.target.value)}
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

function fmt(iso: string | null | undefined, locale: string): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(locale, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
