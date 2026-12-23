"use client";

import { ArrowLeft, Copy, MessageCircle, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { discountPct, waLink } from "@/components/finance/account-format";
import { DealFormModal } from "@/components/finance/deal-form-modal";
import { daysBetween, todayIso } from "@/components/finance/finance-format";
import { useToast } from "@/components/ui/toast";
import type { AccountPayload, FinanceDealRow, ModuleRenewal } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { apart, dayOf, longDay, moneyText } from "../format";
import { PfDetail, PfDialog, PfEmpty, PfPanel, PfTag, type Tone } from "../parts";
import { StatusTag } from "../person";
import { deskToday, usePlatformData } from "../platform-data";
import { ProofReview } from "../proof-review";
import { stepOf, useSubscriptionActions } from "../subscription-actions";
import { PfTable, type PfColumn } from "../table";
import type { FinanceLedgerRow, PaymentProof } from "../types";
import { sumMoney } from "../work";
import { useClientFile } from "./context";
import { usePriceText } from "./overview";
import { ExtendDialog, runningTrials } from "./services";

type Deal = AccountPayload["deals"][number];
type Due = Deal["schedule"][number] & Pick<Deal, "title" | "service" | "currency">;

/** «الاشتراك والحساب»: the agreement, the period it pays for, what is owed and what came in. */
export function MoneyTab() {
  const t = useTranslations("platform.file");
  const { account, courses } = useClientFile();
  const proofs = account?.submissions.filter((p) => p.status === "PENDING") ?? [];
  const dues = useMemo<Due[]>(
    () =>
      (account?.deals ?? [])
        .filter((deal) => deal.status === "ACTIVE")
        .flatMap((deal) => deal.schedule.filter((s) => s.remaining_minor > 0).map((s) => ({ ...s, title: deal.title, service: deal.service, currency: deal.currency })))
        .sort((a, b) => a.due_on.localeCompare(b.due_on)),
    [account],
  );

  return (
    <div className="pf-pile" data-testid="client-money-tab">
      <div className="pf-two">
        {account === undefined ? (
          <PfPanel title={t("money.agreement")}>
            <div className="pf-pad">{t("unread")}</div>
          </PfPanel>
        ) : (
          <AgreementPanel dues={dues} />
        )}
        <PeriodPanel />
      </div>
      {proofs.length > 0 && <ProofsPanel proofs={proofs} />}
      {account && (
        <>
          <div className="pf-two">
            <DuesPanel dues={dues} />
            <LinesPanel deals={account.deals} />
          </div>
          <PaymentsPanel payments={account.payments} />
        </>
      )}
      {courses?.period && courses.period.renewals.length > 0 && <RenewalsPanel renewals={courses.period.renewals} />}
    </div>
  );
}

const dealPrice = (deal: Pick<FinanceDealRow, "currency" | "amount_minor">, locale: string) =>
  moneyText([{ currency: deal.currency, minor: deal.amount_minor }], locale);

/** «الاتفاق المالي»: each part of what was agreed and its price, then what the cycle comes to and what is late. */
function AgreementPanel({ dues }: { dues: readonly Due[] }) {
  const t = useTranslations("platform.file.money");
  const tFile = useTranslations("platform.file");
  const tPanel = useTranslations("accounts.panel");
  const tFinance = useTranslations("finance");
  const locale = useLocale();
  const toast = useToast();
  const { data, account, owed, subscriber, reload } = useClientFile();
  const { price, cycle } = usePriceText();
  const { start, dialogs } = useSubscriptionActions(reload);
  const [selling, setSelling] = useState(false);
  const deals = account?.deals.filter((deal) => deal.status === "ACTIVE") ?? [];
  const book = account?.account ?? null;

  const reminder = (): string => {
    if (!account) return "";
    const soon = dues.filter((due) => daysBetween(todayIso(), due.due_on) <= 7);
    return [
      tPanel("waGreeting", { name: data.client.name }),
      ...(soon.length === 0
        ? [tPanel("waNothing")]
        : soon.map((due) => `• ${due.title}: ${moneyText([{ currency: due.currency, minor: due.remaining_minor }], "ar")} · ${longDay(due.due_on, "ar")}`)),
      tPanel("waLink", { url: account.pay_url }),
    ].join("\n");
  };

  const copyLink = async () => {
    if (!account) return;
    try {
      await navigator.clipboard.writeText(account.pay_url);
      toast.success(t("linkCopied"));
    } catch {
      // No clipboard here: the address itself, to be copied by hand.
      toast.error(account.pay_url);
    }
  };

  return (
    <PfPanel
      title={t("agreement")}
      action={
        account !== null && (
          <button type="button" className="pf-link" onClick={() => start(subscriber, "agree")} data-testid="change-agreement">
            {tFile("edit")}
            <ArrowLeft size={15} className="pf-flip" aria-hidden />
          </button>
        )
      }
      data-testid="client-agreement"
    >
      <div className="pf-pad">
        {account === null ? (
          <>
            <p>{t("none")}</p>
            <div className="pf-tools pf-plain">
              <button type="button" className="pf-btn pf-primary" onClick={() => start(subscriber, "agree")} data-testid="set-agreement">
                {tFile("agree")}
              </button>
            </div>
          </>
        ) : (
          <>
            {deals.map((deal) => {
              const off = discountPct(deal.amount_minor, deal.list_amount_minor);
              return (
                <PfDetail
                  key={deal.id}
                  label={tFinance(`service.${deal.service}`)}
                  hint={[
                    apart(deal.title),
                    ...(off === null || !deal.list_amount_minor
                      ? []
                      : [t("discount", { pct: formatNumber(off, locale), list: moneyText([{ currency: deal.currency, minor: deal.list_amount_minor }], locale) })]),
                  ].join(" · ")}
                >
                  {dealPrice(deal, locale)} · {deal.kind === "SUBSCRIPTION" && deal.billing_interval ? tFinance(`interval.${deal.billing_interval}`) : t("once")}
                </PfDetail>
              );
            })}
            <PfDetail label={tFile("metric.price")}>{price === null ? "—" : [price, cycle].filter(Boolean).join(" · ")}</PfDetail>
            <PfDetail label={t("owed")} data-testid="agreement-owed">
              {owed.length === 0 ? moneyText([{ currency: data.client.default_currency, minor: 0 }], locale) : <PfTag tone="red">{moneyText(owed, locale)}</PfTag>}
            </PfDetail>
            <div className="pf-tools pf-plain">
              <button type="button" className="pf-btn" onClick={() => void copyLink()} data-testid="copy-pay-link">
                <Copy size={17} aria-hidden />
                {t("copyLink")}
              </button>
              {book?.phone && (
                <a href={waLink(book.phone, reminder())} target="_blank" rel="noopener noreferrer" className="pf-btn" data-testid="money-reminder">
                  <MessageCircle size={17} aria-hidden />
                  {t("remind")}
                </a>
              )}
              <button type="button" className="pf-btn" onClick={() => setSelling(true)} data-testid="extra-sale">
                <Plus size={17} aria-hidden />
                {t("extra")}
              </button>
            </div>
          </>
        )}
      </div>
      {book !== null && (
        <DealFormModal
          open={selling}
          presetClientId={book.id}
          onClose={() => setSelling(false)}
          onSaved={() => {
            setSelling(false);
            reload();
          }}
        />
      )}
      {dialogs}
    </PfPanel>
  );
}

/** «فترة الخدمة»: is it paid up to today, until when, and the one step that moves it on. */
function PeriodPanel() {
  const t = useTranslations("platform.file");
  const tPeriod = useTranslations("adminLms.detail.period");
  const locale = useLocale();
  const { can } = useAuth();
  const { now } = usePlatformData();
  const { data, status, end, account, courses, subscriber, reload } = useClientFile();
  const { start, dialogs } = useSubscriptionActions(reload);
  const [extending, setExtending] = useState(false);
  const over = end !== null && dayOf(end) < deskToday(now);
  const step = stepOf(subscriber);
  const trials = runningTrials(data.modules);
  // The course platform keeps a paid period of its own, on whichever service it was sold with.
  const own = courses?.period ?? null;
  const standing = own?.standing ?? null;
  const renewable = standing !== null && (standing.state === "active" || standing.state === "ended");
  const manages = can("academy_billing.manage");
  const other = own !== null && data.client.client_type !== "LMS";

  return (
    <PfPanel title={t("period.title")} data-testid="client-period">
      <div className="pf-pad">
        <PfDetail label={t("period.status")}>
          <StatusTag status={status} />
        </PfDetail>
        <PfDetail label={t("period.period")} data-testid="period-state">
          {end === null ? "—" : <PfTag tone={over ? "red" : "green"}>{t(over ? "period.over" : "period.running")}</PfTag>}
        </PfDetail>
        <PfDetail label={t("period.end")}>{longDay(end, locale)}</PfDetail>
        {standing !== null && standing.state === "ended" && !other && (
          <p className="pf-warn" data-testid="lms-period-ended">
            {tPeriod("endedFlag", { date: longDay(standing.since, locale) })}
          </p>
        )}
        {account !== undefined && manages && (
          <div className="pf-tools pf-plain">
            <button type="button" className="pf-btn pf-primary" onClick={() => start(subscriber, step)} data-testid="period-step">
              {t(step === "activate" ? "activate" : step === "agree" ? "agree" : "renewSubscription")}
            </button>
            {trials.length > 0 && (
              <button type="button" className="pf-btn" onClick={() => setExtending(true)} data-testid="period-extend">
                {t("period.extend")}
              </button>
            )}
          </div>
        )}
        {other && standing !== null && (
          <PfDetail
            label={t("period.courses")}
            hint={standing.ends_at === null ? tPeriod("noEnd") : tPeriod(standing.state === "trial" || standing.state === "trial_ended" ? "trialEnds" : "endsOn", { date: longDay(standing.ends_at, locale) })}
            action={
              renewable &&
              manages && (
                <button type="button" className="pf-btn" onClick={() => start(subscriber, "renew")} data-testid="courses-renew">
                  {t("renew")}
                </button>
              )
            }
            data-testid="courses-period"
          >
            <PfTag tone={standing.state === "active" ? "green" : standing.state === "trial" ? "blue" : standing.state === "paused" ? "gray" : "red"}>
              {tPeriod(`state.${standing.state}`)}
            </PfTag>
          </PfDetail>
        )}
      </div>
      {extending && <ExtendDialog modules={trials} onClose={() => setExtending(false)} />}
      {dialogs}
    </PfPanel>
  );
}

/** Transfers the client says it made, waiting for a yes or a no. */
function ProofsPanel({ proofs }: { proofs: readonly PaymentProof[] }) {
  const t = useTranslations("platform.file.money");
  const tMethod = useTranslations("finance.method");
  const locale = useLocale();
  const { sources } = usePlatformData();
  const { reload } = useClientFile();
  const [open, setOpen] = useState<PaymentProof | null>(null);
  const dues = sources.dues ? [...sources.dues.late, ...sources.dues.week, ...sources.dues.month] : [];
  return (
    <PfPanel title={t("proofs")} data-testid="client-proofs">
      <div className="pf-pad">
        {proofs.map((proof) => (
          <PfDetail
            key={proof.id}
            label={`${tMethod(proof.method)} · ${longDay(proof.created_at, locale)}`}
            action={
              <button type="button" className="pf-btn" onClick={() => setOpen(proof)}>
                {t("review")}
              </button>
            }
          >
            {proof.amount_minor === null ? "—" : moneyText([{ currency: proof.currency, minor: proof.amount_minor }], locale)}
          </PfDetail>
        ))}
      </div>
      {open !== null && (
        <ProofReview
          proof={open}
          dues={dues.filter((due) => due.client_id === open.client_id)}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            reload();
          }}
        />
      )}
    </PfPanel>
  );
}

