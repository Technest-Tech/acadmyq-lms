"use client";

import { Banknote, ChartColumn, Plus, ReceiptText, Wallet } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState, type ReactNode } from "react";
import { ClientPaymentModal, type PayerFacts } from "@/components/finance/client-payment-modal";
import type { FinanceClientRow } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { PRODUCTS, type Product } from "../clients";
import { dayText, moneyText } from "../format";
import { PfFormDialog } from "../form-dialog";
import { PageHead } from "../page-head";
import { PfEmpty, PfMetric, PfPanel, PfQuery, PfSelect, PfSoon, PfTabs } from "../parts";
import { deskToday, usePlatformData } from "../platform-data";
import { useAddress } from "../use-address";
import { collected, duesIn, type MoneyLine } from "../work";
import { ACCOUNT_TABS, dueMoney, payersIn, proofRows, runRate, type AccountTab } from "./books";
import { ContractsTab } from "./contracts-tab";
import { DuesTab } from "./dues-tab";
import { ExternalTab } from "./external-tab";
import { PaymentsTab } from "./payments-tab";
import { ProofsTab } from "./proofs-tab";
import { SettingsTab } from "./settings-tab";
import { useBooks, type Books } from "./use-books";

export const accountsHref = (tab: AccountTab, state = "") => {
  const query = new URLSearchParams({ ...(tab === "dues" ? {} : { tab }), ...(state === "" ? {} : { state }) }).toString();
  return query === "" ? "/admin/accounts" : `/admin/accounts?${query}`;
};

/** What every tab of the section is given: the filters, and how to change them and to read the money again. */
export interface MoneyTabProps {
  books: Books | null;
  /** The book could not be read, and nothing of it was read before. */
  failed: boolean;
  search: string;
  product: Product | null;
  /** The tab's own select: when a due falls, which plan, which month. */
  state: string;
  page: number;
  set: (patch: Partial<Record<"q" | "product" | "state" | "page", string>>) => void;
  go: (tab: AccountTab, state?: string) => void;
  reload: () => void;
}

/** «الحسابات»: what the business is owed, what was agreed, what came in, and how it is asked for. */
export function AccountsScreen() {
  const t = useTranslations("platform.accounts");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const { sources, known, now, scope } = usePlatformData();
  const { books, failed, reload } = useBooks();
  const [address, setAddress] = useAddress(["tab", "q", "product", "state", "page"]);
  const tab: AccountTab = ACCOUNT_TABS.find((key) => key === address.tab) ?? "dues";
  const today = sources.dues?.today ?? deskToday(now);
  const month = today.slice(0, 7);

  const go = (next: AccountTab, state = "") => setAddress({ tab: next === "dues" ? "" : next, state, page: "" });
  const props: MoneyTabProps = {
    books,
    failed: failed && books === null,
    search: address.q,
    // A scope is one product already, so its select is only there for the whole company.
    product: scope === "all" ? (PRODUCTS.find((key) => key === address.product) ?? null) : null,
    state: address.state,
    page: Number(address.page) || 0,
    set: setAddress,
    go,
    reload,
  };

  const monthly = useMemo(() => (books === null ? null : runRate(books.deals, books.accounts, sources.clients, scope)), [books, sources.clients, scope]);
  const owed = useMemo(() => dueMoney(duesIn(sources.dues?.late ?? [], sources.clients, scope)), [sources, scope]);
  const proofs = useMemo(() => proofRows(sources.dues, sources.clients, { scope, product: null, search: "" }).length, [sources, scope]);
  const came = useMemo(() => collected(sources.payments, sources.clients, scope, today).sums, [sources, scope, today]);

  /** The leading currency large, any other under it; a dash until it is known. */
  const money = (lines: readonly MoneyLine[] | null) => ({
    value: lines === null ? "—" : moneyText([lines[0] ?? { currency: "EGP", minor: 0 }], locale),
    note: lines !== null && lines.length > 1 ? `+ ${moneyText(lines.slice(1), locale)}` : undefined,
  });

  const body: Record<AccountTab, () => ReactNode> = {
    dues: () => <DuesTab {...props} />,
    contracts: () => <ContractsTab {...props} />,
    payments: () => <PaymentsTab {...props} />,
    proofs: () => <ProofsTab {...props} />,
    settings: () => <SettingsTab />,
    external: () => <ExternalTab {...props} />,
    expenses: () => <Expenses />,
  };

  return (
    <>
      <PageHead title={tPanel("section.accounts")} sub={tPanel(`scope.${scope}`)} action={<RecordPayment books={books} onSaved={reload} />} />
      <div className="pf-ui pf-pile" data-testid="accounts">
        <div className="pf-metrics">
          <PfMetric label={t("metric.monthly")} {...money(monthly)} icon={ChartColumn} href={accountsHref("contracts")} onPick={() => go("contracts")} data-testid="metric-monthly" />
          <PfMetric label={t("metric.owed")} {...money(known.has("dues") ? owed : null)} icon={Wallet} tone="orange" href={accountsHref("dues", "late")} onPick={() => go("dues", "late")} data-testid="metric-owed" />
          <PfMetric label={t("metric.proofs")} value={known.has("dues") ? formatNumber(proofs, locale) : "—"} icon={ReceiptText} tone="violet" href={accountsHref("proofs")} onPick={() => go("proofs")} data-testid="metric-proofs" />
          <PfMetric
            label={t("metric.collected", { month: dayText(today, locale, { month: "long" }) })}
            {...money(known.has("payments") ? came : null)}
            icon={Banknote}
            tone="green"
            href={accountsHref("payments", month)}
            onPick={() => go("payments", month)}
            data-testid="metric-collected"
          />
        </div>
        <PfTabs
          label={tPanel("section.accounts")}
          current={tab}
          tabs={ACCOUNT_TABS.map((key) => ({ key, label: t(`tab.${key}`), href: accountsHref(key) }))}
          onPick={(key) => go(key as AccountTab)}
          data-testid="accounts-tabs"
        />
        <div className="pf-notice">{t("notice", { scope: tPanel(`scope.${scope}`) })}</div>
        {body[tab]()}
      </div>
    </>
  );
}

