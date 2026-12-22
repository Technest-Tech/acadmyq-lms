"use client";

import { ArrowRight, Bell, Loader2, Receipt, ShoppingBag } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useLearn, useLearnHref, useLearnLook } from "@/components/learn/context";
import { LearnOrders } from "@/components/learn/new/orders";
import { Container, CtaButton, PageHero } from "@/components/learn/sections";
import { isUnfinished, useMyOrders, useOrderNotice } from "@/components/learn/use-orders";
import type { LearnNotification } from "@/lib/learn-api";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { OrderStatusPill } from "./status-pill";

/**
 * The learner's own purchase history (docs/lms/10 §3) — every order and where it currently stands.
 *
 * It is also where the academy's decisions are read (docs/lms/10 §5): the header's count on
 * "My orders" leads here, so this page lists what moved (a receipt received, an approval, a refusal
 * with its reason, a refund), each line leading to its order, and marks them read once shown. The
 * lines are written from the notice's TYPE: the title the API stores is an English sentence.
 *
 * What is loaded and marked read is `useMyOrders`; this file is the classic drawing of it,
 * components/learn/new/orders.tsx the course platform's.
 */
export default function MyOrdersPage() {
  return useLearnLook() === "new" ? <LearnOrders /> : <ClassicOrders />;
}

function ClassicOrders() {
  const t = useTranslations("learn");
  const locale = useLocale();
  const href = useLearnHref();
  const { learner } = useLearn();
  const { orders, notices, loadError, retry } = useMyOrders();

  return (
    <>
      <PageHero title={t("orders.title")} subtitle={t("orders.subtitle")} />
      <Container className="py-10">
        {loadError && orders === null ? (
          <div className="mx-auto max-w-md py-16 text-center">
            <p className="text-destructive text-sm">{loadError}</p>
            <CtaButton variant="outline" className="mt-6" onClick={retry}>
              {t("orders.retry")}
            </CtaButton>
          </div>
        ) : learner === null || orders === null ? (
          <div className="py-16 text-center">
            <Loader2 className="text-muted-foreground mx-auto size-6 animate-spin" />
          </div>
        ) : orders.length === 0 ? (
          <div className="mx-auto max-w-md py-16 text-center">
            <ShoppingBag className="text-muted-foreground/40 mx-auto size-12" aria-hidden />
            <h2 className="mt-4 text-lg font-bold">{t("orders.empty")}</h2>
            <p className="text-muted-foreground mt-2 text-sm">{t("orders.emptyHint")}</p>
            <CtaButton className="mt-6" href={href("/courses")}>
              {t("orders.browse")}
            </CtaButton>
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-8">
            {notices.length > 0 && (
              <section aria-labelledby="order-notices">
                <h2 id="order-notices" className="flex items-center gap-2 text-sm font-bold">
                  <Bell className="size-4" aria-hidden />
                  {t("orders.noticesTitle")}
                </h2>
                <ul className="mt-3 space-y-2">
                  {notices.map((n) => (
                    <li key={n.id}>
                      <Notice notice={n} />
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <ul className="space-y-3">
              {orders.map((o) => (
                <li key={o.id}>
                  <Link
                    href={href(`/orders/${o.order_number}`)}
                    className="bg-card hover:border-primary/40 flex items-center gap-3 rounded-xl border p-4 transition-colors sm:gap-4"
                  >
                    <span className="bg-muted hidden size-11 shrink-0 items-center justify-center rounded-xl sm:flex">
                      <Receipt className="size-5" aria-hidden />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-semibold">{o.course_title}</span>
                      <span className="text-muted-foreground block font-mono text-xs break-all">
                        {o.order_number}
                      </span>
                      {isUnfinished(o.status) && (
                        <span className="mt-1 block text-xs font-medium">
                          {t(`orders.hint.${o.status}`)}
                        </span>
                      )}
                    </span>
                    {/* The amount is never hidden and never cut: on a phone it sits over the status. */}
                    <span className="flex shrink-0 flex-col items-end gap-1.5">
                      <span className="font-bold whitespace-nowrap tabular-nums">
                        {formatMoney({ amount: o.price_minor, currency: o.currency }, locale)}
                      </span>
                      <OrderStatusPill status={o.status} />
                    </span>
                    <ArrowRight
                      className="text-muted-foreground size-4 shrink-0 rtl:rotate-180"
                      aria-hidden
                    />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Container>
    </>
  );
}

/** One decision, in the site's language, leading to the order it is about. */
function Notice({ notice }: { notice: LearnNotification }) {
  const t = useTranslations("learn");
  const locale = useLocale();
  const { text, reason, unread, href } = useOrderNotice(notice);

  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-sm leading-relaxed">{text}</span>
        {reason && (
          <span className="text-muted-foreground mt-1 block text-xs break-words whitespace-pre-line">
            {reason}
          </span>
        )}
        {notice.created_at && (
          <span className="text-muted-foreground mt-1 block text-xs">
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
        <span className="bg-primary text-primary-foreground shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold">
          {t("orders.noticeNew")}
        </span>
      )}
    </>
  );

  const classes = cn(
    "flex items-start gap-3 rounded-xl border p-3",
    unread ? "border-primary/40 bg-[var(--brand-soft)]" : "bg-card",
  );

  return href === null ? (
    <div className={classes}>{body}</div>
  ) : (
    <Link href={href} className={cn(classes, "hover:border-primary/60 transition-colors")}>
      {body}
    </Link>
  );
}
