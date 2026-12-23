"use client";

import { Check, Copy, ExternalLink, Loader2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { errorMessage } from "@/components/finance/finance-format";
import { ApiError } from "@/lib/api";
import { deleteSalesTrial, openSalesTrial, SALES_TRIAL_KINDS, type SalesLead, type SalesTrialKind } from "@/lib/sales-api";
import { longDay, momentText } from "../format";
import { PfFormDialog } from "../form-dialog";
import { PfDetail } from "../parts";
import { defaultTrialKind, trialMessage } from "./rules";

export type TrialStep = "open" | "delete" | null;

/**
 * The lead's trial account: a real academy under their own name with sample data in it. None yet, being built (the
 * drawer asks again until it is done), ready with its login and the message to send, or failed with why.
 */
export function TrialBlock({ lead, onLead, onStep }: { lead: SalesLead; onLead: (lead: SalesLead) => void; onStep: (step: TrialStep) => void }) {
  const t = useTranslations("platform.sales.trial");
  const tForm = useTranslations("platform.form");
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const trial = lead.trial;

  const run = async (work: () => Promise<{ lead: SalesLead }>) => {
    setBusy(true);
    setError(null);
    try {
      onLead((await work()).lead);
    } catch (e) {
      setError(errorMessage(e, tForm("failed")));
    } finally {
      setBusy(false);
    }
  };

  /** A failed build left nothing behind, but the server may want the failed attempt cleared before another. */
  const again = async (kind: SalesTrialKind, name: string) => {
    const input = { kind, academy_name: name };
    try {
      return await openSalesTrial(lead.id, input);
    } catch (e) {
      if (!(e instanceof ApiError) || (e.status !== 422 && e.status !== 409)) throw e;
      await deleteSalesTrial(lead.id);
      return openSalesTrial(lead.id, input);
    }
  };

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // No clipboard here: the message is on screen to select.
    }
  };

  return (
    <section data-testid="trial-block">
      <div className="pf-group">{t("title")}</div>
      {trial === null ? (
        <PfDetail
          label={t("none")}
          hint={t("noneHint")}
          action={
            <button type="button" className="pf-btn" onClick={() => onStep("open")} data-testid="trial-open">
              {t("open")}
            </button>
          }
        />
      ) : trial.status === "BUILDING" ? (
        <div className="pf-explain" role="status" data-testid="trial-building">
          <Loader2 size={16} className="pf-spin" aria-hidden /> {t("building", { name: trial.academy_name })}
          <small>{t("buildingHint")}</small>
        </div>
      ) : trial.status === "FAILED" ? (
        <div data-testid="trial-failed">
          <div className="pf-warn">
            {t("failed")}
            {trial.error && <small dir="auto">{trial.error}</small>}
          </div>
          <div className="pf-acts" style={{ marginTop: 10 }}>
            <button type="button" className="pf-btn pf-primary" disabled={busy} onClick={() => void run(() => again(trial.kind, trial.academy_name))} data-testid="trial-retry">
              {busy ? t("starting") : t("retry")}
            </button>
            <button type="button" className="pf-btn" disabled={busy} onClick={() => void run(() => deleteSalesTrial(lead.id))} data-testid="trial-discard">
              {t("discard")}
            </button>
          </div>
        </div>
      ) : (
        <div data-testid="trial-ready">
          <PfDetail label={t("academy")}>{trial.academy_name}</PfDetail>
          <PfDetail label={t("sample")}>{t(`kind.${trial.kind}`)}</PfDetail>
          <PfDetail label={t("link")}>
            {trial.url === null ? (
              "—"
            ) : (
              <a href={trial.url} target="_blank" rel="noreferrer" dir="ltr" data-testid="trial-url">
                {trial.url} <ExternalLink size={13} aria-hidden />
              </a>
            )}
          </PfDetail>
          <PfDetail label={t("email")}>
            <bdi dir="ltr" data-testid="trial-email">
              {trial.email ?? "—"}
            </bdi>
          </PfDetail>
          <PfDetail label={t("password")}>
            <bdi dir="ltr" data-testid="trial-password">
              {trial.password ?? "—"}
            </bdi>
          </PfDetail>
          <PfDetail label={t("until")}>{longDay(trial.expires_at, locale)}</PfDetail>
          <PfDetail label={t("lastLogin")}>{trial.last_login_at === null ? t("neverOpened") : momentText(trial.last_login_at, locale)}</PfDetail>
          <div className="pf-group">{t("message")}</div>
          {/* Always Arabic: it is the lead who reads it. */}
          <div className="pf-explain" dir="rtl" lang="ar" style={{ whiteSpace: "pre-wrap" }} data-testid="trial-message">
            {trialMessage(trial)}
          </div>
          <div className="pf-acts" style={{ marginTop: 10 }}>
            <button type="button" className="pf-btn" onClick={() => void copy(trialMessage(trial))} data-testid="trial-copy">
              {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
              {t(copied ? "copied" : "copy")}
            </button>
            <button type="button" className="pf-btn pf-danger" onClick={() => onStep("delete")} data-testid="trial-delete">
              {t("delete")}
            </button>
          </div>
        </div>
      )}
      {error !== null && (
        <p className="pf-warn" role="alert" style={{ marginTop: 10 }}>
          {error}
        </p>
      )}
    </section>
  );
}

/** Opening the account, and wiping it: asked over the lead's drawer. */
export function TrialDialog({ step, lead, onLead, onClose }: { step: Exclude<TrialStep, null>; lead: SalesLead; onLead: (lead: SalesLead) => void; onClose: () => void }) {
  const t = useTranslations("platform.sales.trial");
  return step === "open" ? (
    <PfFormDialog
      title={t("open")}
      explain={t("openExplain")}
      fields={[
        { name: "academy", label: t("academy"), value: lead.academy_name ?? "", maxLength: 160 },
        {
          name: "kind",
          label: t("sample"),
          type: "select",
          value: defaultTrialKind(lead.kind),
          options: SALES_TRIAL_KINDS.map((value) => ({ value, label: t(`kind.${value}`) })),
        },
      ]}
      submit={t("start")}
      onClose={onClose}
      onSubmit={async ({ academy = "", kind }) => onLead((await openSalesTrial(lead.id, { kind: kind as SalesTrialKind, academy_name: academy })).lead)}
      data-testid="trial-form"
    />
  ) : (
    <PfFormDialog
      title={t("delete")}
      explain={t("deleteExplain")}
      submit={t("deleteDo")}
      danger
      onClose={onClose}
      onSubmit={async () => onLead((await deleteSalesTrial(lead.id)).lead)}
      data-testid="trial-delete-confirm"
    />
  );
}
