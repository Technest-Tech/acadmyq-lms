"use client";

import { FileCheck2, Paperclip, Play, RefreshCw, Upload } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { receiptState } from "@/components/courses/order-actions";
import { useLearn, useLearnHref } from "@/components/learn/context";
import { RECEIPT_ACCEPT, RECEIPT_MAX_MB } from "@/components/learn/learn-errors";
import { CourseCover } from "@/components/learn/new/art";
import {
  LearnAccount,
  LearnBackLink,
  LearnOrderStatus,
  LearnPageSkeleton,
  LearnSignInFirst,
  ORDER_LOOK,
} from "@/components/learn/new/pay";
import {
  LearnButton,
  LearnChip,
  LearnContainer,
  LearnEmpty,
  LearnFailed,
  LearnNote,
  learnFieldClass,
} from "@/components/learn/new/ui";
import { useCoursePrice } from "@/components/learn/storefront";
import { useMethodName } from "@/components/learn/use-checkout";
import { orderTime, useOrder, useReceiptForm, type OrderView } from "@/components/learn/use-order";
import { cn } from "@/lib/utils";

/**
 * One order in the new look. It answers, from the top: what happened, whose turn it is, and the one
 * thing to do now; then the account and the receipt box when they are what is needed; the facts of
 * the order stand beside it. Every sentence and every rule comes from ../use-order.ts.
 */
export function LearnOrderPage() {
  const t = useTranslations("learn");
  const href = useLearnHref();
  const { learner, loading } = useLearn();
  const { missing, loadError, retry, view } = useOrder();

  if (missing) {
    return (
      <LearnContainer className="py-14 sm:py-20">
        <LearnEmpty title={t("orders.notFound")}>
          <LearnButton kind="outline" size="md" href={href("/orders")}>
            {t("orders.title")}
          </LearnButton>
        </LearnEmpty>
      </LearnContainer>
    );
  }
  if (view === null) {
    if (learner === null && !loading) return <LearnSignInFirst title={t("new.orders.signIn")} />;
    if (!loadError) return <LearnPageSkeleton />;
    return (
      <LearnContainer className="py-14 sm:py-20">
        <LearnFailed message={loadError} onRetry={retry} />
      </LearnContainer>
    );
  }

  return (
    <LearnContainer className="pt-5 pb-14 sm:pt-7 sm:pb-20">
      <LearnBackLink href={href("/orders")}>{t("orders.allOrders")}</LearnBackLink>
      <div className="mt-3 grid grid-cols-1 items-start gap-8 lg:grid-cols-[minmax(0,1.7fr)_minmax(19rem,1fr)] lg:gap-14">
        <div className="min-w-0 space-y-9">
          <Standing view={view} />
          {view.showUpload && <ReceiptForm view={view} />}
          {view.canReplaceReceipt && (
            <LearnButton kind="quiet" size="md" className="-ms-4.5" onClick={view.replaceReceipt}>
              {t("orders.otherReceipt")}
            </LearnButton>
          )}
          {view.error && <LearnNote tone="bad">{view.error}</LearnNote>}
        </div>

        <aside
          aria-label={t("new.orders.summary")}
          className="min-w-0 space-y-6 lg:sticky lg:top-26"
        >
          <Facts view={view} />
          {view.receipts.length > 0 && <Receipts view={view} />}
          <Cancel view={view} />
        </aside>
      </div>
    </LearnContainer>
  );
}

// ── where it stands ───────────────────────────────────────────────────────────

const GROUND = {
  accent: "bg-learn-tint",
  neutral: "bg-learn-sunken",
  ok: "bg-learn-ok-tint",
  bad: "bg-learn-bad-tint",
} as const;

const INK = {
  accent: "text-learn-accent",
  neutral: "text-learn-muted",
  ok: "text-learn-ok",
  bad: "text-learn-bad",
} as const;

