"use client";

import { Plus } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { addExpense, removeExpense, type CompanyScope } from "@/lib/company-api";
import { formatNumber } from "@/lib/money";
import { dayText, longDay, moneyText } from "../format";
import { PfFormDialog, type PfField } from "../form-dialog";
import { PfDetail, PfEmpty, PfMore, PfPanel, PfSelect } from "../parts";
import { deskToday, usePlatformData } from "../platform-data";
import { SERVICE_SCOPES } from "../scope";
import { PfTable, type PfColumn } from "../table";
import type { CompanyExpense } from "../types";
import { costMonths, costsIn, costSum, wagesIn } from "./rules";

const whole = (value: string) => (/^\d+$/.test(value) ? Number(value) : null);

/**
 * What the company spends, a month at a time: every cost in the accounts, and only the campaigns with what each
 * brought in the sales section. The same lines either way.
 */
export function CostsPanel({ ads = false }: { ads?: boolean }) {
  const t = useTranslations("platform.costs");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const { sources, known, now, scope, keepCompany, refresh } = usePlatformData();
  const desk = sources.company;
  const today = desk?.today ?? deskToday(now);
  const [picked, setPicked] = useState("");
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<CompanyExpense | null>(null);

  const months = useMemo(() => costMonths(desk?.expenses ?? [], today), [desk, today]);
  const month = months.includes(picked) ? picked : today.slice(0, 7);
  const rows = useMemo(() => costsIn(desk?.expenses ?? [], { month, scope, ads }), [desk, month, scope, ads]);
  const egp = (minor: number) => moneyText([{ currency: "EGP", minor }], locale);
  const count = (value: number | null) => (value === null ? "—" : formatNumber(value, locale));
  const monthName = dayText(`${month}-01`, locale, { month: "long" });

  const columns: PfColumn<CompanyExpense>[] = [
    {
      key: "title",
      label: t("column.title"),
      cell: (row) => (
        <>
          {row.title}
          <small>{row.category === "FIXED" ? t("since", { day: longDay(row.spent_on, locale) }) : longDay(row.spent_on, locale)}</small>
        </>
      ),
    },
    { key: "scope", label: t("column.scope"), cell: (row) => tPanel(`scope.${row.scope ?? "all"}`) },
    { key: "amount", label: t("column.amount"), cell: (row) => egp(row.amount_minor) },
    ...(ads
      ? ([
          { key: "leads", label: t("column.leads"), cell: (row) => count(row.leads_count) },
          { key: "customers", label: t("column.customers"), cell: (row) => count(row.customers_count) },
          { key: "each", label: t("column.each"), cell: (row) => (row.customers_count ? egp(Math.round(row.amount_minor / row.customers_count)) : "—") },
        ] satisfies PfColumn<CompanyExpense>[])
      : ([{ key: "category", label: t("column.category"), cell: (row) => t(`category.${row.category}`) }] satisfies PfColumn<CompanyExpense>[])),
  ];

  const scopes = scope === "all" ? (["all", ...SERVICE_SCOPES] as const) : ([scope] as const);
  const fields: PfField[] = [
    { name: "title", label: t("column.title"), maxLength: 160 },
    { name: "amount", label: t("amountEgp"), type: "number", min: 1, dir: "ltr" },
    { name: "scope", label: t("column.scope"), type: "select", value: scopes[0], options: scopes.map((key) => ({ value: key, label: tPanel(`scope.${key}`) })) },
    ...(ads
      ? ([
          { name: "leads", label: t("column.leads"), type: "number", min: 0, value: "0", dir: "ltr" },
          { name: "customers", label: t("newCustomers"), type: "number", min: 0, value: "0", dir: "ltr" },
        ] satisfies PfField[])
      : ([
          {
            name: "category",
            label: t("column.category"),
            type: "select",
            value: "FIXED",
            options: (["FIXED", "VARIABLE"] as const).map((key) => ({ value: key, label: t(`category.${key}`) })),
            hint: t("fixedHint"),
          },
        ] satisfies PfField[])),
    { name: "day", label: t("day"), type: "date", value: today },
  ];

  return (
    <PfPanel
      title={t(ads ? "campaignsOf" : "costsOf", { month: monthName })}
      action={
        <div className="pf-acts">
          {months.length > 1 && (
            <PfSelect aria-label={t("month")} value={month} onChange={(e) => setPicked(e.target.value)} data-testid="costs-month">
              {months.map((key) => (
                <option key={key} value={key}>
                  {dayText(`${key}-01`, locale, { month: "long", year: "numeric" })}
                </option>
              ))}
            </PfSelect>
          )}
          <button type="button" className="pf-btn pf-primary" disabled={desk === null} onClick={() => setAdding(true)} data-testid="costs-add">
            <Plus size={17} aria-hidden />
            {t(ads ? "addCampaign" : "addCost")}
          </button>
        </div>
      }
      data-testid={ads ? "campaigns" : "costs"}
    >
      <PfTable
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        onOpen={setRemoving}
        resetKey={`${month}|${scope}`}
        empty={
          <PfEmpty title={desk !== null ? t(ads ? "noCampaigns" : "noCosts", { month: monthName }) : known.has("company") ? tPanel("loading") : t("unread")}>
            {desk === null && (
              <button type="button" className="pf-btn" onClick={refresh}>
                {tPanel("today.retry")}
              </button>
            )}
          </PfEmpty>
        }
        data-testid="costs-table"
      />
      {desk !== null && (
        <div className="pf-pad">
          <PfDetail label={t("total")} data-testid="costs-total">
            {egp(costSum(rows))}
          </PfDetail>
          {!ads && desk.team_mode && (
            <PfDetail label={t("wages")} action={<PfMore href="/admin/team">{t("toTeam")}</PfMore>} data-testid="costs-wages">
              {scope === "all" ? egp(wagesIn(desk, month)) : t("inWhole")}
            </PfDetail>
          )}
        </div>
      )}
      {adding && (
        <PfFormDialog
          title={t(ads ? "newCampaign" : "newCost")}
          fields={fields}
          submit={t("add")}
          onClose={() => setAdding(false)}
          onSubmit={async ({ title = "", amount = "", scope: of = "all", category, leads = "0", customers = "0", day = today }) => {
            const pounds = Number(amount);
            if (!(Number.isFinite(pounds) && pounds > 0)) throw new Error(t("wrongAmount"));
            const [asked, won] = [whole(leads), whole(customers)];
            if (ads && (asked === null || won === null)) throw new Error(t("wrongCount"));
            if (ads && won! > asked!) throw new Error(t("moreCustomers"));
            keepCompany(
              await addExpense({
                title,
                scope: of === "all" ? null : (of as CompanyScope),
                category: ads ? "MARKETING" : category === "VARIABLE" ? "VARIABLE" : "FIXED",
                amount_minor: Math.round(pounds * 100),
                spent_on: day,
                ...(ads ? { leads_count: asked!, customers_count: won! } : {}),
              }),
            );
            setPicked(day.slice(0, 7));
          }}
          data-testid="costs-form"
        />
      )}
      {removing !== null && (
        <PfFormDialog
          title={t("remove")}
          explain={
            <>
              {removing.title} · {egp(removing.amount_minor)}
              {removing.category === "FIXED" && removing.spent_on.slice(0, 7) < month && (
                <>
                  <br />
                  {t("removeFixed", { month: monthName })}
                </>
              )}
            </>
          }
          fields={[{ name: "why", label: t("why"), type: "area", maxLength: 300 }]}
          submit={t("removeDo")}
          danger
          onClose={() => setRemoving(null)}
          onSubmit={async ({ why = "" }) => keepCompany(await removeExpense(removing.id, month, why))}
          data-testid="costs-remove"
        />
      )}
    </PfPanel>
  );
}
