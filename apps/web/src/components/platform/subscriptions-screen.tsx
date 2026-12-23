"use client";

import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { clientTabHref, planTotals } from "@/components/clients/client-summary";
import type { FinanceInterval } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { clientRows, filterRows, inPeriodTab, owedByClient, PERIOD_TABS, type ClientRow, type PeriodTab } from "./clients";
import { owedText } from "./clients-screen";
import { DraftsDialog, useDrafts, type Draft } from "./drafts-dialog";
import { dayOf, longDay, moneyText } from "./format";
import { PageHead } from "./page-head";
import { PfEmpty, PfPanel, PfQuery, PfTabs, PfTag } from "./parts";
import { PfPerson, StatusTag } from "./person";
import { deskToday, usePlatformData } from "./platform-data";
import { homeScope } from "./scope";
import { stepOf, useSubscriptionActions, type Subscriber } from "./subscription-actions";
import { PfTable, type PfColumn } from "./table";
import { useAddress } from "./use-address";
import { sumMoney } from "./work";

const CYCLES: readonly FinanceInterval[] = ["MONTHLY", "QUARTERLY", "SEMI_ANNUAL", "YEARLY"];

/** «الاشتراكات»: every client by when its trial or paid period ends, and the one step each is waiting for. */
export function SubscriptionsScreen() {
  const t = useTranslations("platform.subscriptions");
  const tClients = useTranslations("platform.clients");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const { sources, known, failed, scope, now, refresh } = usePlatformData();
  const [address, setAddress] = useAddress(["tab", "q", "page"]);
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const draftsOf = useDrafts();
  const { start, dialogs } = useSubscriptionActions(refresh);
  const tab: PeriodTab = PERIOD_TABS.find((key) => key === address.tab) ?? "all";
  const today = sources.dues?.today ?? deskToday(now);

  const rows = useMemo(() => {
    const owed = sources.dues === null ? null : owedByClient(sources.dues.late, sources.clients, scope);
    return filterRows(clientRows(sources.clients, sources.attention, sources.lms, owed), scope, {
      search: address.q,
      product: null,
      status: null,
      sort: "end",
    }).filter((row) => inPeriodTab(row, tab, today));
  }, [sources, scope, address.q, tab, today]);

  const columns: PfColumn<ClientRow>[] = [
    {
      key: "client",
      label: tClients("column.client"),
      cell: ({ client, home }) => (
        <PfPerson name={client.name} home={home} subdomain={client.subdomain} owner={client.owner_name} href={clientTabHref(client.id, "subscription")} />
      ),
    },
    { key: "status", label: t("status"), cell: (row) => <StatusTag status={row.status} /> },
    {
      key: "end",
      label: tClients("column.end"),
      cell: ({ end }) => (end === null ? "—" : <PfTag tone={dayOf(end) < today ? "red" : "gray"}>{longDay(end, locale)}</PfTag>),
    },
    { key: "owed", label: tClients("column.owed"), cell: (row) => owedText(row, locale) },
    {
      key: "step",
      label: tClients("column.action"),
      cell: ({ client }) => {
        const subscriber: Subscriber = { ...client, account: client.account ?? null };
        return (
          <button type="button" className="pf-btn" onClick={() => start(subscriber)} data-testid={`step-${client.id}`}>
            {t(`step.${stepOf(subscriber)}`)}
          </button>
        );
      },
    },
  ];

  return (
    <>
      <PageHead title={tPanel("section.subscriptions")} sub={tPanel(`scope.${scope}`)} />
      <div className="pf-ui pf-pile" data-testid="subscriptions">
        <PfTabs
          label={tPanel("section.subscriptions")}
          current={tab}
          tabs={PERIOD_TABS.map((key) => ({ key, label: t(`tab.${key}`), href: key === "all" ? "/admin/subscriptions" : `/admin/subscriptions?tab=${key}` }))}
          onPick={(key) => setAddress({ tab: key === "all" ? "" : key, page: "" })}
        />
        {tab === "all" && <CycleTotals />}
        <PfPanel>
          <div className="pf-tools">
            <PfQuery value={address.q} onChange={(q) => setAddress({ q })} placeholder={tClients("search")} data-testid="subscriptions-search" />
            <button type="button" className="pf-btn" disabled={rows.length === 0} onClick={() => setDrafts(draftsOf(rows))} data-testid="subscriptions-drafts">
              {t("drafts")}
            </button>
          </div>
          {failed.includes("clients") && (
            <div className="pf-tools">
              <div className="pf-note" role="alert" style={{ flex: 1 }}>
                <span>{tClients("failed")}</span>
                <button type="button" onClick={refresh}>
                  {tPanel("today.retry")}
                </button>
              </div>
            </div>
          )}
          <PfTable
            data-testid="subscriptions-table"
            columns={columns}
            rows={rows}
            rowKey={(row) => row.client.id}
            href={(row) => clientTabHref(row.client.id, "subscription")}
            resetKey={`${scope}|${tab}|${address.q}`}
            page={Number(address.page) || 0}
            onPage={(page) => setAddress({ page: page === 0 ? "" : String(page) })}
            empty={<PfEmpty title={known.has("clients") ? tPanel("none") : failed.includes("clients") ? tClients("failed") : tPanel("loading")} />}
          />
        </PfPanel>
      </div>
      {drafts !== null && <DraftsDialog drafts={drafts} onClose={() => setDrafts(null)} />}
      {dialogs}
    </>
  );
}

/** What the agreements bring in, by how often each client pays: the question the clients page used to answer in cards. */
function CycleTotals() {
  const t = useTranslations("platform.subscriptions");
  const tInterval = useTranslations("finance.interval");
  const locale = useLocale();
  const { sources, scope } = usePlatformData();
  const mine = useMemo(
    // By what each client IS, so a school with a WhatsApp add-on is counted once, at its own price.
    () => sources.clients.filter((client) => scope === "all" || homeScope(client) === scope),
    [sources.clients, scope],
  );
  const totals = useMemo(() => planTotals(mine), [mine]);
  const money = (map: Record<string, number>) =>
    moneyText(sumMoney(Object.entries(map).map(([currency, minor]) => ({ currency, minor: Math.round(minor) }))), locale);
  const used = CYCLES.filter((cycle) => totals[cycle].clients > 0);
  if (used.length === 0) return null;

  const month: Record<string, number> = {};
  for (const cycle of used) for (const [currency, minor] of Object.entries(totals[cycle].perMonth)) month[currency] = (month[currency] ?? 0) + minor;
  const suspended = CYCLES.reduce((sum, cycle) => sum + totals[cycle].suspended, 0);

  return (
    <div className="pf-notice" data-testid="cycle-totals">
      {[
        ...used.map((cycle) =>
          t("cycle", { cycle: tInterval(cycle), count: totals[cycle].clients, n: formatNumber(totals[cycle].clients, locale), amount: money(totals[cycle].perCycle) }),
        ),
        // Everyone paying by the month: the sum above already is the month's.
        ...(used.length > 1 || used[0] !== "MONTHLY" ? [t("perMonth", { amount: money(month) })] : []),
        ...(suspended > 0 ? [t("suspendedOut", { count: suspended, n: formatNumber(suspended, locale) })] : []),
      ].join(" · ")}
    </div>
  );
}
