"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useLearn, useLearnHref } from "@/components/learn/context";
import { learnError } from "@/components/learn/learn-errors";
import {
  LEARN_NOTIFICATIONS_READ_EVENT,
  learnMarkNotificationsRead,
  learnNotifications,
  learnOrders,
  type LearnNotification,
  type LearnOrder,
} from "@/lib/learn-api";

/** "My orders" (docs/lms/10 §3), for both looks: the orders, and what the academy decided on them. */
export function useMyOrders() {
  const t = useTranslations("learn");
  const { academy, learner, loading, openAuth } = useLearn();

  const [orders, setOrders] = useState<LearnOrder[] | null>(null);
  const [notices, setNotices] = useState<LearnNotification[]>([]);
  /** The list could not be read. Not the same as having no orders, and never shown as that. */
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadToken, setReloadToken] = useState(0);

  useEffect(() => {
    if (!loading && learner === null) openAuth("login");
  }, [loading, learner, openAuth]);

  useEffect(() => {
    if (learner === null) return;
    learnOrders(academy)
      .then((r) => {
        setOrders(r.orders);
        setLoadError(null);
      })
      .catch((e) => setLoadError(learnError(e, t)));
  }, [academy, learner, reloadToken, t]);

  useEffect(() => {
    if (learner === null) return;
    learnNotifications(academy)
      .then((r) => {
        setNotices(r.notifications);
        if (r.unread === 0) return;
        // They are on the page now. What was new stays marked as new until the next visit; the
        // header's count is told to clear at once.
        learnMarkNotificationsRead(academy)
          .then(() => window.dispatchEvent(new Event(LEARN_NOTIFICATIONS_READ_EVENT)))
          .catch(() => undefined);
      })
      // The orders below still say where everything stands; the updates are a convenience.
      .catch(() => undefined);
  }, [academy, learner, reloadToken]);

  return {
    orders,
    /** What moved lately, newest first, no more than fits above a list. */
    notices: notices.slice(0, NOTICES_SHOWN),
    loadError,
    retry: () => {
      setLoadError(null);
      setReloadToken((n) => n + 1);
    },
  };
}

/** Enough to cover what moved since the last visit without turning the page into a log. */
const NOTICES_SHOWN = 5;

const UNFINISHED = ["AWAITING_PAYMENT", "UNDER_REVIEW", "REJECTED"] as const;

/** Something is still waited for on this order, from the learner or from the academy. */
export function isUnfinished(status: LearnOrder["status"]): status is (typeof UNFINISHED)[number] {
  return (UNFINISHED as readonly string[]).includes(status);
}

const KNOWN_NOTICES = [
  "RECEIPT_RECEIVED",
  "ORDER_APPROVED",
  "ORDER_REJECTED",
  "ORDER_REFUNDED",
] as const;

/** One decision, in the site's language: the line is written from the notice's TYPE. */
export function useOrderNotice(notice: LearnNotification) {
  const t = useTranslations("learn");
  const href = useLearnHref();

  const number = notice.data.order_number ?? "";
  const kind = (KNOWN_NOTICES as readonly string[]).includes(notice.type)
    ? (notice.type as (typeof KNOWN_NOTICES)[number])
    : "other";

  return {
    text: t(`orders.notice.${kind}`, { number, item: notice.data.course_title ?? "" }),
    // The academy's reason for a refusal, in its own words. No other notice carries a body.
    reason: kind === "ORDER_REJECTED" ? (notice.body ?? notice.data.reason ?? null) : null,
    unread: notice.read_at === null,
    /** The order it is about, or null when the notice does not say. */
    href: number === "" ? null : href(`/orders/${number}`),
  };
}