function Standing({ view }: { view: OrderView }) {
  const t = useTranslations("learn");
  const { status, overtaken, isBook } = view;
  const { tone, Icon } = ORDER_LOOK[overtaken ? "UNDER_REVIEW" : status];

  // The order moved while the page was open (a receipt sent, a cancel): the answer is at the top,
  // and the person is at the button they pressed.
  const heading = useRef<HTMLHeadingElement>(null);
  const shown = useRef(view.headline);
  useEffect(() => {
    if (shown.current === view.headline) return;
    shown.current = view.headline;
    heading.current?.focus();
  }, [view.headline]);

  const action = "mt-6 max-sm:w-full";
  return (
    <section className={cn("rounded-learn p-5 sm:p-8", GROUND[tone])}>
      <Icon className={cn("mb-3 size-8", INK[tone])} aria-hidden />
      <h1
        ref={heading}
        tabIndex={-1}
        className="scroll-mt-28 text-[1.5rem] leading-[1.45] font-bold text-balance outline-none sm:text-[2rem]"
      >
        {view.headline}
      </h1>
      <p className="mt-2 max-w-2xl leading-[1.85]">{view.text}</p>

      {view.rejection && (
        <TrainerNote label={t("orders.rejectionLabel")}>{view.rejection}</TrainerNote>
      )}
      {view.refundNote && (
        <TrainerNote label={t("orders.refundLabel")}>{view.refundNote}</TrainerNote>
      )}
      {view.who && <p className="mt-4 leading-[1.75] font-bold">{view.who}</p>}

      {overtaken && view.otherHref && (
        <LearnButton href={view.otherHref} arrow className={action}>
          {t("orders.openOther", { number: overtaken.order_number })}
        </LearnButton>
      )}
      {view.openHref && (
        <LearnButton href={view.openHref} icon={isBook ? undefined : Play} className={action}>
          {t(isBook ? "orders.openBook" : "orders.openCourse")}
        </LearnButton>
      )}
      {view.contactHref && (
        <LearnButton href={view.contactHref} className={action}>
          {t("orders.contact")}
        </LearnButton>
      )}
      {view.backToItemHref && (
        <LearnButton href={view.backToItemHref} kind="outline" className={action}>
          {t(isBook ? "orders.backToBook" : "orders.backToCourse")}
        </LearnButton>
      )}
      {view.orderAgainHref && (
        <LearnButton href={view.orderAgainHref} className={action}>
          {t("orders.orderAgain")}
        </LearnButton>
      )}
      {view.canRefresh && (
        <LearnButton kind="outline" icon={RefreshCw} onClick={view.refresh} className={action}>
          {t("orders.refresh")}
        </LearnButton>
      )}
    </section>
  );
}

/** The trainer's own words, labelled as theirs and shown as written. */
function TrainerNote({ label, children }: { label: string; children: string }) {
  return (
    <div className="bg-learn-ground rounded-learn-control mt-4 p-4">
      <p className="text-learn-muted text-sm">{label}</p>
      <p dir="auto" className="mt-1 leading-[1.75] font-bold break-words whitespace-pre-line">
        {children}
      </p>
    </div>
  );
}

// ── the receipt ───────────────────────────────────────────────────────────────

