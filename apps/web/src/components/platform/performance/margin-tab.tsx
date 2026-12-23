"use client";

import { ArrowUpDown, Download, Pencil } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { clientTabHref } from "@/components/clients/client-summary";
import { useToast } from "@/components/ui/toast";
import { exportRowsToExcel } from "@/lib/export-excel";
import { ClientCostDialog } from "../client-cost";
import { clientRows, matchesSearch } from "../clients";
import { moneyText } from "../format";
import { PfEmpty, PfPanel, PfQuery, PfTag } from "../parts";
import { HealthTag } from "../person";
import { usePlatformData } from "../platform-data";
import { PfTable, type PfColumn } from "../table";
import { HOME, margins, type Books, type MarginRow } from "./performance";

/** «هامش كل عميل»: what each client brought in this month against what it costs to run. */
export function MarginTab({
  books,
  month,
  monthName,
  search,
  highest,
  page,
  set,
}: {
  books: Books | null;
  month: string;
  monthName: string;
  search: string;
  highest: boolean;
  page: number;
  set: (patch: Partial<Record<"q" | "order" | "page", string>>) => void;
}) {
  const t = useTranslations("platform.performance.margin");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const toast = useToast();
  const { sources, scope } = usePlatformData();
  const [costing, setCosting] = useState<{ id: string; name: string } | null>(null);
  const all = useMemo(
    () => (books === null ? [] : margins(clientRows(sources.clients, sources.attention, sources.lms), books, scope, month, highest)),
    [books, sources, scope, month, highest],
  );
  const rows = useMemo(() => all.filter(({ row }) => matchesSearch(row.client, search)), [all, search]);
  const egp = (minor: number) => moneyText([{ currency: HOME, minor }], locale);

  const columns: PfColumn<MarginRow>[] = [
    { key: "client", label: t("column.client"), cell: ({ row }) => <Link href={clientTabHref(row.client.id, "overview")}>{row.client.name}</Link> },
    { key: "income", label: t("column.income"), cell: ({ income }) => egp(income) },
    {
      key: "cost",
      label: t("column.cost"),
      cell: ({ row, cost }) =>
        cost === "elsewhere" ? (
          <small>{t("elsewhere")}</small>
        ) : (
          <button type="button" className="pf-link" onClick={() => setCosting({ id: row.client.id, name: row.client.name })} aria-label={t("edit", { name: row.client.name })} data-testid={`cost-${row.client.id}`}>
            {cost === null ? t("unknown") : egp(cost)}
            <Pencil size={13} aria-hidden />
          </button>
        ),
    },
    { key: "net", label: t("column.net"), cell: ({ net }) => (net === null ? "—" : <PfTag tone={net < 0 ? "red" : "green"}>{egp(net)}</PfTag>) },
    { key: "state", label: t("column.state"), cell: ({ row }) => <HealthTag status={row.status} trouble={row.trouble} /> },
  ];

  const save = () =>
    void exportRowsToExcel({
      fileName: `${t("file")}-${month}`,
      sheetName: monthName,
      rightToLeft: locale === "ar",
      rows,
      columns: [
        { header: t("column.client"), value: ({ row }) => row.client.name },
        { header: t("column.income"), value: ({ income }) => income / 100, numeric: true },
        { header: t("column.cost"), value: ({ cost }) => (typeof cost === "number" ? cost / 100 : null), numeric: true },
        { header: t("column.net"), value: ({ net }) => (net === null ? null : net / 100), numeric: true },
      ],
    }).catch(() => toast.error(tPanel("accounts.exportFailed")));

  return (
    <PfPanel data-testid="margin">
      <div className="pf-tools">
        <PfQuery value={search} onChange={(q) => set({ q })} placeholder={tPanel("clients.search")} data-testid="margin-search" />
        <button type="button" className="pf-btn" onClick={() => set({ order: highest ? "" : "high", page: "" })} data-testid="margin-order">
          <ArrowUpDown size={17} aria-hidden />
          {t(highest ? "highest" : "lowest")}
        </button>
        <button type="button" className="pf-btn" disabled={rows.length === 0} onClick={save} data-testid="margin-export">
          <Download size={17} aria-hidden />
          {tPanel("accounts.export")}
        </button>
      </div>
      <div className="pf-notice">{t("notice", { month: monthName })}</div>
      <PfTable
        data-testid="margin-table"
        columns={columns}
        rows={rows}
        rowKey={({ row }) => row.client.id}
        href={({ row }) => clientTabHref(row.client.id, "overview")}
        resetKey={`${scope}|${search}|${highest}`}
        page={page}
        onPage={(next) => set({ page: next === 0 ? "" : String(next) })}
        empty={<PfEmpty title={books === null ? tPanel("loading") : tPanel("none")} />}
      />
      {costing !== null && <ClientCostDialog client={costing} onClose={() => setCosting(null)} />}
    </PfPanel>
  );
}
