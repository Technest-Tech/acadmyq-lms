"use client";

import { Banknote, CalendarClock, CalendarDays, Pencil, Plus, Trash2, Wallet } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { accountHref } from "@/components/finance/account-format";
import { DealFormModal } from "@/components/finance/deal-form-modal";
import { daysBetween, todayIso } from "@/components/finance/finance-format";
import { PaymentFormModal } from "@/components/finance/payment-form-modal";
import { ScheduleModal } from "@/components/finance/schedule-modal";
import { useToast } from "@/components/ui/toast";
import { ApiError, deleteFinanceDeal, getFinanceDeal, type FinanceDealPayload, type FinanceInstallment } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { apart, longDay, moneyText } from "../format";
import { PfFormDialog } from "../form-dialog";
import { PageHead } from "../page-head";
import { PfDetail, PfEmpty, PfMetric, PfMore, PfPanel, PfTag, type Tone } from "../parts";
import { PfTable, type PfColumn } from "../table";
import { PaymentsPanel } from "./account-panels";
import { accountsHref } from "./accounts-screen";

const LINE_TONE: Record<string, Tone> = { ACTIVE: "green", COMPLETED: "blue", CANCELLED: "gray" };
const PART_TONE: Record<string, Tone> = { PAID: "green", PARTIAL: "orange", OVERDUE: "red", PENDING: "gray" };

/**
 * One line of an agreement: its instalments with the money already spread over them, every payment against it, and
 * what can be done to it. The server answers each change with the whole page, so nothing is computed here.
 */
