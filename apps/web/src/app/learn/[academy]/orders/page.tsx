"use client";

import { ArrowRight, Bell, Loader2, Receipt, ShoppingBag } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useLearn, useLearnHref } from "@/components/learn/context";
import { learnError } from "@/components/learn/learn-errors";
import { Container, CtaButton, PageHero } from "@/components/learn/sections";
import {
  LEARN_NOTIFICATIONS_READ_EVENT,
  learnMarkNotificationsRead,
  learnNotifications,
  learnOrders,
  type LearnNotification,
  type LearnOrder,
} from "@/lib/learn-api";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { OrderStatusPill } from "./status-pill";

/**
 * The learner's own purchase history (docs/lms/10 §3) — every order and where it currently stands.
 *
 * It is also where the academy's decisions are read (docs/lms/10 §5): the header's count on
 * "My orders" leads here, so this page lists what moved (a receipt received, an approval, a refusal
 * with its reason, a refund), each line leading to its order, and marks them read once shown. The
 * lines are written here from the notice's TYPE: the title the API stores is an English sentence.
 */
export default function MyOrdersPage() {
  const t = useTranslations("learn");
  const locale = useLocale();
  const href = useLearnHref();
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

  return (
    <>
      <PageHero title={t("orders.title")} subtitle={t("orders.subtitle")} />
      <Container className="py-10">
        {loadError && orders === null ? (
          <div className="mx-auto max-w-md py-16 text-center">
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
                  {notices.slice(0, NOTICES_SHOWN).map((n) => (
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

/** Enough to cover what moved since the last visit without turning the page into a log. */
const NOTICES_SHOWN = 5;

const UNFINISHED = ["AWAITING_PAYMENT", "UNDER_REVIEW", "REJECTED"] as const;

function isUnfinished(status: LearnOrder["status"]): status is (typeof UNFINISHED)[number] {
  return (UNFINISHED as readonly string[]).includes(status);
}

const KNOWN_NOTICES = [
  "RECEIPT_RECEIVED",
  "ORDER_APPROVED",
  "ORDER_REJECTED",
  "ORDER_REFUNDED",
] as const;

/** One decision, in the site's language, leading to the order it is about. */
function Notice({ notice }: { notice: LearnNotification }) {
  const t = useTranslations("learn");
  const locale = useLocale();
  const href = useLearnHref();

  const number = notice.data.order_number ?? "";
  const kind = (KNOWN_NOTICES as readonly string[]).includes(notice.type)
    ? (notice.type as (typeof KNOWN_NOTICES)[number])
    : "other";
  // The academy's reason for a refusal, in its own words. No other notice carries a body.
  const reason = kind === "ORDER_REJECTED" ? (notice.body ?? notice.data.reason ?? null) : null;
  const unread = notice.read_at === null;

  const body = (
    <>
      <span className="min-w-0 flex-1">
        <span className="block text-sm leading-relaxed">
          {t(`orders.notice.${kind}`, { number, item: notice.data.course_title ?? "" })}
        </span>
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

  return number === "" ? (
    <div className={classes}>{body}</div>
  ) : (
    <Link href={href(`/orders/${number}`)} className={cn(classes, "hover:border-primary/60 transition-colors")}>
      {body}
    </Link>
  );
}