/** The search and the product, the same over every table of money; a tab adds what is its own after them. */
export function MoneyTools({ search, product, set, children }: Pick<MoneyTabProps, "search" | "product" | "set"> & { children?: ReactNode }) {
  const t = useTranslations("platform.clients");
  const { scope } = usePlatformData();
  return (
    <div className="pf-tools">
      <PfQuery value={search} onChange={(q) => set({ q })} placeholder={t("search")} data-testid="accounts-search" />
      {scope === "all" && (
        <PfSelect aria-label={t("product.all")} value={product ?? ""} onChange={(e) => set({ product: e.target.value })} data-testid="accounts-product">
          <option value="">{t("product.all")}</option>
          {PRODUCTS.map((key) => (
            <option key={key} value={key}>
              {t(`product.${key}`)}
            </option>
          ))}
        </PfSelect>
      )}
      {children}
    </div>
  );
}

/** Why a table is empty: still reading, could not be read, or nothing answers the filters. */
export function MoneyEmpty({ known, failed, none, retry }: { known: boolean; failed: boolean; none: string; retry: () => void }) {
  const t = useTranslations("platform");
  return (
    <PfEmpty title={known ? none : failed ? t("accounts.failed") : t("loading")}>
      {!known && failed && (
        <button type="button" className="pf-btn" onClick={retry}>
          {t("today.retry")}
        </button>
      )}
    </PfEmpty>
  );
}

/** «تسجيل دفعة»: whose money it is, then the payment itself. */
function RecordPayment({ books, onSaved }: { books: Books | null; onSaved: () => void }) {
  const t = useTranslations("platform.accounts");
  const { sources, scope } = usePlatformData();
  const [step, setStep] = useState<"closed" | "who" | PayerFacts>("closed");
  const payers = useMemo<FinanceClientRow[]>(() => (books === null ? [] : payersIn(books.accounts, sources.clients, scope)), [books, sources.clients, scope]);
  const close = () => setStep("closed");

  return (
    <>
      <button type="button" className="pf-btn pf-primary" disabled={payers.length === 0} onClick={() => setStep("who")} data-testid="record-payment">
        <Plus size={17} aria-hidden />
        {t("record")}
      </button>
      {step === "who" && (
        <PfFormDialog
          title={t("record")}
          fields={[
            {
              name: "client",
              label: t("column.client"),
              type: "select",
              value: payers[0]?.id,
              options: payers.map((payer) => ({ value: payer.id, label: payer.academy_name ?? payer.name })),
            },
          ]}
          submit={t("continue")}
          onSubmit={async ({ client }) => setStep(payers.find((payer) => payer.id === client) ?? "closed")}
          // The first step closing after its choice was made leaves the second one open.
          onClose={() => setStep((now) => (now === "who" ? "closed" : now))}
          data-testid="record-payment-who"
        />
      )}
      <ClientPaymentModal
        open={typeof step === "object"}
        account={typeof step === "object" ? step : null}
        onClose={close}
        onSaved={() => {
          close();
          onSaved();
        }}
      />
    </>
  );
}

/** What the company spends is not written down anywhere in the system yet. */
function Expenses() {
  const t = useTranslations("platform.accounts");
  return (
    <PfPanel title={t("tab.expenses")} data-testid="expenses-soon">
      <div className="pf-empty">
        <Banknote aria-hidden />
        <PfSoon className="pf-tag" />
        <p>{t("expensesSoon")}</p>
      </div>
    </PfPanel>
  );
}
