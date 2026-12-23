"use client";

import { Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { accountHref } from "@/components/finance/account-format";
import { AgreementFormModal } from "@/components/finance/agreement-form-modal";
import { ClientPaymentModal, type PayerFacts } from "@/components/finance/client-payment-modal";
import { getAccount, type AccountPayload } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { apart, longDay, moneyText } from "../format";
import { PfDetail, PfDialog, PfEmpty, PfPanel, PfTag, type Tone } from "../parts";
import { usePlatformData } from "../platform-data";
import { PfTable, type PfColumn } from "../table";
import type { MoneyLine } from "../work";
import { MoneyEmpty, type MoneyTabProps } from "./accounts-screen";
import { externalRows, type ExternalRow } from "./books";
import { useWorthText } from "./worth-text";

const NEW_CLIENT = { kind: "new" } as const;

/** «العقود الخارجية»: whole systems, course sites and custom work, for clients who are not on the platform. */
export function ExternalTab({ books, failed, page, set, reload }: MoneyTabProps) {
  const t = useTranslations("platform.accounts");
  const tClients = useTranslations("platform.clients");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const router = useRouter();
  const worthText = useWorthText();
  const { scope, setScope } = usePlatformData();
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<ExternalRow | null>(null);
  const [paying, setPaying] = useState<PayerFacts | null>(null);
  const rows = useMemo(() => (books === null ? [] : externalRows(books.accounts, books.deals)), [books]);
  const n = (value: number) => formatNumber(value, locale);
  const money = (lines: readonly MoneyLine[]) => moneyText(lines.length === 0 ? [{ currency: "EGP", minor: 0 }] : lines, locale);

  // They belong to no part of the platform, so under one of its parts there is nothing to list.
  if (scope !== "all") {
    return (
      <PfEmpty title={t("externalAll")}>
        <button type="button" className="pf-btn" onClick={() => setScope("all")} data-testid="external-all">
          {tPanel("scope.all")}
        </button>
      </PfEmpty>
    );
  }

  const columns: PfColumn<ExternalRow>[] = [
    { key: "client", label: tClients("column.client"), cell: (row) => row.account.name },
    { key: "worth", label: t("column.worth"), cell: (row) => worthText(row.worth) },
    { key: "received", label: t("column.received"), cell: (row) => money(row.received) },
    { key: "left", label: t("column.left"), cell: (row) => (row.account.has_overdue ? <PfTag tone="red">{money(row.left)}</PfTag> : money(row.left)) },
    { key: "installments", label: t("column.installments"), cell: (row) => (row.installments === null ? "—" : t("installments", { paid: n(row.installments.paid), all: n(row.installments.count) })) },
  ];

  return (
    <PfPanel
      title={t("externalTitle")}
      action={
        <button type="button" className="pf-btn" onClick={() => setAdding(true)} data-testid="new-external">
          <Plus size={17} aria-hidden />
          {t("newContract")}
        </button>
      }
      data-testid="external"
    >
      <PfTable
        data-testid="external-table"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.account.id}
        onOpen={setOpen}
        page={page}
        onPage={(next) => set({ page: next === 0 ? "" : String(next) })}
        empty={<MoneyEmpty known={books !== null} failed={failed} none={t("noExternal")} retry={reload} />}
      />
      {open !== null && (
        <Installments
          row={open}
          onClose={() => setOpen(null)}
          onPay={() => {
            setPaying(open.account);
            setOpen(null);
          }}
        />
      )}
      <ClientPaymentModal
        open={paying !== null}
        account={paying}
        onClose={() => setPaying(null)}
        onSaved={() => {
          setPaying(null);
          reload();
        }}
      />
      <AgreementFormModal
        open={adding}
        target={NEW_CLIENT}
        onClose={() => setAdding(false)}
        onSaved={(saved) => {
          setAdding(false);
          reload();
          router.push(accountHref(saved.account));
        }}
      />
    </PfPanel>
  );
}

const TONE: Record<string, Tone> = { PAID: "green", PARTIAL: "orange", OVERDUE: "red", PENDING: "gray" };

/** The parts one contract is paid in, and the next one written down. */
function Installments({ row, onClose, onPay }: { row: ExternalRow; onClose: () => void; onPay: () => void }) {
  const t = useTranslations("platform.accounts");
  const tPanel = useTranslations("platform");
  const tStatus = useTranslations("finance.installmentStatus");
  const locale = useLocale();
  const router = useRouter();
  const worthText = useWorthText();
  const [book, setBook] = useState<AccountPayload | null | "failed">(null);
  const { id, name, phone } = row.account;

  useEffect(() => {
    let alive = true;
    getAccount(id)
      .then((payload) => alive && setBook(payload))
      .catch(() => alive && setBook("failed"));
    return () => {
      alive = false;
    };
  }, [id]);

  const lines = book === null || book === "failed" ? [] : book.deals.filter((deal) => deal.status !== "CANCELLED");
  const parts = lines
    .flatMap((deal) => deal.schedule.map((part) => ({ ...part, title: deal.title, currency: deal.currency })))
    .sort((a, b) => a.due_on.localeCompare(b.due_on));
  const money = (currency: string, minor: number) => moneyText([{ currency, minor }], locale);

  return (
    <PfDialog title={name} onClose={onClose} data-testid="external-details">
      <div className="pf-fields">
        <div className="pf-explain">
          <b>{[phone, worthText(row.worth)].filter(Boolean).join(" · ")}</b>
          {parts.map((part) => (
            <PfDetail
              key={part.id}
              label={longDay(part.due_on, locale)}
              hint={[lines.length > 1 ? apart(part.title) : "", part.status === "PARTIAL" ? t("partOf", { amount: money(part.currency, part.amount_minor) }) : ""].filter(Boolean).join(" · ")}
            >
              {money(part.currency, part.status === "PAID" ? part.amount_minor : part.remaining_minor)} <PfTag tone={TONE[part.status] ?? "gray"}>{tStatus(part.status)}</PfTag>
            </PfDetail>
          ))}
          {parts.length === 0 && <p>{book === null ? tPanel("loading") : book === "failed" ? t("failed") : t("noParts")}</p>}
          <p>{t("externalNote")}</p>
        </div>
      </div>
      <div className="pf-foot">
        <button type="button" className="pf-btn" onClick={() => router.push(`/admin/accounts/${id}`)} data-testid="external-open">
          {t("openContract")}
        </button>
        <button type="button" className="pf-btn pf-primary" onClick={onPay} data-testid="external-pay">
          {t("payPart")}
        </button>
      </div>
    </PfDialog>
  );
}