function ReceiptForm({ view }: { view: OrderView }) {
  const t = useTranslations("learn");
  const id = useId();
  const price = useCoursePrice();
  const nameOf = useMethodName();
  const form = useReceiptForm(view);
  const { method, file } = form;

  return (
    <form onSubmit={form.submit} className="space-y-9">
      {method ? (
        <section>
          <div className="mb-3 flex flex-wrap items-baseline justify-between gap-x-6">
            <h2 className="text-xl leading-[1.5] font-bold">{t("orders.payTo")}</h2>
            <bdi className="font-learn text-xl font-bold whitespace-nowrap">
              {price(view.order)}
            </bdi>
          </div>
          {view.methods.length > 1 ? (
            <select
              value={method.id}
              onChange={(e) => form.chooseMethod(e.target.value)}
              aria-label={t("orders.payTo")}
              className={cn(learnFieldClass, "mb-3 font-bold")}
            >
              {view.methods.map((m) => (
                <option key={m.id} value={m.id}>
                  {nameOf(m)}
                </option>
              ))}
            </select>
          ) : (
            <p dir="auto" className="mb-3 font-bold break-words">
              {nameOf(method)}
            </p>
          )}
          <LearnAccount method={method} />
        </section>
      ) : (
        <LearnNote>{t(view.lapsed ? "orders.siteLapsed" : "orders.noMethod")}</LearnNote>
      )}

      <section>
        <h2 className="mb-3 text-xl leading-[1.5] font-bold">{view.uploadTitle}</h2>

        <label
          className={cn(
            "rounded-learn focus-within:outline-learn-accent flex cursor-pointer flex-col items-center gap-2 border-2 border-dashed px-5 py-8 text-center transition-colors focus-within:outline-2 focus-within:outline-offset-3",
            file
              ? "border-learn-ok bg-learn-ok-tint"
              : "border-learn-rule-strong hover:border-learn-accent hover:bg-learn-tint",
          )}
        >
          {file ? (
            <FileCheck2 className="text-learn-ok size-7" aria-hidden />
          ) : (
            <Upload className="text-learn-accent size-7" aria-hidden />
          )}
          <bdi className="max-w-full font-bold break-all">
            {file ? file.name : t("orders.chooseFile")}
          </bdi>
          <span className="text-learn-muted max-w-md text-sm leading-relaxed">
            {file ? t("new.orders.chooseAnother") : t("orders.fileHint", { max: RECEIPT_MAX_MB })}
          </span>
          <input
            type="file"
            accept={RECEIPT_ACCEPT}
            className="sr-only"
            onChange={(e) => form.choose(e.target.files?.[0] ?? null)}
          />
        </label>

        <div className="mt-5 grid grid-cols-1 gap-5 sm:grid-cols-2">
          <Field id={`${id}-sender`} label={t("orders.senderName")}>
            <input
              id={`${id}-sender`}
              value={form.senderName}
              onChange={(e) => form.setSenderName(e.target.value)}
              className={learnFieldClass}
            />
          </Field>
          <Field id={`${id}-reference`} label={t("orders.reference")}>
            <input
              id={`${id}-reference`}
              value={form.reference}
              onChange={(e) => form.setReference(e.target.value)}
              dir="ltr"
              className={learnFieldClass}
            />
          </Field>
        </div>

        {form.error && (
          <LearnNote tone="bad" className="mt-5">
            {form.error}
          </LearnNote>
        )}

        <LearnButton
          type="submit"
          icon={Paperclip}
          loading={form.busy}
          disabled={!file}
          className="mt-6 w-full sm:w-auto sm:min-w-64"
        >
          {t("orders.submitReceipt")}
        </LearnButton>
      </section>
    </form>
  );
}

/** Only the file is required, so both of these say they are not. */
function Field({ id, label, children }: { id: string; label: string; children: ReactNode }) {
  const t = useTranslations("learn");
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1.5 block text-[0.9375rem] font-bold">
        {label} <span className="text-learn-muted font-normal">({t("new.orders.optional")})</span>
      </label>
      {children}
    </div>
  );
}

// ── the facts beside it ───────────────────────────────────────────────────────

