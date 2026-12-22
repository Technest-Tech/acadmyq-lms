"use client";

import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent } from "react";
import { useLearn, useLearnHref } from "@/components/learn/context";
import { RECEIPT_MAX_MB, learnError, receiptProblem } from "@/components/learn/learn-errors";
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

/**
 * One order's page (docs/lms/10 §3, V1-08), for both looks: what loads, what the order says at each
 * status, whose turn it is, and what the learner can do about it. `view` is null until the order is
 * here; a drawing decides nothing of its own.
 */
export function useOrder() {
  const t = useTranslations("learn");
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

  const reload = () => setReloadToken((n) => n + 1);

  return {
    /** Not this learner's order, or no order at all. */
    missing,
    loadError,
    retry: () => {
      setLoadError(null);
      reload();
    },
    view: order && learner !== null ? viewOf(order) : null,
  };

  function viewOf(order: LearnOrder) {
    const status = order.status;
    const unfinished = ["AWAITING_PAYMENT", "UNDER_REVIEW", "REJECTED"].includes(status);
    // An order another one has overtaken takes no more receipts: the money belongs on the other one.
    const canUpload = unfinished && !continueWith;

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

    const text =
      headline === "ALREADY_PAID" || headline === "REPLACED"
        ? t(headline === "ALREADY_PAID" ? "orders.alreadyPaid" : "orders.replaced", {
            number: overtaken?.order_number ?? "",
          })
        : t(`orders.explain.${status === "REFUNDED" && hasAccess ? "REFUNDED_KEPT" : headline}`);

    return {
      academy,
      number,
      lapsed,
      order,
      status,
      isBook,
      title: order.course_title ?? course?.title ?? "—",
      item: course,
      receipts,
      methods,
      unfinished,
      overtaken,

      /** What happened, and what happens next. */
      headline: t(`orders.headline.${headline}`),
      text,
      /** The academy's own words, labelled as theirs and shown as written. */
      rejection: status === "REJECTED" && !overtaken ? (order.rejection_reason ?? null) : null,
      refundNote: status === "REFUNDED" ? (order.refund_reason ?? null) : null,
      /** Whose turn it is. */
      who: overtaken
        ? null
        : t(
            `orders.who.${
              headline === "PAID_NO_ACCESS" || headline === "AWAITING_NO_ACCOUNT"
                ? headline
                : status
            }`,
          ),

      // The one action of a finished order. An unfinished one acts through the upload box.
      otherHref: overtaken ? href(`/orders/${overtaken.order_number}`) : null,
      openHref: (status === "PAID" || status === "REFUNDED") && hasAccess ? openHref : null,
      contactHref: headline === "PAID_NO_ACCESS" ? href("/contact") : null,
      backToItemHref: status === "REFUNDED" && !hasAccess ? itemHref : null,
      orderAgainHref: status === "CANCELLED" ? itemHref : null,
      canRefresh: status === "UNDER_REVIEW" && !overtaken,
      refresh: reload,

      showUpload,
      uploadTitle: t(status === "REJECTED" ? "orders.uploadAgainTitle" : "orders.uploadTitle"),
      /** Under review the upload box is put away; this brings it back for a wrong receipt. */
      canReplaceReceipt: canUpload && status === "UNDER_REVIEW" && !replacingReceipt,
      replaceReceipt: () => setReplacingReceipt(true),
      chooseMethod: async (id: string) => {
        await learnChooseMethod(academy, number, id);
        reload();
      },
      uploaded: reload,
      /** The API refused a receipt because another order for the same item has taken over. */
      replacedBy: setContinueWith,

      /** A refused action, or a refresh that did not reach the site: the page keeps what it had. */
      error: error ?? loadError,

      // A rejected order can be closed too: that is the step that lets a fresh one be placed.
      canCancel: unfinished && !confirmingCancel,
      confirmingCancel: unfinished && confirmingCancel,
      cancelWarning: t(status === "UNDER_REVIEW" ? "orders.cancelWarnReview" : "orders.cancelWarn"),
      askCancel: () => {
        setError(null);
        setConfirmingCancel(true);
      },
      keep: () => setConfirmingCancel(false),
      cancel,
      busy,
    };
  }
}

export type OrderView = NonNullable<ReturnType<typeof useOrder>["view"]>;

/**
 * The upload box. Only the file is required: a buyer standing in a bank queue should not have to
 * fill a form to prove they paid. The sender and the reference help the reviewer and are optional.
 */
export function useReceiptForm(view: OrderView) {
  const { academy, number, methods } = view;
  const t = useTranslations("learn");
  const [file, setFile] = useState<File | null>(null);
  const [senderName, setSenderName] = useState("");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const method = methods.find((m) => m.id === view.order.payment_method_id) ?? methods[0] ?? null;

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
      view.uploaded();
    } catch (err) {
      const other = learnReplacingOrder(err);
      if (other) {
        // The page shows where to go instead, in the site's language, and puts this form away.
        view.replacedBy(other);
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

  return {
    /** The account the receipt is for. None: the last one was switched off, or the site lapsed. */
    method,
    chooseMethod: (id: string) => {
      setError(null);
      view.chooseMethod(id).catch((err) => setError(learnError(err, t)));
    },
    file,
    choose,
    senderName,
    setSenderName,
    reference,
    setReference,
    busy,
    error,
    submit,
  };
}

/** A moment, in the site's language. */
export function orderTime(iso: string | null | undefined, locale: string): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(locale, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}