export function LinePage({ dealId }: { dealId: string }) {
  const t = useTranslations("platform.accounts");
  const tPanel = useTranslations("platform");
  const tFile = useTranslations("platform.file");
  const tDeal = useTranslations("finance.deal");
  const tFinance = useTranslations("finance");
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const [data, setData] = useState<FinanceDealPayload | null>(null);
  const [error, setError] = useState<"missing" | "failed" | null>(null);
  const [open, setOpen] = useState<"pay" | "edit" | "schedule" | "delete" | null>(null);
  const close = () => setOpen(null);

  const load = useCallback(async () => {
    try {
      setData(await getFinanceDeal(dealId));
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 404 ? "missing" : "failed");
    }
  }, [dealId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (data === null || error === "missing") {
    return (
      <>
        <PageHead title={tPanel("section.accounts")} sub={t("line")} back={accountsHref("contracts")} />
        <div className="pf-ui pf-pile">
          <PfPanel>
            <PfEmpty title={error === "missing" ? t("noLine") : error === "failed" ? t("failed") : tPanel("loading")}>
              {error === "failed" && (
                <button type="button" className="pf-btn" onClick={() => void load()}>
                  {tPanel("today.retry")}
                </button>
              )}
            </PfEmpty>
          </PfPanel>
        </div>
      </>
    );
  }

  const { deal, client, schedule, payments } = data;
  const payer = client === null ? `/admin/accounts/${deal.client_id}` : accountHref(client);
  const n = (value: number) => formatNumber(value, locale);
  const money = (minor: number) => moneyText([{ currency: deal.currency, minor }], locale);
  const recurring = deal.kind === "SUBSCRIPTION";
  const days = deal.next_due_on === null ? null : daysBetween(todayIso(), deal.next_due_on);
  const saved = (payload: FinanceDealPayload) => {
    close();
    setData(payload);
  };

  const columns: PfColumn<FinanceInstallment>[] = [
    { key: "seq", label: tDeal("columns.seq"), cell: (row) => n(row.seq) },
    { key: "due", label: tDeal("columns.dueOn"), cell: (row) => longDay(row.due_on, locale) },
    { key: "amount", label: tDeal("columns.amount"), cell: (row) => money(row.amount_minor) },
    { key: "paid", label: tDeal("columns.paid"), cell: (row) => money(row.paid_minor) },
    { key: "left", label: tDeal("columns.remaining"), cell: (row) => <b>{money(row.remaining_minor)}</b> },
    { key: "status", label: tDeal("columns.status"), cell: (row) => <PfTag tone={PART_TONE[row.status] ?? "gray"}>{tFinance(`installmentStatus.${row.status}`)}</PfTag> },
    { key: "note", label: tDeal("columns.note"), cell: (row) => row.note ?? "" },
  ];

  return (
    <>
      <PageHead
        title={deal.title}
        sub={
          <>
            {[apart(deal.client_name), tFinance(`service.${deal.service}`), recurring && deal.billing_interval ? tFinance(`interval.${deal.billing_interval}`) : tFinance(`kind.${deal.kind}`)].join(" · ")}
            <PfTag tone={LINE_TONE[deal.status] ?? "gray"}>{tFinance(`dealStatus.${deal.status}`)}</PfTag>
          </>
        }
        back={payer}
        action={
          <button type="button" className="pf-btn pf-primary" onClick={() => setOpen("pay")} data-testid="line-pay">
            <Plus size={17} aria-hidden />
            {t("record")}
          </button>
        }
      />
      <div className="pf-ui pf-pile" data-testid="line-page">
        {error === "failed" && (
          <div className="pf-note" role="alert">
            <span>{tFile("stale")}</span>
            <button type="button" onClick={() => void load()}>
              {tPanel("today.retry")}
            </button>
          </div>
        )}
        <div className="pf-metrics">
          <PfMetric
            label={t(recurring ? "lineOf.cycle" : "lineOf.total")}
            value={money(deal.amount_minor)}
            note={t("lineOf.parts", { paid: n(deal.installments_paid), all: n(deal.installments_count) })}
            icon={Wallet}
            data-testid="line-amount"
          />
          <PfMetric
            label={t("column.received")}
            value={money(deal.paid_minor)}
            note={deal.last_paid_on === null ? t("lineOf.noPayment") : t("lineOf.lastPayment", { date: longDay(deal.last_paid_on, locale) })}
            icon={Banknote}
            tone="green"
            data-testid="line-received"
          />
          <PfMetric
            label={t("column.left")}
            value={money(deal.outstanding_minor)}
            note={deal.overdue_minor > 0 ? t("lineOf.late", { amount: money(deal.overdue_minor) }) : t("lineOf.noLate")}
            icon={CalendarClock}
            tone="orange"
            data-testid="line-left"
          />
          <PfMetric
            label={t("column.next")}
            value={deal.next_due_on === null ? "—" : longDay(deal.next_due_on, locale)}
            note={days === null ? t("lineOf.nothingNext") : `${money(deal.next_due_minor)} · ${days < 0 ? t("late", { count: -days, n: n(-days) }) : t("comes", { count: days, n: n(days) })}`}
            icon={CalendarDays}
            tone="violet"
            data-testid="line-next"
          />
        </div>
        <PfPanel
          title={t("lineOf.schedule")}
          action={
            <button type="button" className="pf-btn" onClick={() => setOpen("schedule")} data-testid="line-schedule">
              <CalendarDays size={16} aria-hidden />
              {t("lineOf.editSchedule")}
            </button>
          }
          data-testid="line-parts"
        >
          <PfTable columns={columns} rows={schedule} rowKey={(row) => row.id} limit={12} empty={<PfEmpty title={t("noParts")} />} />
        </PfPanel>
        <PaymentsPanel
          payments={payments.map((payment) => ({
            ...payment,
            deal_title: deal.title,
            service: deal.service,
            kind: deal.kind,
            currency: deal.currency,
            client_id: deal.client_id,
            client_name: deal.client_name,
            month: payment.paid_on.slice(0, 7),
          }))}
          name={deal.client_name}
          onChanged={() => void load()}
        />
        <PfPanel title={t("lineOf.about")} action={<PfMore href={payer}>{t("openAccount")}</PfMore>} data-testid="line-facts">
          <div className="pf-pad">
            <PfDetail label={t("column.client")} hint={[client?.phone && `\u2066${client.phone}\u2069`, client?.email].filter(Boolean).join(" · ")}>
              {deal.client_name}
            </PfDetail>
            <PfDetail label={tDeal("started")}>{longDay(deal.started_on, locale)}</PfDetail>
            {deal.ends_on && <PfDetail label={t("lineOf.ends")}>{longDay(deal.ends_on, locale)}</PfDetail>}
            <PfDetail label={t("lineOf.written")}>{longDay(deal.created_at, locale)}</PfDetail>
            <PfDetail label={tDeal("notes")}>{deal.notes || "—"}</PfDetail>
            <PfDetail
              label={t("lineOf.change")}
              action={
                <span className="pf-acts">
                  <button type="button" className="pf-btn" onClick={() => setOpen("edit")} data-testid="line-edit">
                    <Pencil size={16} aria-hidden />
                    {tFile("edit")}
                  </button>
                  <button type="button" className="pf-btn pf-danger" onClick={() => setOpen("delete")} data-testid="line-delete">
                    <Trash2 size={16} aria-hidden />
                    {t("lineOf.delete")}
                  </button>
                </span>
              }
            />
          </div>
        </PfPanel>
      </div>
      <PaymentFormModal open={open === "pay"} deal={deal} onClose={close} onSaved={saved} />
      <DealFormModal open={open === "edit"} deal={deal} onClose={close} onSaved={saved} />
      <ScheduleModal open={open === "schedule"} payload={data} onClose={close} onSaved={saved} />
      {open === "delete" && (
        <PfFormDialog
          title={t("lineOf.delete")}
          explain={t("lineOf.deleteExplain", { name: apart(deal.title) })}
          submit={t("lineOf.delete")}
          danger
          onSubmit={async () => {
            await deleteFinanceDeal(dealId);
            toast.success(t("lineOf.deleted"));
            router.push(payer);
          }}
          onClose={close}
          data-testid="line-delete-dialog"
        />
      )}
    </>
  );
}
