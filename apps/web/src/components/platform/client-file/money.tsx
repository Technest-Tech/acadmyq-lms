"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import type { ModuleRenewal } from "@/lib/api";
import { AgreementPanel, DuesPanel, LinesPanel, PaymentsPanel, ProofsPanel } from "../accounts/account-panels";
import { dayOf, longDay } from "../format";
import { PfDetail, PfPanel, PfTag } from "../parts";
import { StatusTag } from "../person";
import { deskToday, usePlatformData } from "../platform-data";
import { stepOf, useSubscriptionActions } from "../subscription-actions";
import { useClientFile } from "./context";
import { usePriceText } from "./overview";
import { ExtendDialog, runningTrials } from "./services";

/** «الاشتراك والحساب»: the agreement, the period it pays for, what is owed and what came in. */
export function MoneyTab() {
  const t = useTranslations("platform.file");
  const { data, account, courses, owed, subscriber, reload } = useClientFile();
  const { price, cycle } = usePriceText();
  const { start, dialogs } = useSubscriptionActions(reload);
  const { name, default_currency: currency } = data.client;

  return (
    <div className="pf-pile" data-testid="client-money-tab">
      <div className="pf-two">
        {account === undefined ? (
          <PfPanel title={t("money.agreement")}>
            <div className="pf-pad">{t("unread")}</div>
          </PfPanel>
        ) : (
          <AgreementPanel
            account={account}
            name={name}
            price={[price, cycle].filter(Boolean).join(" · ") || null}
            owed={owed}
            currency={currency}
            onAgree={() => start(subscriber, "agree")}
            onChanged={reload}
          />
        )}
        <PeriodPanel />
      </div>
      {account && (
        <>
          <ProofsPanel account={account} onChanged={reload} />
          <div className="pf-two">
            <DuesPanel account={account} />
            <LinesPanel deals={account.deals} />
          </div>
          <PaymentsPanel payments={account.payments} name={name} onChanged={reload} />
        </>
      )}
      {courses?.period && courses.period.renewals.length > 0 && <RenewalsPanel renewals={courses.period.renewals} />}
      {dialogs}
    </div>
  );
}

/** «فترة الخدمة»: is it paid up to today, until when, and the one step that moves it on. */
function PeriodPanel() {
  const t = useTranslations("platform.file");
  const tPeriod = useTranslations("adminLms.detail.period");
  const locale = useLocale();
  const { can } = useAuth();
  const { now } = usePlatformData();
  const { data, status, end, account, courses, subscriber, reload } = useClientFile();
  const { start, dialogs } = useSubscriptionActions(reload);
  const [extending, setExtending] = useState(false);
  const over = end !== null && dayOf(end) < deskToday(now);
  const step = stepOf(subscriber);
  const trials = runningTrials(data.modules);
  // The course platform keeps a paid period of its own, on whichever service it was sold with.
  const own = courses?.period ?? null;
  const standing = own?.standing ?? null;
  const renewable = standing !== null && (standing.state === "active" || standing.state === "ended");
  const manages = can("academy_billing.manage");
  const other = own !== null && data.client.client_type !== "LMS";

  return (
    <PfPanel title={t("period.title")} data-testid="client-period">
      <div className="pf-pad">
        <PfDetail label={t("period.status")}>
          <StatusTag status={status} />
        </PfDetail>
        <PfDetail label={t("period.period")} data-testid="period-state">
          {end === null ? "—" : <PfTag tone={over ? "red" : "green"}>{t(over ? "period.over" : "period.running")}</PfTag>}
        </PfDetail>
        <PfDetail label={t("period.end")}>{longDay(end, locale)}</PfDetail>
        {standing !== null && standing.state === "ended" && !other && (
          <p className="pf-warn" data-testid="lms-period-ended">
            {tPeriod("endedFlag", { date: longDay(standing.since, locale) })}
          </p>
        )}
        {account !== undefined && manages && (
          <div className="pf-tools pf-plain">
            <button type="button" className="pf-btn pf-primary" onClick={() => start(subscriber, step)} data-testid="period-step">
              {t(step === "activate" ? "activate" : step === "agree" ? "agree" : "renewSubscription")}
            </button>
            {trials.length > 0 && (
              <button type="button" className="pf-btn" onClick={() => setExtending(true)} data-testid="period-extend">
                {t("period.extend")}
              </button>
            )}
          </div>
        )}
        {other && standing !== null && (
          <PfDetail
            label={t("period.courses")}
            hint={standing.ends_at === null ? tPeriod("noEnd") : tPeriod(standing.state === "trial" || standing.state === "trial_ended" ? "trialEnds" : "endsOn", { date: longDay(standing.ends_at, locale) })}
            action={
              renewable &&
              manages && (
                <button type="button" className="pf-btn" onClick={() => start(subscriber, "renew")} data-testid="courses-renew">
                  {t("renew")}
                </button>
              )
            }
            data-testid="courses-period"
          >
            <PfTag tone={standing.state === "active" ? "green" : standing.state === "trial" ? "blue" : standing.state === "paused" ? "gray" : "red"}>
              {tPeriod(`state.${standing.state}`)}
            </PfTag>
          </PfDetail>
        )}
      </div>
      {extending && <ExtendDialog modules={trials} onClose={() => setExtending(false)} />}
      {dialogs}
    </PfPanel>
  );
}

/** The course platform's paid periods, one by one: a renewal is not a payment, so it is not in the table above. */
function RenewalsPanel({ renewals }: { renewals: readonly ModuleRenewal[] }) {
  const t = useTranslations("adminLms.detail.period");
  const locale = useLocale();
  return (
    <PfPanel title={t("history")} data-testid="lms-period-renewals">
      <div className="pf-pad">
        {renewals.map((renewal) => (
          <PfDetail
            key={renewal.id}
            label={t("historyLine", { from: longDay(renewal.period_start, locale), to: longDay(renewal.period_end, locale) })}
            hint={longDay(renewal.created_at, locale)}
          >
            <span dir="ltr">{renewal.reference}</span>
          </PfDetail>
        ))}
      </div>
    </PfPanel>
  );
}