const DUE_LIMIT = 8;
const DUE_TONE: Partial<Record<Due["status"], Tone>> = { OVERDUE: "red", PARTIAL: "orange" };

/** Every open due on the running lines, the oldest first. */
function DuesPanel({ dues }: { dues: readonly Due[] }) {
  const t = useTranslations("platform.file.money");
  const tStatus = useTranslations("finance.installmentStatus");
  const tService = useTranslations("finance.service");
  const locale = useLocale();
  return (
    <PfPanel title={t("dues")} data-testid="client-dues">
      <div className="pf-pad">
        {dues.length === 0 && t("allPaid")}
        {dues.slice(0, DUE_LIMIT).map((due) => (
          <PfDetail key={due.id} label={tService(due.service)} hint={`${apart(due.title)} · ${longDay(due.due_on, locale)}`}>
            {moneyText([{ currency: due.currency, minor: due.remaining_minor }], locale)} <PfTag tone={DUE_TONE[due.status] ?? "gray"}>{tStatus(due.status)}</PfTag>
          </PfDetail>
        ))}
        {dues.length > DUE_LIMIT && (
          <small>
            {t("moreDues", {
              n: formatNumber(dues.length - DUE_LIMIT, locale),
              amount: moneyText(sumMoney(dues.slice(DUE_LIMIT).map((due) => ({ currency: due.currency, minor: due.remaining_minor }))), locale),
            })}
          </small>
        )}
      </div>
    </PfPanel>
  );
}

