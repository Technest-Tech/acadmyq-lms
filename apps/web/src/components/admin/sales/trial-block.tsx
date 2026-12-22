"use client";

import { Check, Copy, ExternalLink, Loader2, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Field, fieldClass } from "@/components/admin/field";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api";
import { numeralLocale } from "@/lib/numerals";
import {
  SALES_TRIAL_KINDS,
  deleteSalesTrial,
  openSalesTrial,
  type SalesLead,
  type SalesTrialKind,
} from "@/lib/sales-api";
import { defaultTrialKind, trialMessage } from "./helpers";

/**
 * The lead's trial account: a real academy under their own academy's name, filled with sample
 * students, lessons, bills and salaries, that they sign in to and try for a few days.
 *
 * Four states, one at a time: none yet (the form that opens one), BUILDING (the queue is filling it;
 * the parent asks again every few seconds), READY (the link and login, and the message to send), and
 * FAILED (why, and a way to try again).
 */
export function TrialBlock({
  lead,
  onLead,
}: {
  lead: SalesLead;
  /** The lead as the server now has it — after opening, or deleting, its trial account. */
  onLead: (lead: SalesLead) => void;
}) {
  const t = useTranslations("adminSales");
  const locale = useLocale();
  const trial = lead.trial;

  const [name, setName] = useState(lead.academy_name ?? "");
  const [kind, setKind] = useState<SalesTrialKind>(defaultTrialKind(lead.kind));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [copied, setCopied] = useState(false);

  // One block reused as the dialog moves between leads: start each on its own suggested values.
  useEffect(() => {
    setName(lead.academy_name ?? "");
    setKind(defaultTrialKind(lead.kind));
    setError(null);
    setConfirmDelete(false);
    setCopied(false);
    // Re-seeded per lead, not on every edit of the lead's own fields while the form is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lead.id]);

  const dateTime = new Intl.DateTimeFormat(numeralLocale(locale === "ar" ? "ar-EG" : "en-GB"), {
    dateStyle: "medium",
    timeStyle: "short",
  });

  async function open() {
    if (name.trim() === "") {
      setError(t("trial.nameRequired"));

      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await openSalesTrial(lead.id, { kind, academy_name: name.trim() });
      onLead(res.lead);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 422 ? e.message : t("trial.openError"));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      const res = await deleteSalesTrial(lead.id);
      setConfirmDelete(false);
      onLead(res.lead);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 422 ? e.message : t("trial.deleteError"));
    } finally {
      setBusy(false);
    }
  }

  /**
   * Build it again with the same name and sample. A failed build left nothing behind (it is one
   * transaction), so if the server wants the failed attempt cleared first, clear it and ask again.
   */
  async function retry(sameKind: SalesTrialKind, sameName: string) {
    setBusy(true);
    setError(null);
    const input = { kind: sameKind, academy_name: sameName };
    try {
      let res: { lead: SalesLead };
      try {
        res = await openSalesTrial(lead.id, input);
      } catch (e) {
        if (!(e instanceof ApiError) || (e.status !== 422 && e.status !== 409)) throw e;
        await deleteSalesTrial(lead.id);
        res = await openSalesTrial(lead.id, input);
      }
      onLead(res.lead);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 422 ? e.message : t("trial.openError"));
    } finally {
      setBusy(false);
    }
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // No clipboard (an old browser, a blocked permission): the message is on screen to select.
      setCopied(false);
    }
  }

  const deleteControls = (
    <>
      {confirmDelete ? (
        <div className="border-destructive/30 bg-destructive/5 mt-3 rounded-lg border p-3" data-testid="trial-delete-confirm">
          <p className="text-sm font-medium">{t("trial.deleteTitle")}</p>
          <p className="text-muted-foreground mt-1 text-xs leading-relaxed">{t("trial.deleteBody")}</p>
          <div className="mt-2.5 flex flex-wrap gap-2">
            <Button variant="destructive" size="sm" onClick={remove} disabled={busy} data-testid="trial-delete-yes">
              {busy ? t("trial.deleting") : t("trial.deleteConfirm")}
            </Button>
            <Button variant="outline" size="sm" onClick={() => setConfirmDelete(false)} disabled={busy}>
              {t("form.cancel")}
            </Button>
          </div>
        </div>
      ) : null}
    </>
  );

  let body: React.ReactNode;

  if (trial === null) {
    body = (
      <div data-testid="trial-form">
        <p className="text-muted-foreground text-xs leading-relaxed">{t("trial.openHint")}</p>
        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label={t("trial.academyName")}>
            <input
              data-testid="trial-academy-name"
              className={fieldClass}
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={160}
            />
          </Field>
          <Field label={t("trial.kindLabel")}>
            <select
              data-testid="trial-kind"
              className={fieldClass}
              value={kind}
              onChange={(e) => setKind(e.target.value as SalesTrialKind)}
            >
              {SALES_TRIAL_KINDS.map((value) => (
                <option key={value} value={value}>
                  {t(`trial.kind.${value}`)}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Button className="mt-3" onClick={open} disabled={busy} data-testid="trial-open">
          {busy ? t("trial.starting") : t("trial.start")}
        </Button>
      </div>
    );
  } else if (trial.status === "BUILDING") {
    body = (
      <div className="flex items-start gap-3" data-testid="trial-building" role="status">
        <Loader2 className="text-primary mt-0.5 size-5 shrink-0 animate-spin" aria-hidden />
        <div>
          <p className="text-sm font-medium">{t("trial.building", { name: trial.academy_name })}</p>
          <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed">{t("trial.buildingHint")}</p>
        </div>
      </div>
    );
  } else if (trial.status === "FAILED") {
    body = (
      <div data-testid="trial-failed">
        <p className="text-destructive text-sm font-medium">{t("trial.failedTitle")}</p>
        {trial.error ? (
          <p className="text-muted-foreground mt-1 text-xs leading-relaxed break-words" dir="auto">
            {trial.error}
          </p>
        ) : null}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => retry(trial.kind, trial.academy_name)} disabled={busy} data-testid="trial-retry">
            {busy ? t("trial.starting") : t("trial.retry")}
          </Button>
          <Button size="sm" variant="outline" onClick={remove} disabled={busy} data-testid="trial-discard">
            {t("trial.discard")}
          </Button>
        </div>
      </div>
    );
  } else {
    const message = trialMessage(trial);
    body = (
      <div data-testid="trial-ready">
        <dl className="grid grid-cols-1 gap-x-4 gap-y-2.5 text-sm sm:grid-cols-2">
          <Fact label={t("trial.academyName")}>{trial.academy_name}</Fact>
          <Fact label={t("trial.kindLabel")}>{t(`trial.kind.${trial.kind}`)}</Fact>
          <Fact label={t("trial.link")} className="sm:col-span-2">
            {trial.url ? (
              <a
                href={trial.url}
                target="_blank"
                rel="noreferrer"
                dir="ltr"
                className="text-primary inline-flex max-w-full items-center gap-1 break-all underline-offset-4 hover:underline"
                data-testid="trial-url"
              >
                {trial.url}
                <ExternalLink className="size-3.5 shrink-0" aria-hidden />
              </a>
            ) : (
              "—"
            )}
          </Fact>
          <Fact label={t("trial.email")}>
            <span dir="ltr" className="break-all" data-testid="trial-email">
              {trial.email ?? "—"}
            </span>
          </Fact>
          <Fact label={t("trial.password")}>
            <span dir="ltr" className="font-mono break-all" data-testid="trial-password">
              {trial.password ?? "—"}
            </span>
          </Fact>
          <Fact label={t("trial.expires")}>
            {trial.expires_at ? dateTime.format(new Date(trial.expires_at)) : "—"}
          </Fact>
          <Fact label={t("trial.lastLogin")}>
            {trial.last_login_at ? (
              dateTime.format(new Date(trial.last_login_at))
            ) : (
              <span className="text-amber-600 dark:text-amber-400">{t("trial.neverOpened")}</span>
            )}
          </Fact>
        </dl>

        <p className="mt-4 text-xs font-semibold">{t("trial.message")}</p>
        {/* Always Arabic and right-to-left: it is the lead who reads it. */}
        <pre
          dir="rtl"
          lang="ar"
          data-testid="trial-message"
          className="bg-muted/50 mt-1.5 rounded-lg p-3 font-sans text-sm leading-relaxed break-words whitespace-pre-wrap"
        >
          {message}
        </pre>

        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => copy(message)} data-testid="trial-copy">
            {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
            {copied ? t("trial.copied") : t("trial.copy")}
          </Button>
          <Button
            size="sm"
            variant="destructive"
            onClick={() => setConfirmDelete(true)}
            disabled={busy || confirmDelete}
            data-testid="trial-delete"
          >
            <Trash2 aria-hidden />
            {t("trial.delete")}
          </Button>
        </div>
        {deleteControls}
      </div>
    );
  }

  return (
    <section className="rounded-xl border p-4" data-testid="trial-block">
      <h3 className="mb-2.5 text-sm font-semibold">{t("trial.title")}</h3>
      {body}
      {error ? (
        <p role="alert" className="text-destructive mt-2.5 text-xs">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function Fact({
  label,
  className,
  children,
}: {
  label: string;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <div className={className}>
      <dt className="text-muted-foreground text-xs font-medium">{label}</dt>
      <dd className="mt-0.5 min-w-0">{children}</dd>
    </div>
  );
}
