"use client";

import { Pencil, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { accountHref } from "@/components/finance/account-format";
import { AgreementFormModal } from "@/components/finance/agreement-form-modal";
import { ClientFormModal } from "@/components/finance/client-form-modal";
import { ClientPaymentModal } from "@/components/finance/client-payment-modal";
import { ApiError, getAccount, type AccountPayload } from "@/lib/api";
import { longDay, moneyText } from "../format";
import { PageHead } from "../page-head";
import { PfDetail, PfEmpty, PfPanel } from "../parts";
import { sumMoney } from "../work";
import { AgreementPanel, DuesPanel, LinesPanel, PaymentsPanel, ProofsPanel } from "./account-panels";
import { accountsHref } from "./accounts-screen";
import { worthOf } from "./books";
import { useWorthText } from "./worth-text";

const mapMoney = (map: Record<string, number>) => sumMoney(Object.entries(map).map(([currency, minor]) => ({ currency, minor })));

/**
 * The account of a client who is not on the platform: a whole system, a course site, custom work. A platform client's
 * account is a tab of its own file, so this page sends it there: one place per client, never two.
 */
export function AccountPage({ clientId }: { clientId: string }) {
  const t = useTranslations("platform.accounts");
  const tPanel = useTranslations("platform");
  const tFile = useTranslations("platform.file");
  const tForm = useTranslations("finance.clients.form");
  const locale = useLocale();
  const router = useRouter();
  const worthText = useWorthText();
  const [data, setData] = useState<AccountPayload | null>(null);
  const [error, setError] = useState<"missing" | "failed" | null>(null);
  const [open, setOpen] = useState<"edit" | "agree" | "pay" | null>(null);
  const close = () => setOpen(null);
  const back = accountsHref("external");

  const load = useCallback(async () => {
    try {
      const payload = await getAccount(clientId);
      if (payload.account.academy_id) {
        router.replace(accountHref(payload.account));
        return;
      }
      setData(payload);
      setError(null);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 404 ? "missing" : "failed");
    }
  }, [clientId, router]);
  useEffect(() => {
    void load();
  }, [load]);

  if (data === null || error === "missing") {
    return (
      <>
        <PageHead title={tPanel("section.accounts")} sub={t("tab.external")} back={back} />
        <div className="pf-ui pf-pile">
          <PfPanel>
            <PfEmpty title={error === "missing" ? t("noAccount") : error === "failed" ? t("failed") : tPanel("loading")}>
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

  const { account, deals, payments } = data;
  const text = worthText(worthOf(deals, account));
  const received = mapMoney(account.received);
  const left = mapMoney(account.outstanding);
  const reload = () => void load();

  return (
    <>
      <PageHead
        title={account.name}
        sub={t("tab.external")}
        back={back}
        action={
          <>
            <button type="button" className="pf-btn" onClick={() => setOpen("edit")} data-testid="account-edit">
              <Pencil size={16} aria-hidden />
              {tFile("edit")}
            </button>
            <button type="button" className="pf-btn pf-primary" onClick={() => setOpen("pay")} data-testid="account-pay">
              <Plus size={17} aria-hidden />
              {t("record")}
            </button>
          </>
        }
      />
      <div className="pf-ui pf-pile" data-testid="account-page">
        {error === "failed" && (
          <div className="pf-note" role="alert">
            <span>{tFile("stale")}</span>
            <button type="button" onClick={reload}>
              {tPanel("today.retry")}
            </button>
          </div>
        )}
        <div className="pf-two">
          <AgreementPanel
            account={data}
            name={account.name}
            price={account.rec_amount_minor === null || text === "—" ? undefined : text}
            owed={mapMoney(account.overdue)}
            currency={account.rec_currency ?? deals[0]?.currency ?? "EGP"}
            onAgree={() => setOpen("agree")}
            onChanged={reload}
          />
          <PfPanel title={tFile("facts")} data-testid="account-facts">
            <div className="pf-pad">
              <PfDetail label={tForm("phone")}>{account.phone ? <span dir="ltr">{account.phone}</span> : "—"}</PfDetail>
              <PfDetail label={tForm("email")}>{account.email ? <span dir="ltr">{account.email}</span> : "—"}</PfDetail>
              <PfDetail label={tFile("fact.joined")}>{longDay(account.created_at, locale)}</PfDetail>
              <PfDetail label={t("column.received")}>{received.length === 0 ? "—" : moneyText(received, locale)}</PfDetail>
              <PfDetail label={t("column.left")}>{left.length === 0 ? "—" : moneyText(left, locale)}</PfDetail>
              {account.notes && <PfDetail label={tForm("notes")}>{account.notes}</PfDetail>}
            </div>
          </PfPanel>
        </div>
        <ProofsPanel account={data} onChanged={reload} />
        <div className="pf-two">
          <DuesPanel account={data} />
          <LinesPanel deals={deals} />
        </div>
        <PaymentsPanel payments={payments} name={account.name} onChanged={reload} />
      </div>
      <ClientFormModal
        open={open === "edit"}
        client={account}
        onClose={close}
        onSaved={() => {
          close();
          reload();
        }}
        onDeleted={() => router.push(back)}
      />
      <AgreementFormModal
        open={open === "agree"}
        target={{ kind: "account", clientId, name: account.name, current: account }}
        onClose={close}
        onSaved={(payload) => {
          close();
          setData(payload);
        }}
      />
      <ClientPaymentModal
        open={open === "pay"}
        account={account}
        onClose={close}
        onSaved={(payload) => {
          close();
          setData(payload);
        }}
      />
    </>
  );
}