const LINE_TONE: Partial<Record<Deal["status"], Tone>> = { ACTIVE: "green" };

/** Every line the account ever had; opening one is where its instalments are changed and a payment is taken back. */
function LinesPanel({ deals }: { deals: readonly Deal[] }) {
  const t = useTranslations("platform.file.money");
  const tFile = useTranslations("platform.file");
  const tFinance = useTranslations("finance");
  const locale = useLocale();
  const router = useRouter();
  return (
    <PfPanel title={t("lines")} data-testid="client-lines">
      <div className="pf-pad">
        {deals.length === 0 && t("noLines")}
        {deals.map((deal) => (
          <PfDetail
            key={deal.id}
            label={tFinance(`service.${deal.service}`)}
            hint={[
              apart(deal.title),
              `${dealPrice(deal, locale)}${deal.kind === "SUBSCRIPTION" && deal.billing_interval ? ` / ${tFinance(`intervalShort.${deal.billing_interval}`)}` : ""}`,
              ...(deal.outstanding_minor > 0 ? [t("left", { amount: moneyText([{ currency: deal.currency, minor: deal.outstanding_minor }], locale) })] : []),
              ...(deal.ends_on ? [t("endsOn", { date: longDay(deal.ends_on, locale) })] : []),
            ].join(" · ")}
            action={
              <button type="button" className="pf-btn" onClick={() => router.push(`/admin/accounts/deals/${deal.id}`)} data-testid={`line-${deal.id}`}>
                {tFile("open")}
              </button>
            }
          >
            <PfTag tone={LINE_TONE[deal.status] ?? "gray"}>{tFinance(`dealStatus.${deal.status}`)}</PfTag>
          </PfDetail>
        ))}
      </div>
    </PfPanel>
  );
}

