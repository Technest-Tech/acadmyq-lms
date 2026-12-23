"use client";

import { Download } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { accountHref } from "@/components/finance/account-format";
import { useToast } from "@/components/ui/toast";
import { listFinancePayments } from "@/lib/api";
import { exportRowsToExcel } from "@/lib/export-excel";
import { formatNumber } from "@/lib/money";
import { dayText, longDay, moneyText } from "../format";
import { PfPanel, PfSelect } from "../parts";
import { everyPage, usePlatformData } from "../platform-data";
import { PfTable, type PfColumn } from "../table";
import type { FinanceLedgerRow } from "../types";
import { MoneyEmpty, MoneyTools, type MoneyTabProps } from "./accounts-screen";
import { paymentMoney, paymentRows } from "./books";
import { PaymentDetails } from "./payment-details";

/** The whole ledger, however long: its sums are of everything the filters keep, not of a page. */
const LEDGER_PAGES = 200;

/** «المدفوعات»: every payment received, the latest first. */
export function PaymentsTab({ search, product, state, page, set, reload }: MoneyTabProps) {
  const t = useTranslations("platform.accounts");
  const tMoney = useTranslations("platform.file.money");
  const tFinance = useTranslations("finance");
  const locale = useLocale();
  const toast = useToast();
  const { sources, scope, now } = usePlatformData();
  const [ledger, setLedger] = useState<FinanceLedgerRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<FinanceLedgerRow | null>(null);
  const round = useRef(0);

  const read = useCallback(async () => {
    const mine = ++round.current;
    try {
      const rows = await everyPage((next) => listFinancePayments({ page: next, pageSize: 100 }), LEDGER_PAGES);
      if (mine !== round.current) return;
      setLedger(rows);
      setFailed(false);
    } catch {
      if (mine === round.current) setFailed(true);
    }
  }, []);
  useEffect(() => {
    void read();
  }, [read, now]);

  const month = /^\d{4}-\d{2}$/.test(state) ? state : null;
  const months = useMemo(
    () => [...new Set([...(ledger ?? []).map((row) => row.month), ...(month === null ? [] : [month])])].sort().reverse(),
    [ledger, month],
  );
  const { clients } = sources;
  const names = useMemo(() => new Map(clients.flatMap((c) => (c.account ? [[c.account.id, c] as const] : []))), [clients]);
  const nameOf = (row: FinanceLedgerRow) => names.get(row.client_id)?.name ?? row.client_name;
  const hrefOf = (row: FinanceLedgerRow) => accountHref({ id: row.client_id, academy_id: names.get(row.client_id)?.id });
  const rows = useMemo(
    () =>
      paymentRows(ledger ?? [], clients, {
        scope,
        product,
        month,
        search,
        words: (row) => [row.deal_title, row.reference ?? "", row.note ?? "", row.currency, tFinance(`method.${row.method}`), tFinance(`service.${row.service}`), tFinance(`kind.${row.kind}`)],
      }),
    [ledger, clients, scope, product, month, search, tFinance],
  );
  const amount = (row: FinanceLedgerRow) => moneyText([{ currency: row.currency, minor: row.amount_minor }], locale);

  const columns: PfColumn<FinanceLedgerRow>[] = [
    {
      key: "payment",
      label: tMoney("payment"),
      cell: (row) => (
        <>
          {tFinance(`service.${row.service}`)}
          {row.reference && (
            <small>
              <bdi>{row.reference}</bdi>
            </small>
          )}
        </>
      ),
    },
    { key: "client", label: tMoney("client"), cell: nameOf },
    { key: "method", label: tMoney("method"), cell: (row) => tFinance(`method.${row.method}`) },
    { key: "date", label: tMoney("date"), cell: (row) => longDay(row.paid_on, locale) },
    { key: "amount", label: tMoney("amount"), cell: amount },
  ];

  const save = () =>
    exportRowsToExcel({
      fileName: t("tab.payments"),
      sheetName: t("tab.payments"),
      rightToLeft: locale === "ar",
      rows,
      columns: [
        { header: tMoney("date"), value: (row) => row.paid_on },
        { header: tMoney("client"), value: nameOf },
        { header: tFinance("payments.columns.deal"), value: (row) => row.deal_title },
        { header: t("column.service"), value: (row) => tFinance(`service.${row.service}`) },
        { header: tFinance("deals.columns.kind"), value: (row) => tFinance(`kind.${row.kind}`) },
        { header: tFinance("deals.columns.currency"), value: (row) => row.currency },
        { header: tMoney("amount"), value: (row) => row.amount_minor / 100, numeric: true },
        { header: tMoney("method"), value: (row) => tFinance(`method.${row.method}`) },
        { header: tMoney("reference"), value: (row) => row.reference ?? "" },
        { header: tMoney("note"), value: (row) => row.note ?? "" },
      ],
    }).catch(() => toast.error(t("exportFailed")));

  return (
    <PfPanel data-testid="payments">
      <MoneyTools search={search} product={product} set={set}>
        <PfSelect aria-label={t("allTime")} value={month ?? ""} onChange={(e) => set({ state: e.target.value })} data-testid="payments-month">
          <option value="">{t("allTime")}</option>
          {months.map((key) => (
            <option key={key} value={key}>
              {dayText(`${key}-01`, locale, { month: "long", year: "numeric" })}
            </option>
          ))}
        </PfSelect>
        <button type="button" className="pf-btn" disabled={rows.length === 0} onClick={() => void save()} data-testid="payments-export">
          <Download size={17} aria-hidden />
          {t("export")}
        </button>
      </MoneyTools>
      <PfTable
        data-testid="payments-table"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        onOpen={setOpen}
        resetKey={`${scope}|${product}|${month}|${search}`}
        page={page}
        onPage={(next) => set({ page: next === 0 ? "" : String(next) })}
        empty={<MoneyEmpty known={ledger !== null} failed={failed} none={tMoney("noPayments")} retry={() => void read()} />}
      />
      {rows.length > 0 && (
        <div className="pf-pad" data-testid="payments-total">
          {t("total", { count: rows.length, n: formatNumber(rows.length, locale), amount: moneyText(paymentMoney(rows), locale) })}
        </div>
      )}
      {open !== null && (
        <PaymentDetails
          payment={open}
          name={nameOf(open)}
          href={hrefOf(open)}
          onClose={() => setOpen(null)}
          onDeleted={() => {
            setOpen(null);
            void read();
            reload();
          }}
        />
      )}
    </PfPanel>
  );
}
