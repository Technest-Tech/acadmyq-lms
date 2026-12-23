"use client";

import { Download } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo } from "react";
import { useToast } from "@/components/ui/toast";
import { exportRowsToExcel } from "@/lib/export-excel";
import { formatNumber } from "@/lib/money";
import { SALES_KINDS, SALES_SOURCES, SALES_STAGES, type SalesLead } from "@/lib/sales-api";
import { dayText, longDay, momentText } from "../format";
import { PfEmpty, PfPanel, PfQuery, PfSelect, PfTag } from "../parts";
import { usePlatformData } from "../platform-data";
import { PfTable, type PfColumn } from "../table";
import { useTeam } from "../use-team";
import { atStage, leadsOf, STAGE_TONE } from "./rules";
import type { Leads } from "./use-leads";

export interface LeadsTabProps {
  data: Leads;
  /** «الحسابات التجريبية»: the same table, of those trying the system. */
  trials: boolean;
  address: Record<"q" | "product" | "stage" | "source" | "page", string>;
  set: (patch: Partial<Record<"q" | "product" | "stage" | "source" | "page" | "lead", string>>) => void;
}

/** «فرص البيع»: who asked about the system, who is owed a message, and what became of their trial. */
export function LeadsTab({ data, trials, address, set }: LeadsTabProps) {
  const t = useTranslations("platform.sales");
  const tPanel = useTranslations("platform");
  const locale = useLocale();
  const toast = useToast();
  const team = useTeam();
  const { sources, scope } = usePlatformData();

  const kind = scope === "all" ? (SALES_KINDS.find((key) => key === address.product) ?? null) : null;
  const source = SALES_SOURCES.find((key) => key === address.source) ?? null;
  const stage = address.stage === "due" ? "due" : (SALES_STAGES.find((key) => key === address.stage) ?? null);
  const here = useMemo(() => leadsOf(data.leads ?? [], { scope, trials, kind, source, search: address.q }), [data.leads, scope, trials, kind, source, address.q]);
  const rows = useMemo(() => atStage(here, stage), [here, stage]);
  const holders = useMemo(() => new Map((sources.company?.marks ?? []).map((mark) => [mark.item, mark.member_id])), [sources.company]);
  const owner = (lead: SalesLead) => team.nameOf(holders.get(`lead:${lead.id}`) ?? null);
  const short = (day: string) => dayText(day, locale, { day: "numeric", month: "long" });
  const counted = (label: string, key: typeof stage) => `${label} (${formatNumber(atStage(here, key).length, locale)})`;

  const trialText = ({ trial }: SalesLead): string => {
    if (trial === null) return t("trialState.none");
    if (trial.status !== "READY") return t(`trialState.${trial.status}`);
    return trial.last_login_at === null ? t("trial.neverOpened") : momentText(trial.last_login_at, locale);
  };

  const columns: PfColumn<SalesLead>[] = [
    {
      key: "lead",
      label: t("column.lead"),
      cell: (lead) => (
        <>
          {lead.academy_name ?? lead.name}
          {lead.academy_name !== null && <small>{lead.name}</small>}
        </>
      ),
    },
    { key: "product", label: t("column.product"), cell: (lead) => t(`kind.${lead.kind}`) },
    { key: "stage", label: t("column.stage"), cell: (lead) => <PfTag tone={STAGE_TONE[lead.stage]}>{t(`stage.${lead.stage}`)}</PfTag> },
    { key: "source", label: t("column.source"), cell: (lead) => t(`source.${lead.source}`) },
    {
      key: "follow",
      label: t("column.follow"),
      cell: (lead) => (
        <>
          {lead.follow_up_on === null ? "—" : lead.follow_up_due ? <PfTag tone="orange">{short(lead.follow_up_on)}</PfTag> : short(lead.follow_up_on)}
          {lead.last_contact_at !== null && <small>{t("lastAt", { day: longDay(lead.last_contact_at, locale) })}</small>}
        </>
      ),
    },
    { key: "owner", label: t("column.owner"), cell: owner },
    {
      key: "trial",
      label: t("column.trial"),
      cell: (lead) => (
        <>
          {trialText(lead)}
          {lead.trial?.status === "READY" && lead.trial.expires_at !== null && <small>{t("until", { day: longDay(lead.trial.expires_at, locale) })}</small>}
        </>
      ),
    },
  ];

  const save = () =>
    exportRowsToExcel({
      fileName: t("export.file"),
      sheetName: t(trials ? "tab.trials" : "tab.leads"),
      rightToLeft: locale === "ar",
      rows,
      columns: [
        { header: t("form.name"), value: (lead) => lead.name },
        { header: t("form.academy"), value: (lead) => lead.academy_name ?? "" },
        { header: t("form.phone"), value: (lead) => lead.phone ?? "" },
        { header: t("form.handle"), value: (lead) => lead.handle ?? "" },
        { header: t("column.product"), value: (lead) => t(`kind.${lead.kind}`) },
        { header: t("form.students"), value: (lead) => lead.students_count, numeric: true },
        { header: t("column.source"), value: (lead) => t(`source.${lead.source}`) },
        { header: t("column.stage"), value: (lead) => t(`stage.${lead.stage}`) },
        { header: t("form.offer"), value: (lead) => lead.offer ?? "" },
        { header: t("column.follow"), value: (lead) => lead.follow_up_on ?? "" },
        { header: t("lastContact"), value: (lead) => lead.last_contact_at ?? "" },
        { header: t("column.owner"), value: owner },
        { header: t("form.note"), value: (lead) => lead.note ?? "" },
      ],
    }).catch(() => toast.error(tPanel("accounts.exportFailed")));

  return (
    <PfPanel data-testid="leads">
      <div className="pf-tools">
        <PfQuery value={address.q} onChange={(q) => set({ q })} placeholder={t("search")} data-testid="sales-search" />
        {scope === "all" && (
          <PfSelect aria-label={t("allProducts")} value={kind ?? ""} onChange={(e) => set({ product: e.target.value })} data-testid="leads-product">
            <option value="">{t("allProducts")}</option>
            {SALES_KINDS.map((key) => (
              <option key={key} value={key}>
                {t(`kind.${key}`)}
              </option>
            ))}
          </PfSelect>
        )}
        <PfSelect aria-label={t("allStages")} value={stage ?? ""} onChange={(e) => set({ stage: e.target.value })} data-testid="leads-stage">
          <option value="">{counted(t("allStages"), null)}</option>
          <option value="due">{counted(t("due"), "due")}</option>
          {SALES_STAGES.map((key) => (
            <option key={key} value={key}>
              {counted(t(`stage.${key}`), key)}
            </option>
          ))}
        </PfSelect>
        <PfSelect aria-label={t("allSources")} value={source ?? ""} onChange={(e) => set({ source: e.target.value })} data-testid="leads-source">
          <option value="">{t("allSources")}</option>
          {SALES_SOURCES.map((key) => (
            <option key={key} value={key}>
              {t(`source.${key}`)}
            </option>
          ))}
        </PfSelect>
        <button type="button" className="pf-btn" disabled={rows.length === 0} onClick={() => void save()} data-testid="leads-export">
          <Download size={17} aria-hidden />
          {tPanel("accounts.export")}
        </button>
      </div>
      <PfTable
        columns={columns}
        rows={rows}
        rowKey={(lead) => lead.id}
        onOpen={(lead) => set({ lead: lead.id })}
        resetKey={`${trials}|${scope}|${kind}|${stage}|${source}|${address.q}`}
        page={Number(address.page) || 0}
        onPage={(next) => set({ page: next === 0 ? "" : String(next) })}
        empty={
          <PfEmpty title={data.leads !== null ? (data.leads.length === 0 ? t("noneYet") : tPanel("none")) : data.failed ? t("failed") : tPanel("loading")}>
            {data.failed && (
              <button type="button" className="pf-btn" onClick={data.read}>
                {tPanel("today.retry")}
              </button>
            )}
          </PfEmpty>
        }
        data-testid="leads-table"
      />
    </PfPanel>
  );
}
