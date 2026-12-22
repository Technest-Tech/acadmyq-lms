"use client";

import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCircle2,
  Copy,
  Hourglass,
  Undo2,
  Wallet,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { useLearn, useLearnHref } from "@/components/learn/context";
import {
  LearnButton,
  LearnChip,
  LearnContainer,
  LearnEmpty,
  LearnSkeleton,
} from "@/components/learn/new/ui";
import { useCopyText } from "@/components/learn/use-checkout";
import type { LearnOrderStatus as LearnOrderStatusName, LearnPaymentMethod } from "@/lib/learn-api";
import { cn } from "@/lib/utils";

/** The pieces checkout, the orders and the library share. */

/**
 * The page belongs to a signed-in learner and nobody is signed in: say it and offer the way in. The
 * sign-in window is usually open over this already; it is what is left when they close it.
 */
export function LearnSignInFirst({ title }: { title: string }) {
  const t = useTranslations("learn");
  const { openAuth } = useLearn();
  const href = useLearnHref();
  return (
    <LearnContainer className="py-14 sm:py-20">
      <LearnEmpty title={title}>
        <LearnButton size="md" onClick={() => openAuth("login")}>
          {t("auth.signIn")}
        </LearnButton>
        <LearnButton kind="quiet" size="md" href={href("/courses")}>
          {t("catalog.browse")}
        </LearnButton>
      </LearnEmpty>
    </LearnContainer>
  );
}

/** Holds the place of a page that is one column of blocks; `bare` inside a page that has begun. */
export function LearnPageSkeleton({ bare = false }: { bare?: boolean }) {
  const t = useTranslations("learn");
  const body = (
    <div role="status" className="space-y-5">
      <span className="sr-only">{t("catalog.loading")}</span>
      <LearnSkeleton className="h-10 w-3/5 max-w-sm" />
      <LearnSkeleton className="h-24 w-full" />
      <LearnSkeleton className="h-56 w-full" />
    </div>
  );
  return bare ? body : <LearnContainer className="py-10 sm:py-14">{body}</LearnContainer>;
}

/**
 * The account the money goes to. The number is the point of it, so it is large, reads left to right,
 * is never cut short, and copies with one press.
 */
export function LearnAccount({
  method,
  className,
}: {
  method: LearnPaymentMethod;
  className?: string;
}) {
  const t = useTranslations("learn");
  const { copied, copy } = useCopyText(method.account_number);

  return (
    <div className={cn("bg-learn-tint rounded-learn-control p-4", className)}>
      {method.account_number && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <bdi
            dir="ltr"
            className="font-learn min-w-0 text-lg leading-snug font-bold break-all select-all sm:text-xl"
          >
            {method.account_number}
          </bdi>
          <LearnButton
            kind="outline"
            size="md"
            icon={copied ? Check : Copy}
            onClick={() => void copy()}
          >
            <span aria-live="polite">{t(copied ? "checkout.copied" : "checkout.copy")}</span>
          </LearnButton>
        </div>
      )}
      {(method.account_name || method.bank_name) && (
        <dl
          className={cn(
            "flex flex-wrap gap-x-8 gap-y-2 text-[0.9375rem]",
            method.account_number && "mt-3",
          )}
        >
          {method.account_name && (
            <Detail label={t("checkout.accountName")}>{method.account_name}</Detail>
          )}
          {method.bank_name && <Detail label={t("new.bank")}>{method.bank_name}</Detail>}
        </dl>
      )}
      {method.instructions && (
        <p
          dir="auto"
          className="mt-3 text-[0.9375rem] leading-relaxed break-words whitespace-pre-line first:mt-0"
        >
          {method.instructions}
        </p>
      )}
    </div>
  );
}

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-learn-muted text-sm">{label}</dt>
      <dd dir="auto" className="font-bold break-words">
        {children}
      </dd>
    </div>
  );
}

/** "Back to the course", above a page's title: a text link with a 40px target. */
export function LearnBackLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      className="learn-focus text-learn-muted hover:text-learn-accent inline-flex min-h-10 max-w-full items-center gap-2 rounded text-[0.9375rem] font-bold transition-colors"
    >
      <ArrowLeft className="size-[1.125rem] shrink-0 rtl:rotate-180" aria-hidden />
      <span className="min-w-0">{children}</span>
    </Link>
  );
}

/** How an order's status looks, in one place, so the same state is never drawn two ways. */
export const ORDER_LOOK: Record<
  LearnOrderStatusName,
  { tone: "accent" | "neutral" | "ok" | "bad"; Icon: LucideIcon }
> = {
  AWAITING_PAYMENT: { tone: "accent", Icon: Wallet },
  UNDER_REVIEW: { tone: "neutral", Icon: Hourglass },
  PAID: { tone: "ok", Icon: CheckCircle2 },
  REJECTED: { tone: "bad", Icon: AlertCircle },
  CANCELLED: { tone: "neutral", Icon: XCircle },
  REFUNDED: { tone: "neutral", Icon: Undo2 },
};

export function LearnOrderStatus({
  status,
  className,
}: {
  status: LearnOrderStatusName;
  className?: string;
}) {
  const t = useTranslations("learn");
  const { tone, Icon } = ORDER_LOOK[status];
  return (
    <LearnChip tone={tone} icon={Icon} className={className}>
      {t(`orders.status.${status}`)}
    </LearnChip>
  );
}
