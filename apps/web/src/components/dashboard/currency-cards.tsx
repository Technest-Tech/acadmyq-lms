"use client";

import { ChevronRight } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState, type ReactNode } from "react";
import { currencyTone } from "@/components/dashboard/currency-breakdown";
import { AlertBanner } from "@/components/ui/alert";
import { Modal } from "@/components/ui/modal";
import { academyTimeZone } from "@/lib/academy-clock";
import { getInvoiceCurrencyBreakdown, type CurrencyBill, type CurrencyBreakdownPage, type InvoiceMoneyBucket, type PaidCurrencyBill } from "@/lib/api";
import { rateBetween, totalIn, type CurrencyAmount, type FxTable } from "@/lib/dashboard-money";
import { formatMoney } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import { cn } from "@/lib/utils";

/**
 * What a month's bills brought in, one small card per currency (Ahmed, 2026-12-26: "the main thing is
 * each currency's own total; the total converted to Egyptian is a card too, but not the main one").
 * The converted card comes last and quieter. Pressing a currency opens the bills that make its figure.
 *
 * On the financial-statistics page and in the modern dashboard's money row, from the same summary.
 */

/** Money that went out in the month, shown in the pop-up of the currency it was paid in. */
export interface CurrencyOutgoing {
  key: "teachers" | "team" | "expenses";
  amounts: CurrencyAmount[];
}

interface Props {
  /** The month's bills, per currency (GET /api/invoices/summary for that month). */
  money: InvoiceMoneyBucket[];
  year: number;
  month: number;
  /** The academy's own currency, the one the converted card is in. */
  home: string;
  fx: FxTable | null;
  locale: string;
  out?: CurrencyOutgoing[];
  billsHref: string;
}

function currencyName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "currency" }).of(code) ?? code;
  } catch {
    return code;
  }
}

const listComma = (locale: string) => (locale.startsWith("ar") ? "، " : ", ");

const monthLabel = (year: number, month: number, locale: string) =>
  new Intl.DateTimeFormat(locale, { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, month - 1, 1)));

