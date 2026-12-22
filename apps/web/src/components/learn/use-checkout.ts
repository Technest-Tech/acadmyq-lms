"use client";

import { Building2, Landmark, Smartphone, Wallet, type LucideIcon } from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useLearn, useLearnHref } from "@/components/learn/context";
import { learnError } from "@/components/learn/learn-errors";
import {
  learnBookCheckout,
  learnCheckout,
  learnCouponQuote,
  learnErrorCode,
  learnPlaceBookOrder,
  learnPlaceOrder,
  type LearnCheckout,
  type LearnCouponQuote,
  type LearnPaymentMethod,
  type LearnPaymentMethodType,
} from "@/lib/learn-api";

/**
 * Checkout (docs/lms/10 §3), for both looks: who may see it, what loads, which account is picked,
 * and placing the order.
 *
 * It serves a course and a book (docs/lms/11). Everything a buyer does here is the same for either,
 * so `kind` only picks which endpoint to call and where "you already own this" sends them. Keeping
 * two copies of this flow would guarantee they drift on exactly the details (consent, resumability)
 * that matter.
 */
export function useCheckout(kind: "course" | "book") {
  const t = useTranslations("learn");
  const router = useRouter();
  const href = useLearnHref();
  const { academy, learner, loading: authLoading, openAuth, refresh } = useLearn();
  const params = useParams<{ slug: string }>();
  const slug = params.slug;
  const isBook = kind === "book";

  const [data, setData] = useState<LearnCheckout | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [methodId, setMethodId] = useState<string | null>(null);
  const [terms, setTerms] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [couponText, setCouponText] = useState("");
  /** The coupon the server accepted, with what it does to the price. */
  const [coupon, setCoupon] = useState<LearnCouponQuote | null>(null);
  const [couponError, setCouponError] = useState<string | null>(null);
  const [checkingCoupon, setCheckingCoupon] = useState(false);

  // You buy as somebody. An anonymous visitor gets the sign-in modal, not a broken screen.
  useEffect(() => {
    if (!authLoading && learner === null) openAuth("login");
  }, [authLoading, learner, openAuth]);

  const load = useCallback(() => {
    if (learner === null) return;
    const request = isBook
      ? learnBookCheckout(academy, slug).then(
          // The two payloads differ in exactly two key names; normalising here keeps both
          // drawings written against one shape.
          (d): LearnCheckout => ({ ...d, already_enrolled: d.already_owned, course: d.product }),
        )
      : learnCheckout(academy, slug);

    request
      .then((d) => {
        setData(d);
        setMethodId(d.open_order?.payment_method_id ?? d.payment_methods?.[0]?.id ?? null);
      })
      .catch((e) => setError(learnError(e, t, t("checkout.failed"))));
  }, [academy, slug, learner, isBook, t]);

  useEffect(load, [load]);

  async function applyCoupon() {
    const code = couponText.trim();
    if (code === "" || checkingCoupon) return;
    setCheckingCoupon(true);
    setCouponError(null);
    try {
      setCoupon((await learnCouponQuote(academy, slug, code)).coupon);
    } catch (e) {
      setCouponError(learnError(e, t));
    } finally {
      setCheckingCoupon(false);
    }
  }

  async function place() {
    if (!terms || !data) return;
    setPlacing(true);
    setError(null);
    try {
      const body = { payment_method_id: methodId, accept_terms: true } as const;
      const r = isBook
        ? await learnPlaceBookOrder(academy, slug, body)
        : await learnPlaceOrder(academy, slug, {
            ...body,
            ...(coupon !== null ? { coupon_code: coupon.code } : {}),
          });
      if (r.order.status === "PAID" && nothingToPay) {
        // The coupon covered it all, so the course is open already: it must be in their list
        // before the player asks.
        await refresh();
        router.push(ownedHref);
        return;
      }
      router.push(href(`/orders/${r.order.order_number}`));
    } catch (e) {
      // The course went off sale while this page was open, the account was removed, the site
      // lapsed: each is said in the site's language, with what to do next. A coupon that ran out
      // meanwhile is taken off, so the total on screen is again the one they would pay.
      if (learnErrorCode(e)?.startsWith("coupon_")) setCoupon(null);
      setError(learnError(e, t, t("checkout.failed")));
      setPlacing(false);
    }
  }

  const methods = data?.payment_methods ?? [];
  const nothingToPay = coupon !== null && coupon.total_minor === 0;
  /** Where "you already own this" goes: the player, or the book's downloads. */
  const ownedHref = href(isBook ? `/b/${slug}` : `/watch/${slug}`);

  return {
    isBook,
    /** Still finding out who this is, or waiting for them to sign in. */
    waitingForLearner: authLoading || (learner === null && !error),
    data,
    /** With no `data`, the page itself did not open; with it, placing the order was refused. */
    error,
    retry: () => {
      setError(null);
      load();
    },
    methods,
    methodId,
    setMethodId,
    terms,
    setTerms,
    placing,
    place,
    canPlace: !placing && terms && (methods.length > 0 || nothingToPay),
    /** No box where no coupon would work, nor beside an order already made at its own price. */
    takesCoupon: data?.takes_coupon === true && !data.open_order,
    couponText,
    setCouponText: (text: string) => {
      setCouponText(text);
      setCouponError(null);
    },
    coupon,
    couponError,
    checkingCoupon,
    applyCoupon,
    removeCoupon: () => {
      setCoupon(null);
      setCouponText("");
      setCouponError(null);
    },
    nothingToPay,
    /** Where the item lives on the site. */
    itemHref: href(isBook ? `/b/${slug}` : `/c/${slug}`),
    ownedHref,
  };
}

export type Checkout = ReturnType<typeof useCheckout>;

export const METHOD_ICON: Record<LearnPaymentMethodType, LucideIcon> = {
  INSTAPAY: Smartphone,
  VODAFONE_CASH: Wallet,
  BANK_TRANSFER: Landmark,
  OTHER: Building2,
};

/** The account's own name, or its kind in the site's language when the trainer gave it none. */
export function useMethodName(): (method: Pick<LearnPaymentMethod, "label" | "type">) => string {
  const t = useTranslations("learn");
  return (method) => method.label || t(`checkout.method.${method.type}`);
}

/** Puts `text` on the clipboard. `copied` is true for the two seconds the button says so. */
export function useCopyText(text: string | null): { copied: boolean; copy: () => Promise<void> } {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked — the number is on screen and selectable anyway */
    }
  };
  return { copied, copy };
}
