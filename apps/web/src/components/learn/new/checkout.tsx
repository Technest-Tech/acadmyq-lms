"use client";

import { Download, Play, X } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { useLearn, useLearnHref } from "@/components/learn/context";
import { CourseCover } from "@/components/learn/new/art";
import {
  LearnAccount,
  LearnBackLink,
  LearnPageSkeleton,
  LearnSignInFirst,
} from "@/components/learn/new/pay";
import {
  LearnButton,
  LearnContainer,
  LearnEmpty,
  LearnFailed,
  LearnNote,
  learnFieldClass,
} from "@/components/learn/new/ui";
import { useCoursePrice } from "@/components/learn/storefront";
import {
  METHOD_ICON,
  useCheckout,
  useMethodName,
  type Checkout,
} from "@/components/learn/use-checkout";
import type { LearnCheckout, LearnPaymentMethod } from "@/lib/learn-api";
import { formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";

/**
 * Checkout in the new look, for a course and for a book: what is being bought and what it costs,
 * then the account to send the money to, the terms, and one button. What happens is decided in
 * ../use-checkout.ts. The receipt is sent from the order's own page, once there is an order.
 *
 * On a phone the summary comes first; from the laptop up it stands beside the form.
 */
export function LearnCheckoutPage({ kind }: { kind: "course" | "book" }) {
  const t = useTranslations("learn");
  const { loading } = useLearn();
  const checkout = useCheckout(kind);
  const { data, isBook, error, itemHref, ownedHref } = checkout;

  if (checkout.waitingForLearner) {
    return loading ? <LearnPageSkeleton /> : <LearnSignInFirst title={t("new.checkout.signIn")} />;
  }
  if (data === null) {
    if (error === null) return <LearnPageSkeleton />;
    return (
      <LearnContainer className="py-14 sm:py-20">
        <LearnFailed message={error} onRetry={checkout.retry}>
          <LearnButton kind="quiet" size="md" href={itemHref}>
            {t(isBook ? "orders.backToBook" : "orders.backToCourse")}
          </LearnButton>
        </LearnFailed>
      </LearnContainer>
    );
  }

  // Already theirs: on to the player or the download, never sold twice.
  if (data.already_enrolled) {
    return (
      <LearnContainer className="py-14 sm:py-20">
        <LearnEmpty
          title={t(isBook ? "books.youOwnIt" : "checkout.alreadyOwned")}
          hint={data.course.title}
        >
          <LearnButton href={ownedHref} icon={isBook ? Download : Play}>
            {t(isBook ? "books.download" : "course.continue")}
          </LearnButton>
        </LearnEmpty>
      </LearnContainer>
    );
  }

  return (
    <LearnContainer className="pt-5 pb-14 sm:pt-7 sm:pb-20">
      <LearnBackLink href={itemHref}>
        {t(isBook ? "new.checkout.backToBook" : "new.checkout.backToCourse")}
      </LearnBackLink>
      <h1 className="mt-2 mb-6 text-[1.75rem] leading-[1.4] font-bold sm:mb-8 sm:text-[2.25rem]">
        {t("checkout.title")}
      </h1>

      <div className="grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,1.7fr)_minmax(19rem,1fr)] lg:gap-14">
        <Summary checkout={checkout} data={data} />
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          {data.open_order ? <Resume data={data} /> : <Form checkout={checkout} />}
        </div>
      </div>
    </LearnContainer>
  );
}

// ── what is being bought ──────────────────────────────────────────────────────

function Summary({ checkout, data }: { checkout: Checkout; data: LearnCheckout }) {
  const t = useTranslations("learn");
  const { siteName } = useLearn();
  const price = useCoursePrice();
  const { isBook, coupon, takesCoupon } = checkout;
  const { course, buyer, open_order: open } = data;
  const currency = open?.currency ?? data.currency ?? "EGP";
  const money = (minor: number) => price({ price_minor: minor, currency });
  // An order already open keeps the price it was made at, coupon and all.
  const cut = open
    ? { list: open.list_price_minor ?? open.price_minor, off: open.discount_minor ?? 0 }
    : { list: coupon?.list_price_minor ?? course.price_minor, off: coupon?.discount_minor ?? 0 };
  const total = open?.price_minor ?? coupon?.total_minor ?? course.price_minor;

  return (
    <aside
      aria-label={t("new.checkout.summary")}
      className="bg-learn-sunken rounded-learn min-w-0 p-4 sm:p-5 lg:sticky lg:top-26 lg:col-start-2 lg:row-start-1 lg:p-6"
    >
      <div className="flex items-start gap-4 lg:block">
        <div
          className={cn(
            "relative shrink-0 overflow-hidden rounded-xl",
            isBook
              ? "aspect-[3/4] w-20 lg:mx-auto lg:mb-5 lg:w-44"
              : "aspect-[16/10] w-28 lg:mb-5 lg:w-full",
          )}
        >
          <CourseCover course={course} eager />
        </div>
        <div className="min-w-0">
          <h2 dir="auto" className="leading-[1.55] font-bold break-words sm:text-lg lg:text-xl">
            {course.title}
          </h2>
          <p dir="auto" className="text-learn-muted mt-1 text-[0.9375rem] break-words">
            {siteName}
          </p>
        </div>
      </div>

      <div className="border-learn-rule mt-4 space-y-2 border-t pt-4 lg:mt-5 lg:pt-5">
        {takesCoupon && <Coupon checkout={checkout} />}
        {cut.off > 0 && (
          <>
            <Amount label={t("coupon.priceBefore")}>{money(cut.list)}</Amount>
            <Amount label={t("coupon.discount")} className="text-learn-ok">
              {`\u2212${money(cut.off)}`}
            </Amount>
          </>
        )}
        <div className="flex flex-wrap items-baseline justify-between gap-x-4" aria-live="polite">
          <span className="font-bold">{t("checkout.total")}</span>
          <bdi className="font-learn text-2xl font-bold whitespace-nowrap">{money(total)}</bdi>
        </div>
      </div>

      {buyer && (
        <div className="text-learn-muted border-learn-rule mt-4 border-t pt-4 text-sm leading-relaxed">
          <p>{t("new.checkout.buyer")}</p>
          <p dir="auto" className="text-learn-ink font-bold break-words">
            {buyer.full_name}
          </p>
          <p dir="auto" className="break-all">
            {buyer.email}
          </p>
        </div>
      )}
    </aside>
  );
}

function Amount({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <p className={cn("flex flex-wrap items-baseline justify-between gap-x-4", className)}>
      <span>{label}</span>
      <bdi className="font-learn font-bold whitespace-nowrap">{children}</bdi>
    </p>
  );
}

/** The box for a coupon, and then the coupon itself, with a way to take it off again. */
function Coupon({ checkout }: { checkout: Checkout }) {
  const t = useTranslations("learn");
  const id = useId();
  const { coupon, couponText, couponError } = checkout;

  if (coupon !== null) {
    return (
      <div className="flex items-center justify-between gap-3 pb-1">
        <p className="min-w-0">
          {t("coupon.label")}{" "}
          <bdi className="font-bold break-all" data-testid="coupon-applied">
            {coupon.code}
          </bdi>
        </p>
        <LearnButton
          kind="quiet"
          size="md"
          icon={X}
          className="-me-2 shrink-0"
          disabled={checkout.placing}
          onClick={checkout.removeCoupon}
        >
          {t("coupon.remove")}
        </LearnButton>
      </div>
    );
  }

  return (
    <form
      className="pb-2"
      onSubmit={(e) => {
        e.preventDefault();
        void checkout.applyCoupon();
      }}
    >
      <label htmlFor={id} className="mb-2 block font-bold">
        {t("coupon.label")}
      </label>
      <div className="flex gap-2">
        <input
          id={id}
          value={couponText}
          onChange={(e) => checkout.setCouponText(e.target.value)}
          maxLength={40}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          dir="auto"
          aria-invalid={couponError !== null}
          aria-describedby={couponError === null ? undefined : `${id}-error`}
          className={cn(
            learnFieldClass,
            "h-12 min-w-0 flex-1",
            couponError !== null && "border-learn-bad",
          )}
        />
        <LearnButton
          type="submit"
          kind="outline"
          size="md"
          className="h-12 shrink-0"
          loading={checkout.checkingCoupon}
          disabled={couponText.trim() === ""}
        >
          {t("coupon.apply")}
        </LearnButton>
      </div>
      {couponError !== null && (
        <p id={`${id}-error`} role="alert" className="text-learn-bad mt-2 text-[0.9375rem]">
          {couponError}
        </p>
      )}
    </form>
  );
}

/** The order is already there: one purchase is one order, so the way on is that order. */
function Resume({ data }: { data: LearnCheckout }) {
  const t = useTranslations("learn");
  const href = useLearnHref();
  const open = data.open_order;
  if (!open) return null;

  return (
    <div className="border-learn-rule rounded-learn border p-5 sm:p-7">
      <h2 className="text-xl leading-[1.5] font-bold">
        {t(open.status === "REJECTED" ? "checkout.resumeRejected" : "checkout.resume", {
          number: open.order_number,
        })}
      </h2>
      <LearnButton href={href(`/orders/${open.order_number}`)} arrow className="mt-5 max-sm:w-full">
        {t("checkout.resumeCta")}
      </LearnButton>
    </div>
  );
}

// ── the account, the terms, the button ────────────────────────────────────────

function Form({ checkout }: { checkout: Checkout }) {
  const t = useTranslations("learn");
  const href = useLearnHref();
  const { isBook, methods, terms, error, nothingToPay } = checkout;

  if (methods.length === 0 && !nothingToPay) {
    return (
      <LearnEmpty title={t(isBook ? "books.notSold" : "checkout.noMethods")}>
        <LearnButton kind="outline" size="md" href={href("/contact")}>
          {t("nav.contact")}
        </LearnButton>
      </LearnEmpty>
    );
  }

  return (
    <form
      className="space-y-9"
      onSubmit={(e) => {
        e.preventDefault();
        void checkout.place();
      }}
    >
      {nothingToPay ? (
        <LearnNote tone="ok">{t("coupon.nothingToPay")}</LearnNote>
      ) : (
        <Transfer checkout={checkout} />
      )}

      <div>
        {/* Consent is recorded on the order, not assumed (docs/lms/10 §3). */}
        <label className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
          <input
            type="checkbox"
            checked={terms}
            onChange={(e) => checkout.setTerms(e.target.checked)}
            className="learn-focus accent-learn-accent mt-1 size-5 shrink-0"
          />
          <span className="leading-[1.75]">
            {t.rich("checkout.terms", {
              terms: (chunks) => <Policy href={href("/legal/terms")}>{chunks}</Policy>,
              refund: (chunks) => <Policy href={href("/legal/refund")}>{chunks}</Policy>,
            })}
          </span>
        </label>

        {error && (
          <LearnNote tone="bad" className="mt-3">
            {error}
          </LearnNote>
        )}

        <LearnButton
          type="submit"
          loading={checkout.placing}
          disabled={!checkout.canPlace}
          className="mt-4 w-full sm:w-auto sm:min-w-64"
        >
          {t(nothingToPay ? "coupon.open" : "checkout.placeOrder")}
        </LearnButton>
        {!nothingToPay && (
          <p className="text-learn-muted mt-3 text-[0.9375rem] leading-relaxed">
            {t("checkout.placeHint")}
          </p>
        )}
      </div>
    </form>
  );
}

/** Where the money goes, and what happens after it is sent. */
function Transfer({ checkout }: { checkout: Checkout }) {
  const t = useTranslations("learn");
  const { isBook, methods, methodId } = checkout;

  return (
    <>
      <fieldset className="min-w-0">
        <legend className="font-learn mb-4 text-xl leading-[1.5] font-bold">
          {t("checkout.chooseMethod")}
        </legend>
        <div className="border-learn-rule rounded-learn divide-learn-rule divide-y overflow-hidden border">
          {methods.map((method) => (
            <Method
              key={method.id}
              method={method}
              selected={methodId === method.id}
              onSelect={() => checkout.setMethodId(method.id)}
            />
          ))}
        </div>
      </fieldset>

      <section>
        <h2 className="mb-3 text-xl leading-[1.5] font-bold">{t("new.checkout.next")}</h2>
        <Steps>
          {[
            t("checkout.step1"),
            t("checkout.step2"),
            t(isBook ? "new.checkout.step3Book" : "checkout.step3"),
          ]}
        </Steps>
      </section>
    </>
  );
}

function Policy({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link
      href={href}
      // The form keeps what was picked: the policy opens beside it.
      target="_blank"
      className="learn-focus text-learn-accent rounded font-bold underline underline-offset-4"
    >
      {children}
    </Link>
  );
}

function Steps({ children }: { children: string[] }) {
  const locale = useLocale();
  return (
    <ol className="space-y-3">
      {children.map((step, i) => (
        <li key={step} className="flex items-start gap-3 leading-[1.75]">
          <span
            aria-hidden
            className="bg-learn-tint-strong text-learn-accent font-learn flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-bold"
          >
            {formatNumber(i + 1, locale)}
          </span>
          <span className="min-w-0">{step}</span>
        </li>
      ))}
    </ol>
  );
}

/** One receiving account. The whole row picks it; its details open under the picked one. */
function Method({
  method,
  selected,
  onSelect,
}: {
  method: LearnPaymentMethod;
  selected: boolean;
  onSelect: () => void;
}) {
  const t = useTranslations("learn");
  const name = useMethodName()(method);
  const Icon = METHOD_ICON[method.type];
  const kind = t(`checkout.method.${method.type}`);

  return (
    <div className="p-1.5">
      <label
        className={cn(
          "rounded-learn-control flex min-h-14 cursor-pointer items-center gap-4 px-3 py-3 transition-colors sm:px-4",
          !selected && "hover:bg-learn-sunken",
        )}
      >
        <Icon className="text-learn-accent size-6 shrink-0" aria-hidden />
        <span className="min-w-0 flex-1">
          <span dir="auto" className="block font-bold break-words">
            {name}
          </span>
          {kind !== name && <span className="text-learn-muted block text-sm">{kind}</span>}
        </span>
        <input
          type="radio"
          name="payment-method"
          checked={selected}
          onChange={onSelect}
          className="learn-focus accent-learn-accent size-5 shrink-0"
        />
      </label>
      {selected && <LearnAccount method={method} className="learn-reveal mx-1.5 mt-1 mb-1.5" />}
    </div>
  );
}
