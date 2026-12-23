"use client";

import { Download } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo } from "react";
import { accountHref, discountPct } from "@/components/finance/account-format";
import { useToast } from "@/components/ui/toast";
import { ACCOUNT_PLANS, type AccountPlan } from "@/lib/api";
import { exportRowsToExcel } from "@/lib/export-excel";
import { formatNumber } from "@/lib/money";
import { moneyText } from "../format";
import { PfPanel, PfSelect, PfTag } from "../parts";
import { PfPerson } from "../person";
import { usePlatformData } from "../platform-data";
import { homeScope } from "../scope";
import { useSubscriptionActions } from "../subscription-actions";
import { PfTable, type PfColumn } from "../table";
import { sumMoney } from "../work";
import { MoneyEmpty, MoneyTools, type MoneyTabProps } from "./accounts-screen";
import { contractRows, type ContractRow } from "./books";
import { useWorthText } from "./worth-text";

const PLANS: readonly AccountPlan[] = [...ACCOUNT_PLANS, "CUSTOM"];
const NEEDS = ["unagreed", "trial", "late"] as const;

const mapMoney = (map: Record<string, number> | undefined) => sumMoney(Object.entries(map ?? {}).map(([currency, minor]) => ({ currency, minor })));

/** «العقود»: what each platform client agreed to pay, with those who pay for something and agreed to nothing on top. */
export function ContractsTab({ books, failed, search, product, state, page, set, reload }: MoneyTabProps) {
  const t = useTranslations("platform.accounts");
  const tClients = useTranslations("platform.clients");
  const tPlan = useTranslations("accounts.agreement.plan");
  const tService = useTranslations("finance.service");
  const tInterval = useTranslations("finance.interval");
  const locale = useLocale();
  const toast = useToast();
  const worthText = useWorthText();
  const { sources, scope } = usePlatformData();
  const { start, dialogs } = useSubscriptionActions(reload);
  const n = (value: number) => formatNumber(value, locale);

  const all = useMemo(
    () => (books === null ? [] : contractRows(books.accounts, books.deals, sources.dues, sources.clients, { scope, product, search })),
    [books, sources, scope, product, search],
  );
  const plans = useMemo(() => PLANS.filter((plan) => all.some((row) => row.account?.plan === plan)), [all]);
  const filter = [...NEEDS, ...PLANS].find((key) => key === state) ?? null;
  const rows = useMemo(
    () =>
      all.filter((row) =>
        filter === null
          ? true
          : filter === "unagreed" || filter === "trial"
            ? row.state === filter
            : filter === "late"
              ? (row.account?.has_overdue ?? false)
              : row.state === "agreed" && row.account?.plan === filter,
      ),
    [all, filter],
  );

  const planText = (row: ContractRow) =>
    row.state === "unagreed"
      ? tClients("noAgreement")
      : row.state === "trial"
        ? (row.trialDays ?? 0) < 0
          ? t("trialOver")
          : t("trialLeft", { count: row.trialDays ?? 0, n: n(row.trialDays ?? 0) })
        : row.account?.plan
          ? tPlan(row.account.plan)
          : row.worth.cycles.map((cycle) => tInterval(cycle.interval)).join(" + ");

  const columns: PfColumn<ContractRow>[] = [
    {
      key: "client",
      label: tClients("column.client"),
      cell: (row) => (
        <PfPerson
          name={row.name}
          home={row.client === undefined ? null : homeScope(row.client)}
          subdomain={row.client?.subdomain ?? null}
          owner={row.client?.owner_name ?? null}
          href={accountHref({ id: row.id, academy_id: row.academyId })}
        />
      ),
    },
    {
      key: "service",
      label: t("column.service"),
      cell: (row) => {
        if (row.services.length > 0) return row.services.map((service) => tService(service)).join(" + ");
        const home = row.client === undefined ? null : homeScope(row.client);
        return home === null ? "—" : tClients(`kind.${home}`);
      },
    },
    {
      key: "worth",
      label: t("column.worth"),
      cell: (row) => {
        if (row.state !== "agreed") {
          return row.suggested === null ? "—" : <small>{t("soldAt", { amount: `${moneyText([row.suggested.money], locale)} / ${t(`per.${row.suggested.interval}`)}` })}</small>;
        }
        const off = discountPct(row.account?.rec_amount_minor, row.account?.rec_list_amount_minor);
        return (
          <>
            {worthText(row.worth)}
            {off !== null && row.services.includes(row.account!.rec_service!) && <small>{t("discount", { pct: n(off) })}</small>}
          </>
        );
      },
    },
    {
      key: "status",
      label: t("column.status"),
      cell: (row) => <PfTag tone={row.state === "unagreed" ? "red" : row.state === "trial" ? "orange" : "gray"}>{planText(row)}</PfTag>,
    },
    {
      key: "action",
      label: tClients("column.action"),
      cell: (row) =>
        row.client && (
          <button
            type="button"
            className="pf-btn"
            onClick={() => start({ ...row.client!, account: row.client!.account ?? null, book: row.account }, "agree")}
            data-testid={`agree-${row.academyId}`}
          >
            {t(row.state === "agreed" ? "changeAgreement" : "setAgreement")}
          </button>
        ),
    },
  ];

  const save = () =>
    exportRowsToExcel({
      fileName: t("tab.contracts"),
      sheetName: t("tab.contracts"),
      rightToLeft: locale === "ar",
      rows,
      columns: [
        { header: tClients("column.client"), value: (row) => row.name },
        { header: t("column.service"), value: (row) => row.services.map((service) => tService(service)).join(" + ") },
        { header: t("column.worth"), value: (row) => (row.state === "agreed" ? worthText(row.worth) : "") },
        { header: t("column.status"), value: planText },
        { header: t("column.next"), value: (row) => row.account?.next_due_on ?? "" },
        { header: tClients("column.owed"), value: (row) => moneyText(mapMoney(row.account?.overdue), locale) },
        { header: t("column.received"), value: (row) => moneyText(mapMoney(row.account?.received), locale) },
        { header: tClients("export.phone"), value: (row) => row.phone ?? row.client?.owner_phone ?? "" },
      ],
    }).catch(() => toast.error(t("exportFailed")));

  return (
    <PfPanel data-testid="contracts">
      <MoneyTools search={search} product={product} set={set}>
        <PfSelect aria-label={t("contracts.all")} value={filter ?? ""} onChange={(e) => set({ state: e.target.value })} data-testid="contracts-state">
          <option value="">{t("contracts.all")}</option>
          {NEEDS.map((key) => (
            <option key={key} value={key}>
              {t(`contracts.${key}`)}
            </option>
          ))}
          {plans.map((plan) => (
            <option key={plan} value={plan}>
              {tPlan(plan)}
            </option>
          ))}
        </PfSelect>
        <button type="button" className="pf-btn" disabled={rows.length === 0} onClick={() => void save()} data-testid="contracts-export">
          <Download size={17} aria-hidden />
          {t("export")}
        </button>
      </MoneyTools>
      <PfTable
        data-testid="contracts-table"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        href={(row) => accountHref({ id: row.id, academy_id: row.academyId })}
        resetKey={`${scope}|${product}|${filter}|${search}`}
        page={page}
        onPage={(next) => set({ page: next === 0 ? "" : String(next) })}
        empty={<MoneyEmpty known={books !== null} failed={failed} none={t("noContracts")} retry={reload} />}
      />
      {dialogs}
    </PfPanel>
  );
}
