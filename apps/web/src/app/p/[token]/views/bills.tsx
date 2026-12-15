"use client";

import { Check, Receipt, Wallet } from "lucide-react";
import type { PortalFamilyAccount, PortalInvoice, PortalPayload } from "@/lib/portal-api";
import { COPY, type Lang, lessons, money, monthText, plainDate } from "../copy";
import { DISPLAY, Empty, INVOICE_TONE, Meter, PageTitle, Pill, SectionTitle, SURFACE } from "../ui";

const PAY_BUTTON =
  "inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#12233d] px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-[#1b3358] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8862b]";
const VIEW_BUTTON =
  "inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#12233d]/[0.05] px-4 py-2.5 text-sm font-bold text-[#12233d] transition-colors hover:bg-[#12233d]/[0.1] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8862b]";

/** The account: what the family owes, each bill with how much of it is paid, and the latest receipts. */
export function BillsPage({
  invoices,
  balance,
  account,
  lang,
}: {
  invoices: PortalInvoice[];
  balance: PortalPayload["balance"];
  account?: PortalFamilyAccount;
  lang: Lang;
}) {
  const t = COPY[lang];
  const unpaid = invoices.filter((i) => i.state !== "PAID");
  const paid = invoices.filter((i) => i.state === "PAID");

  return (
    <div>
      <PageTitle>{t.nav.bills}</PageTitle>
      <div className="space-y-7">
        {account ? (
          // On receipts the ledger is the account: it replaces the bills' own total.
          <FamilyAccountCard account={account} lang={lang} />
        ) : balance.length > 0 ? (
          <Standing owes label={t.outstanding}>
            {balance.map((b) => money(b.due_minor, b.currency, lang)).join(" + ")}
          </Standing>
        ) : invoices.length > 0 ? (
          <Standing owes={false} label={t.outstanding}>
            {t.settled}
          </Standing>
        ) : null}

        {invoices.length === 0 ? (
          <Empty>{t.noInvoices}</Empty>
        ) : (
          <>
            {unpaid.length > 0 && (
              <section>
                <SectionTitle count={unpaid.length}>{t.bills.toPay}</SectionTitle>
                <ul className="space-y-3">
                  {unpaid.map((inv) => (
                    <InvoiceCard key={inv.id} inv={inv} lang={lang} />
                  ))}
                </ul>
              </section>
            )}
            {paid.length > 0 && (
              <section>
                <SectionTitle count={paid.length}>{t.bills.paid}</SectionTitle>
                <ul className="space-y-3">
                  {paid.map((inv) => (
                    <InvoiceCard key={inv.id} inv={inv} lang={lang} />
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
    </div>
  );
}

/** Where the family stands, as one line: the amount when it owes, a thank-you when it does not. */
function Standing({ owes, label, action, children }: { owes: boolean; label: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className={`flex items-center gap-3 rounded-2xl p-4 ${owes ? "bg-[#12233d] text-white" : "bg-emerald-50 text-emerald-900"}`}>
      <span className={`flex size-11 shrink-0 items-center justify-center rounded-xl ${owes ? "bg-[#b8862b] text-white" : "bg-emerald-600 text-white"}`}>
        {owes ? <Wallet className="size-5" aria-hidden /> : <Check className="size-5" aria-hidden />}
      </span>
      <div className="min-w-0 flex-1">
        {owes && <p className="text-xs text-white/70">{label}</p>}
        {/* Money is never cut short on a phone: it wraps instead. */}
        <p className={`${owes ? `${DISPLAY} text-2xl tabular-nums` : "text-sm font-bold"} break-words`}>{children}</p>
      </div>
      {action}
    </div>
  );
}

function InvoiceCard({ inv, lang }: { inv: PortalInvoice; lang: Lang }) {
  const t = COPY[lang];
  const month = monthText(inv.period_year, inv.period_month, lang);
  const sub = [inv.title ? month : null, inv.child_name, inv.lesson_count > 0 ? lessons(inv.lesson_count, lang) : null, inv.running ? t.running : null].filter(Boolean);

  return (
    <li className={`${SURFACE} p-4`} data-testid="parent-invoice">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-bold text-[#12233d]">{inv.title ?? `${t.monthBill} ${month}`}</p>
          {sub.length > 0 && <p className="mt-0.5 text-xs text-slate-500">{sub.join(t.comma)}</p>}
        </div>
        <Pill tone={INVOICE_TONE[inv.state]}>{t.invoiceState[inv.state]}</Pill>
      </div>

      {inv.state === "PARTIAL" && (
        <div className="mt-3">
          <Meter
            testId="parent-invoice-paid"
            label={t.bills.paidSoFar}
            value={inv.paid_minor}
            max={inv.total_minor}
            text={t.paidOf(money(inv.paid_minor, inv.currency, lang), money(inv.total_minor, inv.currency, lang))}
            tone="good"
          />
        </div>
      )}

      <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
        <div>
          {inv.state === "PARTIAL" && <p className="text-xs text-slate-500">{t.bills.left}</p>}
          <p className={`${DISPLAY} text-xl break-words text-[#12233d] tabular-nums`}>
            {money(inv.state === "PARTIAL" ? inv.due_minor : inv.total_minor, inv.currency, lang)}
          </p>
        </div>
        <a href={inv.url} className={inv.due_minor > 0 ? PAY_BUTTON : VIEW_BUTTON}>
          {inv.due_minor > 0 ? <Wallet className="size-4" aria-hidden /> : <Receipt className="size-4" aria-hidden />}
          {inv.due_minor > 0 ? t.pay : t.view}
        </a>
      </div>
    </li>
  );
}

/** What the family owes on the ledger — overdue called out — its credit, the latest receipts, and the pay button when a card can be taken. */
function FamilyAccountCard({ account, lang }: { account: PortalFamilyAccount; lang: Lang }) {
  const t = COPY[lang].groups;
  const owes = account.due_minor > 0;

  return (
    <section className="space-y-3" data-testid="parent-account">
      <Standing
        owes={owes}
        label={t.due}
        action={
          account.pay_url && owes ? (
            <a href={account.pay_url} className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-white px-4 py-2.5 text-sm font-bold text-[#12233d] transition-colors hover:bg-slate-100" data-testid="parent-account-pay">
              {t.payFamily}
            </a>
          ) : undefined
        }
      >
        <span data-testid="parent-account-due">{owes ? money(account.due_minor, account.currency, lang) : t.allClear}</span>
      </Standing>

      {(account.overdue_minor > 0 || account.credit_minor > 0) && (
        <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
          {account.overdue_minor > 0 && (
            <div className="flex items-center justify-between gap-3 rounded-xl bg-rose-50 px-3.5 py-2.5" data-testid="parent-account-overdue">
              <dt className="text-xs font-bold text-rose-800">{t.overdue}</dt>
              <dd className="font-bold text-rose-700 tabular-nums">{money(account.overdue_minor, account.currency, lang)}</dd>
            </div>
          )}
          {account.credit_minor > 0 && (
            <div className="flex items-center justify-between gap-3 rounded-xl bg-emerald-50 px-3.5 py-2.5" data-testid="parent-account-credit">
              <dt className="text-xs font-bold text-emerald-800">{t.credit}</dt>
              <dd className="font-bold text-emerald-700 tabular-nums">{money(account.credit_minor, account.currency, lang)}</dd>
            </div>
          )}
        </dl>
      )}

      <div className={`${SURFACE} px-4 py-3.5`}>
        <p className="text-[13px] font-bold text-slate-700">{t.receipts}</p>
        {account.recent_receipts.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">{t.noReceipts}</p>
        ) : (
          <ul className="mt-1 divide-y divide-slate-100">
            {account.recent_receipts.map((r) => (
              <li key={r.number} className="flex items-center justify-between gap-3 py-2.5 text-sm" data-testid="parent-receipt">
                <div className="min-w-0">
                  <p className="truncate font-medium text-slate-800">{t.receiptNo(r.number)}</p>
                  <p className="text-xs text-slate-500">
                    {plainDate(r.received_on, lang)}
                    {COPY[lang].comma}
                    {t.methods[r.method] ?? r.method}
                  </p>
                </div>
                <p className="shrink-0 font-bold text-[#12233d] tabular-nums">{money(r.amount_minor, r.currency, lang)}</p>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}