export function CurrencyCards({ money, year, month, home, fx, locale, out = [], billsHref }: Props) {
  const t = useTranslations("financialStats.currencies");
  const [open, setOpen] = useState<string | null>(null);

  const fmt = (minor: number, currency: string) => formatMoney({ amount: minor, currency }, locale, { trimZeroDecimals: true });
  const total = totalIn(
    money.map((m) => ({ currency: m.currency, minor: m.collected_minor })),
    home,
    fx,
  );
  // Biggest first by what it is worth; a currency billed but not collected yet comes after them.
  const rank = new Map(total.parts.map((p, i) => [p.currency, i]));
  const rows = money
    .filter((m) => m.collected_minor !== 0 || m.billed_minor !== 0)
    .sort((a, b) => (rank.get(a.currency) ?? rank.size) - (rank.get(b.currency) ?? rank.size));
  const opened = rows.find((r) => r.currency === open) ?? null;

  // The converted figure says something only when some of the money is not in the academy's currency.
  const foreign = total.parts.some((p) => p.currency !== home);
  // With no rates at all there is none: the academy's own slice alone must not pass for the whole.
  const converted =
    fx === null
      ? null
      : total.parts.reduce<number | null>((sum, p) => {
          const rate = rateBetween(p.currency, home, fx);
          return rate === null ? sum : (sum ?? 0) + Math.round(p.minor * rate);
        }, null);
  const noRate = total.parts.filter((p) => rateBetween(p.currency, home, fx) === null).map((p) => p.currency);
  const label = monthLabel(year, month, locale);

  return (
    <div className="space-y-2" data-testid="currency-cards">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 className="text-sm font-semibold">{t("title", { month: label })}</h3>
        {rows.length > 0 && <p className="text-muted-foreground text-xs">{t("hint")}</p>}
      </div>
      {rows.length === 0 ? (
        <p className="text-muted-foreground rounded-xl border border-dashed px-4 py-4 text-sm">{t("empty", { month: label })}</p>
      ) : (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {rows.map((r) => (
            <button
              key={r.currency}
              type="button"
              onClick={() => setOpen(r.currency)}
              aria-haspopup="dialog"
              className="bg-card hover:ring-foreground/10 focus-visible:ring-ring/60 flex min-w-0 cursor-pointer flex-col rounded-xl border px-3.5 py-3 text-start shadow-sm transition-shadow outline-none hover:ring-2 focus-visible:ring-2"
              data-testid={`currency-card-${r.currency}`}
            >
              <span className="flex w-full items-center justify-between gap-2">
                <span className={cn("rounded-md px-1.5 py-0.5 text-[0.6875rem] font-extrabold tracking-wide", currencyTone(r.currency).pill)}>{r.currency}</span>
                <ChevronRight className="text-muted-foreground size-4 shrink-0 rtl:rotate-180" aria-hidden />
              </span>
              <span className="mt-1.5 text-lg leading-tight font-bold break-words tabular-nums">{fmt(r.collected_minor, r.currency)}</span>
              <span className="text-muted-foreground mt-0.5 text-[0.6875rem] leading-snug">{t("ofBilled", { amount: fmt(r.billed_minor, r.currency) })}</span>
            </button>
          ))}
          {foreign && (converted !== null || total.parts.length > 1) && (
            <div className="bg-muted/40 flex min-w-0 flex-col justify-center rounded-xl border border-dashed px-3.5 py-3" data-testid="currency-converted">
              <span className="text-muted-foreground text-[0.6875rem] leading-snug font-semibold">{t("converted", { currency: currencyName(home, locale) })}</span>
              <span className="text-muted-foreground mt-1 text-sm font-semibold break-words tabular-nums">{converted === null ? "—" : `≈ ${fmt(converted, home)}`}</span>
              <span className="text-muted-foreground mt-0.5 text-[0.6875rem] leading-snug">
                {converted === null ? t("noRate") : noRate.length > 0 ? t("missing", { currencies: noRate.join(listComma(locale)) }) : t("todayRate")}
              </span>
            </div>
          )}
        </div>
      )}

      {opened && (
        <CurrencyDetail
          key={opened.currency}
          bucket={opened}
          year={year}
          month={month}
          monthText={label}
          home={home}
          fx={fx}
          locale={locale}
          out={out}
          billsHref={billsHref}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

const METHODS = ["GATEWAY", "BANK_TRANSFER", "CASH", "OTHER"] as const;
type Method = (typeof METHODS)[number] | "NONE";
const methodOf = (value: string | null): Method => (value === null ? "NONE" : ((METHODS as readonly string[]).includes(value) ? (value as Method) : "OTHER"));

function CurrencyDetail({
  bucket,
  year,
  month,
  monthText,
  home,
  fx,
  locale,
  out,
  billsHref,
  onClose,
}: {
  bucket: InvoiceMoneyBucket;
  year: number;
  month: number;
  monthText: string;
  home: string;
  fx: FxTable | null;
  locale: string;
  out: CurrencyOutgoing[];
  billsHref: string;
  onClose: () => void;
}) {
  const t = useTranslations("financialStats.currencies");
  const tStatement = useTranslations("financialStats.statement");
  const { currency } = bucket;
  const [page, setPage] = useState<CurrencyBreakdownPage | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    getInvoiceCurrencyBreakdown(currency, year, month)
      .then((r) => !cancelled && setPage(r))
      .catch(() => !cancelled && setFailed(true));
    return () => {
      cancelled = true;
    };
  }, [currency, year, month]);

  const fmt = (minor: number, cur = currency) => formatMoney({ amount: minor, currency: cur }, locale, { trimZeroDecimals: true });
  const day = new Intl.DateTimeFormat(numeralLocale(locale), { day: "numeric", month: "short", timeZone: academyTimeZone() });
  const rate = rateBetween(currency, home, fx);
  const worth = currency !== home && rate !== null ? Math.round(bucket.collected_minor * rate) : null;

  const methods = (["GATEWAY", "BANK_TRANSFER", "CASH", "OTHER", "NONE"] as Method[])
    .map((m) => {
      const bills = (page?.paid ?? []).filter((b) => methodOf(b.payment_method) === m);
      return { method: m, count: bills.length, minor: bills.reduce((sum, b) => sum + b.amount_minor, 0) };
    })
    .filter((m) => m.count > 0);
  const spent = out
    .map((o) => ({ key: o.key, minor: o.amounts.filter((a) => a.currency.toUpperCase() === currency).reduce((sum, a) => sum + a.minor, 0) }))
    .filter((o) => o.minor !== 0);

  return (
    <Modal
      open
      onClose={onClose}
      title={`${currencyName(currency, locale)} · ${monthText}`}
      description={t("detail.basis", { month: monthText })}
      size="lg"
      closeLabel={t("detail.close")}
      footer={
        <Link href={billsHref} className="text-primary hover:text-primary/80 text-sm font-medium">
          {t("detail.allBills")}
        </Link>
      }
    >
      <div className="space-y-5" data-testid="currency-detail">
        <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
          <Figure label={t("detail.collected")} value={fmt(bucket.collected_minor)} note={worth !== null ? `≈ ${fmt(worth, home)}` : undefined} strong testId="detail-collected" />
          <Figure label={t("detail.billed")} value={fmt(bucket.billed_minor)} testId="detail-billed" />
          <Figure label={t("detail.owing")} value={fmt(Math.max(0, bucket.due_minor))} testId="detail-owing" />
        </dl>

        {spent.length > 0 && (
          <DetailSection title={t("detail.out")}>
            <ul className="divide-y" data-testid="detail-out">
              {spent.map((o) => (
                <li key={o.key} className="flex items-center justify-between gap-3 py-2 text-sm">
                  <span>{tStatement(o.key)}</span>
                  <span className="font-semibold tabular-nums">− {fmt(o.minor)}</span>
                </li>
              ))}
            </ul>
          </DetailSection>
        )}

        {failed ? (
          <AlertBanner variant="error" message={t("detail.loadFailed")} />
        ) : page === null ? (
          <div className="space-y-2" data-testid="detail-loading">
            {[0, 1, 2].map((i) => (
              <div key={i} className="bg-muted h-12 animate-pulse rounded-xl" aria-hidden />
            ))}
          </div>
        ) : (
          <>
            {methods.length > 0 && (
              <DetailSection title={t("detail.methods")}>
                <ul className="flex flex-wrap gap-2" data-testid="detail-methods">
                  {methods.map((m) => (
                    <li key={m.method} className="bg-muted/60 rounded-lg px-3 py-2 text-xs">
                      <span className="text-muted-foreground block">
                        {t(`method.${m.method}`)} · {t("detail.billCount", { count: m.count })}
                      </span>
                      <span className="mt-0.5 block text-sm font-bold tabular-nums">{fmt(m.minor)}</span>
                    </li>
                  ))}
                </ul>
              </DetailSection>
            )}
            <DetailSection title={t("detail.paidBills")} count={page.paid.length} countText={t("detail.billCount", { count: page.paid.length })}>
              {page.paid.length === 0 ? (
                <p className="text-muted-foreground text-sm">{t("detail.noPaid")}</p>
              ) : (
                <ul className="divide-y">
                  {page.paid.map((b) => (
                    <BillRow key={b.id} bill={b} locale={locale} fmt={fmt} notes={paidNotes(b)} partOf={b.amount_minor < b.total_minor ? t("detail.partOf", { amount: fmt(b.total_minor) }) : null} testId="detail-paid-bill" />
                  ))}
                </ul>
              )}
            </DetailSection>
            {page.owing.length > 0 && (
              <DetailSection title={t("detail.owingBills")} count={page.owing.length} countText={t("detail.billCount", { count: page.owing.length })}>
                <ul className="divide-y">
                  {page.owing.map((b) => (
                    <BillRow key={b.id} bill={b} locale={locale} fmt={fmt} notes={[]} partOf={b.amount_minor < b.total_minor ? t("detail.leftOf", { amount: fmt(b.total_minor) }) : null} testId="detail-owing-bill" />
                  ))}
                </ul>
              </DetailSection>
            )}
          </>
        )}
      </div>
    </Modal>
  );

  function paidNotes(b: PaidCurrencyBill): string[] {
    return [
      t(`method.${methodOf(b.payment_method)}`),
      b.paid_at !== null ? day.format(new Date(b.paid_at)) : null,
      b.has_proof ? t("detail.hasProof") : null,
    ].filter((x): x is string => x !== null);
  }
}

function Figure({ label, value, note, strong, testId }: { label: string; value: string; note?: string; strong?: boolean; testId: string }) {
  return (
    <div className={cn("rounded-xl border px-3.5 py-2.5", strong && "border-emerald-200/80 bg-emerald-500/[0.07] dark:border-emerald-900/50")} data-testid={testId}>
      <dt className="text-muted-foreground text-xs font-medium">{label}</dt>
      <dd className={cn("mt-0.5 font-bold break-words tabular-nums", strong ? "text-xl text-emerald-700 dark:text-emerald-300" : "text-base")}>{value}</dd>
      {note && <dd className="text-muted-foreground text-xs tabular-nums">{note}</dd>}
    </div>
  );
}

function DetailSection({ title, count, countText, children }: { title: string; count?: number; countText?: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="mb-1.5 flex items-baseline gap-2 text-sm font-semibold">
        {title}
        {count !== undefined && count > 0 && <span className="text-muted-foreground text-xs font-normal">{countText}</span>}
      </h3>
      {children}
    </section>
  );
}

function BillRow({ bill, locale, fmt, notes, partOf, testId }: { bill: CurrencyBill; locale: string; fmt: (minor: number) => string; notes: string[]; partOf: string | null; testId: string }) {
  // The students are named only when they are not who the bill is already addressed to.
  const children = bill.children.filter((c) => c !== bill.payer_name).join(listComma(locale));
  const line = [children, ...notes].filter(Boolean).join(" · ");
  return (
    <li className="flex items-start justify-between gap-3 py-2.5" data-testid={testId}>
      <div className="min-w-0">
        <p className="text-sm font-medium break-words">{bill.payer_name ?? "—"}</p>
        {line && <p className="text-muted-foreground text-xs break-words">{line}</p>}
      </div>
      <div className="shrink-0 text-end">
        <p className="text-sm font-semibold tabular-nums">{fmt(bill.amount_minor)}</p>
        {partOf && <p className="text-muted-foreground text-xs tabular-nums">{partOf}</p>}
      </div>
    </li>
  );
}