function Facts({ view }: { view: OrderView }) {
  const t = useTranslations("learn");
  const locale = useLocale();
  const price = useCoursePrice();
  const { order, item, isBook } = view;

  return (
    <div className="bg-learn-sunken rounded-learn p-4 sm:p-5 lg:p-6">
      <div className="flex items-start gap-4">
        {item && (
          <div
            className={cn(
              "relative shrink-0 overflow-hidden rounded-xl",
              isBook ? "aspect-[3/4] w-16" : "aspect-[16/10] w-24",
            )}
          >
            <CourseCover course={item} eager />
          </div>
        )}
        <div className="min-w-0">
          <p className="text-learn-muted text-sm">{t(isBook ? "orders.book" : "orders.course")}</p>
          <p dir="auto" className="leading-[1.6] font-bold break-words">
            {view.title}
          </p>
        </div>
      </div>
      <dl className="border-learn-rule mt-4 grid grid-cols-1 gap-y-3 border-t pt-4 text-[0.9375rem]">
        {(order.discount_minor ?? 0) > 0 && (
          <>
            <Fact label={t("coupon.priceBefore")}>
              <bdi className="whitespace-nowrap">
                {price({ ...order, price_minor: order.list_price_minor ?? order.price_minor })}
              </bdi>
            </Fact>
            <Fact label={t("coupon.discount")}>
              <bdi className="text-learn-ok whitespace-nowrap">
                {`\u2212${price({ ...order, price_minor: order.discount_minor ?? 0 })}`}
              </bdi>
            </Fact>
            {order.coupon_code && (
              <Fact label={t("coupon.label")}>
                <bdi className="break-all">{order.coupon_code}</bdi>
              </Fact>
            )}
          </>
        )}
        <Fact label={t("orders.amount")}>
          <bdi className="font-learn text-lg whitespace-nowrap">{price(order)}</bdi>
        </Fact>
        <Fact label={t("orders.number")}>
          <bdi className="break-all select-all">{order.order_number}</bdi>
        </Fact>
        <Fact label={t("orders.placed")}>{orderTime(order.created_at, locale)}</Fact>
        {order.confirmed_at && (
          <Fact label={t("orders.confirmed")}>{orderTime(order.confirmed_at, locale)}</Fact>
        )}
      </dl>
      <LearnOrderStatus status={order.status} className="mt-4" />
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4">
      <dt className="text-learn-muted">{label}</dt>
      <dd className="font-bold">{children}</dd>
    </div>
  );
}

const RECEIPT_TONE = {
  APPROVED: "ok",
  REJECTED: "bad",
  CLOSED: "neutral",
  PENDING: "accent",
} as const;

function Receipts({ view }: { view: OrderView }) {
  const t = useTranslations("learn");
  const locale = useLocale();
  return (
    <section>
      <h2 className="mb-2 text-lg leading-[1.5] font-bold">{t("orders.yourReceipts")}</h2>
      <ul className="border-learn-rule divide-learn-rule divide-y border-y">
        {view.receipts.map((r) => {
          const state = receiptState(view.status, r);
          return (
            <li
              key={r.id}
              className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3"
            >
              <span className="min-w-0 text-sm">
                <span className="block">{orderTime(r.created_at, locale)}</span>
                {r.sender_reference && (
                  <bdi className="text-learn-muted block break-all">{r.sender_reference}</bdi>
                )}
              </span>
              <LearnChip tone={RECEIPT_TONE[state]}>{t(`orders.receiptStatus.${state}`)}</LearnChip>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Two steps, because someone who already sent the money must not lose the order to a slip. */
function Cancel({ view }: { view: OrderView }) {
  const t = useTranslations("learn");
  if (view.canCancel) {
    return (
      <button
        type="button"
        onClick={view.askCancel}
        className="learn-focus text-learn-muted hover:text-learn-bad inline-flex min-h-10 items-center rounded text-[0.9375rem] underline underline-offset-4 transition-colors"
      >
        {t("orders.cancel")}
      </button>
    );
  }
  if (!view.confirmingCancel) return null;
  return (
    <div className="border-learn-rule-strong rounded-learn border p-4 sm:p-5">
      <p className="leading-[1.75]">{view.cancelWarning}</p>
      <div className="mt-4 flex flex-wrap gap-3">
        <LearnButton
          kind="outline"
          size="md"
          loading={view.busy}
          onClick={view.cancel}
          className="text-learn-bad hover:border-learn-bad hover:text-learn-bad"
        >
          {t("orders.cancelYes")}
        </LearnButton>
        <LearnButton kind="soft" size="md" disabled={view.busy} onClick={view.keep}>
          {t("orders.cancelKeep")}
        </LearnButton>
      </div>
    </div>
  );
}