/** «المدفوعات»: everything received, the latest first; a row opens its details. */
function PaymentsPanel({ payments }: { payments: readonly FinanceLedgerRow[] }) {
  const t = useTranslations("platform.file.money");
  const tMethod = useTranslations("finance.method");
  const tService = useTranslations("finance.service");
  const locale = useLocale();
  const { data } = useClientFile();
  const [open, setOpen] = useState<FinanceLedgerRow | null>(null);
  const amount = (payment: FinanceLedgerRow) => moneyText([{ currency: payment.currency, minor: payment.amount_minor }], locale);
  const columns: PfColumn<FinanceLedgerRow>[] = [
    { key: "deal", label: t("payment"), cell: (row) => tService(row.service) },
    { key: "method", label: t("method"), cell: (row) => tMethod(row.method) },
    { key: "date", label: t("date"), cell: (row) => longDay(row.paid_on, locale) },
    { key: "amount", label: t("amount"), cell: amount },
  ];
  return (
    <PfPanel title={t("payments")} data-testid="client-payments">
      <PfTable columns={columns} rows={payments} rowKey={(row) => row.id} onOpen={setOpen} empty={<PfEmpty title={t("noPayments")} />} />
      {open !== null && (
        <PfDialog title={t("paymentTitle")} onClose={() => setOpen(null)} data-testid="payment-details">
          <div className="pf-pad">
            <PfDetail label={t("client")}>{data.client.name}</PfDetail>
            <PfDetail label={t("payment")} hint={open.deal_title}>
              {tService(open.service)}
            </PfDetail>
            <PfDetail label={t("amount")}>{amount(open)}</PfDetail>
            <PfDetail label={t("method")}>{tMethod(open.method)}</PfDetail>
            <PfDetail label={t("date")}>{longDay(open.paid_on, locale)}</PfDetail>
            <PfDetail label={t("reference")}>{open.reference || "—"}</PfDetail>
            {open.note && <PfDetail label={t("note")}>{open.note}</PfDetail>}
          </div>
        </PfDialog>
      )}
    </PfPanel>
  );
}

/** The course platform's paid periods, one by one: a renewal is not a payment, so it is not in the table above. */
function RenewalsPanel({ renewals }: { renewals: readonly ModuleRenewal[] }) {
  const t = useTranslations("adminLms.detail.period");
  const locale = useLocale();
  return (
    <PfPanel title={t("history")} data-testid="lms-period-renewals">
      <div className="pf-pad">
        {renewals.map((renewal) => (
          <PfDetail
            key={renewal.id}
            label={t("historyLine", { from: longDay(renewal.period_start, locale), to: longDay(renewal.period_end, locale) })}
            hint={longDay(renewal.created_at, locale)}
          >
            <span dir="ltr">{renewal.reference}</span>
          </PfDetail>
        ))}
      </div>
    </PfPanel>
  );
}
