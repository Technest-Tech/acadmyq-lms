"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useLearn, useLearnHref } from "@/components/learn/context";
import { LearnOrderStatus, LearnPageSkeleton, LearnSignInFirst } from "@/components/learn/new/pay";
import {
  LearnButton,
  LearnChip,
  LearnContainer,
  LearnEmpty,
  LearnFailed,
  LearnPageHeader,
} from "@/components/learn/new/ui";
import { useCoursePrice } from "@/components/learn/storefront";
import { isUnfinished, useMyOrders, useOrderNotice } from "@/components/learn/use-orders";
import type { LearnNotification, LearnOrder } from "@/lib/learn-api";
import { cn } from "@/lib/utils";

/** "My orders" in the new look: what the academy decided lately, then every order. */
export function LearnOrders() {
  const t = useTranslations("learn");
  const href = useLearnHref();
  const { learner, loading } = useLearn();
  const { orders, notices, loadError, retry } = useMyOrders();

  if (learner === null && !loading) return <LearnSignInFirst title={t("new.orders.signIn")} />;

  return (
    <>
      <LearnPageHeader title={t("orders.title")} hint={t("new.orders.subtitle")} />
      {orders === null && !loadError ? (
        <LearnPageSkeleton />
      ) : (
        <LearnContainer className="py-10 sm:py-14">
          {orders === null ? (
            <LearnFailed message={loadError ?? undefined} onRetry={retry} />
          ) : orders.length === 0 ? (
            <LearnEmpty title={t("orders.empty")} hint={t("new.orders.emptyHint")}>
              <LearnButton href={href("/courses")}>{t("orders.browse")}</LearnButton>
            </LearnEmpty>
          ) : (
            <div className="max-w-4xl space-y-12">
              {notices.length > 0 && (
                <section aria-labelledby="order-notices">
                  <h2 id="order-notices" className="mb-3 text-xl leading-[1.5] font-bold">
                    {t("orders.noticesTitle")}
                  </h2>
                  <ul className="border-learn-rule divide-learn-rule divide-y border-y">
                    {notices.map((notice) => (
                      <li key={notice.id}>
                        <Notice notice={notice} />
                      </li>
                    ))}
                  </ul>
                </section>
              )}
              <ul className="space-y-3">
                {orders.map((order) => (
                  <li key={order.id}>
                    <OrderRow order={order} />
                  </li>
                ))}
              </ul>
            </div>
          )}
        </LearnContainer>
      )}
    </>
  );
}

/** One order: the whole row opens it. On a phone the amount and the status take their own line. */
function OrderRow({ order }: { order: LearnOrder }) {
  const t = useTranslations("learn");
  const href = useLearnHref();
  const price = useCoursePrice();

  return (
    <Link
      href={href(`/orders/${order.order_number}`)}
      className="learn-focus border-learn-rule hover:border-learn-accent rounded-learn group flex items-center gap-4 border p-4 transition-colors sm:p-5"
    >
      <span className="flex min-w-0 flex-1 flex-col gap-x-6 gap-y-3 sm:flex-row sm:items-center sm:justify-between">
        <span className="min-w-0">
          <span dir="auto" className="block leading-[1.6] font-bold break-words sm:text-lg">
            {order.course_title}
          </span>
          <bdi className="text-learn-muted block text-sm break-all">{order.order_number}</bdi>
          {isUnfinished(order.status) && (
            <span className="mt-1 block text-[0.9375rem] leading-relaxed">
              {t(`orders.hint.${order.status}`)}
            </span>
          )}
        </span>
        <span className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 sm:flex-col sm:items-end">
          <bdi className="font-learn text-lg font-bold whitespace-nowrap">{price(order)}</bdi>
          <LearnOrderStatus status={order.status} />
        </span>
      </span>
      <ChevronRight
        className="text-learn-muted group-hover:text-learn-accent size-5 shrink-0 transition-colors rtl:rotate-180"
        aria-hidden
      />
    </Link>
  );
}

function Notice({ notice }: { notice: LearnNotification }) {
  const t = useTranslations("learn");
  const locale = useLocale();
  const { text, reason, unread, href } = useOrderNotice(notice);

  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className={cn("block leading-[1.75] break-words", unread && "font-bold")}>
          {text}
        </span>
        {reason && (
          <span
            dir="auto"
            className="text-learn-muted mt-1 block text-[0.9375rem] break-words whitespace-pre-line"
          >
            {reason}
          </span>
        )}
        {notice.created_at && (
          <span className="text-learn-muted mt-1 block text-sm">
            {new Date(notice.created_at).toLocaleString(locale, {
              day: "2-digit",
              month: "short",
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
        )}
      </span>
      {unread && (
        <LearnChip tone="accent" className="mt-0.5 shrink-0">
          {t("orders.noticeNew")}
        </LearnChip>
      )}
    </>
  );

  return href === null ? (
    <div className="flex items-start gap-4 py-4">{body}</div>
  ) : (
    <Link
      href={href}
      className="learn-focus hover:bg-learn-sunken -mx-3 flex items-start gap-4 rounded-lg px-3 py-4 transition-colors"
    >
      {body}
    </Link>
  );
}
