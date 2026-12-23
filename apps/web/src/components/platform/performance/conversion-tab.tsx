"use client";

import { useLocale, useTranslations } from "next-intl";
import { useMemo } from "react";
import { formatNumber } from "@/lib/money";
import { SALES_STAGES } from "@/lib/sales-api";
import { accountsHref } from "../accounts/books";
import { clientRows, inPeriodTab, matchesStatus } from "../clients";
import { PfDetail, PfMore, PfPanel } from "../parts";
import { usePlatformData } from "../platform-data";
import { useLeads } from "../sales/use-leads";
import { belongsTo } from "../scope";
import type { FinanceLedgerRow } from "../types";
import { funnel, paymentsIn } from "./performance";

/** «التحويل والاحتفاظ»: where the leads stand, and which clients may leave unless somebody calls. */
export function ConversionTab({ ledger, today, monthName }: { ledger: readonly FinanceLedgerRow[] | null; today: string; monthName: string }) {
  const t = useTranslations("platform.performance.conversion");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const { sources, known, scope } = usePlatformData();
  const { leads } = useLeads();
  const { clients } = sources;
  const chances = useMemo(() => (leads === null ? null : funnel(leads, scope)), [leads, scope]);
  const rows = useMemo(() => clientRows(clients, null, []).filter((row) => belongsTo(row.client, scope)), [clients, scope]);
  const month = today.slice(0, 7);
  const renewed = useMemo(
    () => (ledger === null ? null : paymentsIn(ledger, clients, scope).filter((p) => p.kind === "SUBSCRIPTION" && p.paid_on.startsWith(month)).length),
    [ledger, clients, scope, month],
  );
  const n = (value: number) => formatNumber(value, locale);
  const count = (test: (row: (typeof rows)[number]) => boolean) => (known.has("clients") ? n(rows.filter(test).length) : "—");

  return (
    <div className="pf-two">
      <PfPanel title={t("leads")} action={<PfMore href="/admin/sales">{tPanel("section.sales")}</PfMore>} data-testid="conversion-leads">
        <div className="pf-pad">
          {SALES_STAGES.map((stage) => (
            <PfDetail key={stage} label={tPanel(`sales.stage.${stage}`)} action={<PfMore href={`/admin/sales?stage=${stage}`}>{t("show")}</PfMore>} data-testid={`stage-${stage}`}>
              {chances === null ? "—" : n(chances.stages[stage] ?? 0)}
            </PfDetail>
          ))}
        </div>
      </PfPanel>
      <PfPanel title={t("follow")} data-testid="conversion-follow">
        <div className="pf-pad">
          <PfDetail label={t("unstarted")} action={<PfMore href="/admin/clients?status=unstarted">{t("toFollow")}</PfMore>} data-testid="follow-unstarted">
            {count((row) => matchesStatus(row, "unstarted"))}
          </PfDetail>
          <PfDetail label={t("suspended")} action={<PfMore href="/admin/clients?status=SUSPENDED">{t("toAccounts")}</PfMore>} data-testid="follow-suspended">
            {count((row) => row.status === "SUSPENDED")}
          </PfDetail>
          <PfDetail label={t("ended")} action={<PfMore href="/admin/subscriptions?tab=ended">{t("toReview")}</PfMore>} data-testid="follow-ended">
            {count((row) => inPeriodTab(row, "ended", today))}
          </PfDetail>
          <PfDetail label={t("renewed", { month: monthName })} action={<PfMore href={accountsHref("payments", month)}>{t("toPayments")}</PfMore>} data-testid="follow-renewed">
            {renewed === null ? "—" : n(renewed)}
          </PfDetail>
          <small>{t("note")}</small>
        </div>
      </PfPanel>
    </div>
  );
}
