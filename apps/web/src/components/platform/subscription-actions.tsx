"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { AgreementFormModal, type AgreementTarget } from "@/components/finance/agreement-form-modal";
import { ClientPaymentModal, type PayerFacts } from "@/components/finance/client-payment-modal";
import { useToast } from "@/components/ui/toast";
import {
  activateClientModule,
  ApiError,
  getPlatformSettings,
  renewClientModule,
  type AccountSummary,
  type ClientType,
  type FinanceClientRow,
  type ModuleCode,
} from "@/lib/api";
import { PfFormDialog } from "./form-dialog";
import { longDay } from "./format";

/** What the actions below need to know about a client: a row of the list and an open file both have it. */
export interface Subscriber {
  id: string;
  name: string;
  client_type: ClientType;
  modules: ReadonlyArray<{
    module: ModuleCode;
    status: string;
    is_trial: boolean;
    trial_end: string | null;
    current_period_end: string | null;
    billing_interval: "MONTHLY" | "YEARLY";
    total_cost_minor: number;
    currency: string;
  }>;
  account: AccountSummary | null;
  /** The whole account, where it was read: changing an agreement starts from it. */
  book?: FinanceClientRow | null;
  /** The service whose period a renewal moves, when it is not the course platform's own (an old client's). */
  renews?: ModuleCode;
}

/**
 * The one thing a subscription is waiting for. A trial is started; a course platform's paid period is
 * renewed by hand; everyone else's period moves on when their payment is recorded, so that is their renewal;
 * and a paying client with no agreement needs one before anything can fall due.
 */
export type SubscriptionStep = "activate" | "renew" | "pay" | "agree";

export function stepOf(client: Subscriber): SubscriptionStep {
  const live = client.modules.filter((m) => m.status === "ACTIVE");
  if (live.some((m) => m.is_trial)) return "activate";
  if (client.client_type === "LMS" && live.some((m) => m.module === "LMS")) return "renew";
  return client.account === null ? "agree" : "pay";
}

const periodOf = (client: Subscriber): ModuleCode => client.renews ?? "LMS";

const payer = ({ account, name }: Subscriber): PayerFacts | null =>
  account && {
    id: account.id,
    name,
    academy_name: null,
    overdue: account.overdue,
    outstanding: account.outstanding,
    has_overdue: account.has_overdue,
    next_due_on: account.next_due_on,
    next_due_minor: account.next_due_minor,
    next_due_currency: account.next_due_currency,
    rec_currency: account.recurring?.currency ?? null,
  };

/** What an agreement form starts from: what the services were sold at, or the platform's own price for the first. */
async function agreementFor(client: Subscriber): Promise<AgreementTarget> {
  const trial = client.modules.find((m) => m.status === "ACTIVE" && m.is_trial) ?? null;
  const paid = client.modules.filter((m) => m.status === "ACTIVE" && !m.is_trial);
  const sold = paid.reduce((sum, m) => sum + m.total_cost_minor, 0);
  const base = {
    kind: "academy" as const,
    academyId: client.id,
    name: client.name,
    inTrial: trial !== null,
    trialEnd: trial?.trial_end ?? null,
    current: client.book ?? null,
  };
  if (sold > 0) return { ...base, suggested: { amount_minor: sold, currency: paid[0]!.currency, interval: paid[0]!.billing_interval } };
  const first = client.modules[0]?.module;
  const settings = await getPlatformSettings().catch(() => null);
  const prices = settings?.settings.module_pricing as Partial<Record<ModuleCode, { price_minor: number; currency: string }>> | undefined;
  const price = first === undefined ? undefined : prices?.[first];
  return {
    ...base,
    suggested: price && price.price_minor > 0 ? { amount_minor: price.price_minor, currency: price.currency, interval: "MONTHLY" } : null,
  };
}

type Open =
  | { step: "activate" | "renew"; client: Subscriber; reference: string }
  | { step: "pay"; client: Subscriber }
  | { step: "agree"; target: AgreementTarget };

/** Starts a step for a client, and the dialog that carries it out. `onDone` runs once something has changed. */
export function useSubscriptionActions(onDone: () => void): { start: (client: Subscriber, step?: SubscriptionStep) => void; dialogs: ReactNode } {
  const t = useTranslations("platform.subscriptions");
  const tPeriod = useTranslations("adminLms.detail.period");
  const locale = useLocale();
  const toast = useToast();
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);
  const done = () => {
    close();
    onDone();
  };

  const start = (client: Subscriber, step: SubscriptionStep = stepOf(client)) => {
    // A trial ends when the client starts paying: with no agreement yet, the agreement is what starts it.
    if (step === "agree" || (step === "activate" && client.account === null)) {
      void agreementFor(client).then((target) => setOpen({ step: "agree", target }));
      return;
    }
    if (step === "pay") setOpen({ step, client });
    // One reference per dialog, sent again on a retry: pressing twice adds one period, not two.
    else setOpen({ step, client, reference: crypto.randomUUID() });
  };

  const paidUntil = open?.step === "renew" ? (open.client.modules.find((m) => m.module === periodOf(open.client)) ?? null) : null;
  const runOut = paidUntil !== null && (paidUntil.current_period_end === null || new Date(paidUntil.current_period_end) < new Date());

  return {
    start,
    dialogs: (
      <>
        {open?.step === "activate" && (
          <PfFormDialog
            title={t("activate")}
            explain={t("activateExplain", { name: open.client.name })}
            submit={t("activate")}
            onClose={close}
            onSubmit={async () => {
              for (const m of open.client.modules) {
                if (m.status === "ACTIVE" && m.is_trial) await activateClientModule(open.client.id, m.module);
              }
              toast.success(t("activated", { name: open.client.name }));
              done();
            }}
            data-testid="activate-dialog"
          />
        )}
        {open?.step === "renew" && (
          <PfFormDialog
            title={t("renewTitle")}
            explain={
              <>
                {open.client.name} · {t("currentEnd", { date: longDay(paidUntil?.current_period_end, locale) })}
                <br />
                {runOut
                  ? tPeriod("confirmLate", { interval: paidUntil?.billing_interval ?? "other" })
                  : tPeriod("confirmEarly", { interval: paidUntil?.billing_interval ?? "other", date: longDay(paidUntil?.current_period_end, locale) })}
                <br />
                {t("renewOnly")}
              </>
            }
            fields={[{ name: "reference", label: tPeriod("reference"), hint: tPeriod("referencePlaceholder"), optional: true, maxLength: 120 }]}
            submit={t("renewConfirm")}
            onClose={close}
            onSubmit={async ({ reference }) => {
              try {
                const result = await renewClientModule(open.client.id, periodOf(open.client), reference || open.reference);
                toast.success(result.replayed ? tPeriod("replayed") : tPeriod("renewed", { date: longDay(result.renewal.period_end, locale) }));
              } catch (e) {
                const code = e instanceof ApiError ? (e.body as { code?: string } | undefined)?.code : undefined;
                throw code === "renewal_not_paid" ? new Error(tPeriod("notPaidHint")) : e;
              }
              done();
            }}
            data-testid="renew-dialog"
          />
        )}
        <ClientPaymentModal open={open?.step === "pay"} account={open?.step === "pay" ? payer(open.client) : null} onClose={close} onSaved={done} />
        <AgreementFormModal open={open?.step === "agree"} target={open?.step === "agree" ? open.target : null} onClose={close} onSaved={done} />
      </>
    ),
  };
}
