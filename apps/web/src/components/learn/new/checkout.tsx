"use client";

import { Download, Play } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { useLearn, useLearnHref } from "@/components/learn/context";
import { CourseCover } from "@/components/learn/new/art";
import {
  LearnAccount,
  LearnBackLink,
  LearnPageSkeleton,
  LearnSignInFirst,
} from "@/components/learn/new/pay";
import { LearnButton, LearnContainer, LearnEmpty, LearnNote } from "@/components/learn/new/ui";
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
        <div role="alert">
          <LearnEmpty title={error}>
            <LearnButton kind="outline" size="md" onClick={checkout.retry}>
              {t("new.retry")}
            </LearnButton>
            <LearnButton kind="quiet" size="md" href={itemHref}>
              {t(isBook ? "orders.backToBook" : "orders.backToCourse")}
            </LearnButton>
          </LearnEmpty>
        </div>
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
        <Summary data={data} isBook={isBook} />
        <div className="min-w-0 lg:col-start-1 lg:row-start-1">
          {data.open_order ? <Resume data={data} /> : <Form checkout={checkout} />}
        </div>
      </div>
    </LearnContainer>
  );
}

// ── what is being bought ──────────────────────────────────────────────────────

function Summary({ data, isBook }: { data: LearnCheckout; isBook: boolean }) {
  const t = useTranslations("learn");
  const { siteName } = useLearn();
  const price = useCoursePrice();
  const { course, buyer, open_order: open } = data;
  // An order already open keeps the price it was made at.
  const total = {
    price_minor: open?.price_minor ?? course.price_minor,
    currency: open?.currency ?? data.currency ?? "EGP",
  };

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

      <div className="border-learn-rule mt-4 flex flex-wrap items-baseline justify-between gap-x-4 border-t pt-4 lg:mt-5 lg:pt-5">
        <span className="font-bold">{t("checkout.total")}</span>
        <bdi className="font-learn text-2xl font-bold whitespace-nowrap">{price(total)}</bdi>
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
  const { isBook, methods, methodId, terms, error } = checkout;

  if (methods.length === 0) {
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
          {t("checkout.placeOrder")}
        </LearnButton>
        <p className="text-learn-muted mt-3 text-[0.9375rem] leading-relaxed">
          {t("checkout.placeHint")}
        </p>
      </div>
    </form>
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
