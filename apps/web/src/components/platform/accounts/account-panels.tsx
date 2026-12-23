"use client";

import { ArrowLeft, Copy, MessageCircle, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { discountPct, waLink } from "@/components/finance/account-format";
import { DealFormModal } from "@/components/finance/deal-form-modal";
import { daysBetween, todayIso } from "@/components/finance/finance-format";
import { useToast } from "@/components/ui/toast";
import type { AccountPayload, FinanceDealRow } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { apart, longDay, moneyText } from "../format";
import { PfDetail, PfEmpty, PfPanel, PfTag, type Tone } from "../parts";
import { usePlatformData } from "../platform-data";
import { ProofReview } from "../proof-review";
import { PfTable, type PfColumn } from "../table";
import type { FinanceLedgerRow, PaymentProof } from "../types";
import { sumMoney, type MoneyLine } from "../work";
import { everyDue } from "./books";
import { PaymentDetails } from "./payment-details";
import { useReminder } from "./reminder";

/**
 * One payer's account, panel by panel: a platform client's file and the page of a client who is only in the book
 * are drawn from the same ones, so there is one way to read, and to change, what anyone pays.
 */

type Deal = AccountPayload["deals"][number];
type Due = Deal["schedule"][number] & Pick<Deal, "title" | "service" | "currency">;

/** Every open due across the running lines, the oldest first. */
function openDues(account: AccountPayload | null): Due[] {
  return (account?.deals ?? [])
    .filter((deal) => deal.status === "ACTIVE")
    .flatMap((deal) => deal.schedule.filter((s) => s.remaining_minor > 0).map((s) => ({ ...s, title: deal.title, service: deal.service, currency: deal.currency })))
    .sort((a, b) => a.due_on.localeCompare(b.due_on));
}

const dealPrice = (deal: Pick<FinanceDealRow, "currency" | "amount_minor">, locale: string) =>
  moneyText([{ currency: deal.currency, minor: deal.amount_minor }], locale);

/** «الاتفاق المالي»: each part of what was agreed and its price, then what the cycle comes to and what is late. */
export function AgreementPanel({
  account,
  name,
  price,
  owed,
  currency,
  onAgree,
  onChanged,
}: {
  /** Null = no agreement yet. */
  account: AccountPayload | null;
  name: string;
  /** What it all comes to each cycle, in words; null when nothing recurs and no plan was named. */
  price: string | null | undefined;
  owed: readonly MoneyLine[];
  currency: string;
  onAgree: () => void;
  onChanged: () => void;
}) {
  const t = useTranslations("platform.file.money");
  const tFile = useTranslations("platform.file");
  const tFinance = useTranslations("finance");
  const locale = useLocale();
  const toast = useToast();
  const reminder = useReminder();
  const [selling, setSelling] = useState(false);
  const deals = account?.deals.filter((deal) => deal.status === "ACTIVE") ?? [];
  const book = account?.account ?? null;
  // Only what is late or falls due within the week is asked for.
  const soon = openDues(account).filter((due) => daysBetween(todayIso(), due.due_on) <= 7);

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
          <button type="button" className="pf-link" onClick={onAgree} data-testid="change-agreement">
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
              <button type="button" className="pf-btn pf-primary" onClick={onAgree} data-testid="set-agreement">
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
            {price !== undefined && <PfDetail label={tFile("metric.price")}>{price ?? "—"}</PfDetail>}
            <PfDetail label={t("owed")} data-testid="agreement-owed">
              {owed.length === 0 ? moneyText([{ currency, minor: 0 }], locale) : <PfTag tone="red">{moneyText(owed, locale)}</PfTag>}
            </PfDetail>
            <div className="pf-tools pf-plain">
              <button type="button" className="pf-btn" onClick={() => void copyLink()} data-testid="copy-pay-link">
                <Copy size={17} aria-hidden />
                {t("copyLink")}
              </button>
              {book?.phone && (
                <a href={waLink(book.phone, reminder(name, soon, account.pay_url))} target="_blank" rel="noopener noreferrer" className="pf-btn" data-testid="money-reminder">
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
            onChanged();
          }}
        />
      )}
    </PfPanel>
  );
}

/** Transfers the client says it made, waiting for a yes or a no. */
export function ProofsPanel({ account, onChanged }: { account: AccountPayload; onChanged: () => void }) {
  const t = useTranslations("platform.file.money");
  const tMethod = useTranslations("finance.method");
  const locale = useLocale();
  const [open, setOpen] = useState<PaymentProof | null>(null);
  const { sources } = usePlatformData();
  const proofs = account.submissions.filter((proof) => proof.status === "PENDING");
  if (proofs.length === 0) return null;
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
          dues={everyDue(sources.dues).filter((due) => due.client_id === open.client_id)}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null);
            onChanged();
          }}
        />
      )}
    </PfPanel>
  );
}

const DUE_LIMIT = 8;
const DUE_TONE: Partial<Record<Due["status"], Tone>> = { OVERDUE: "red", PARTIAL: "orange" };

/** Every open due on the running lines, the oldest first. */
export function DuesPanel({ account }: { account: AccountPayload }) {
  const t = useTranslations("platform.file.money");
  const tStatus = useTranslations("finance.installmentStatus");
  const tService = useTranslations("finance.service");
  const locale = useLocale();
  const dues = useMemo(() => openDues(account), [account]);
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
export function LinesPanel({ deals }: { deals: readonly Deal[] }) {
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
export function PaymentsPanel({ payments, name, onChanged }: { payments: readonly FinanceLedgerRow[]; name: string; onChanged: () => void }) {
  const t = useTranslations("platform.file.money");
  const tMethod = useTranslations("finance.method");
  const tService = useTranslations("finance.service");
  const locale = useLocale();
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
        <PaymentDetails
          payment={open}
          name={name}
          onClose={() => setOpen(null)}
          onDeleted={() => {
            setOpen(null);
            onChanged();
          }}
        />
      )}
    </PfPanel>
  );
}
