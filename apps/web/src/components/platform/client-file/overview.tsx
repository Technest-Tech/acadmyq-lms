"use client";

import { Banknote, Headset, Server, Wallet } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import {
  clientTabHref,
  clientViewHref,
  displayHost,
  featuresOffCount,
  subdomainUrl,
} from "@/components/clients/client-summary";
import { waLink } from "@/components/finance/account-format";
import { formatNumber } from "@/lib/money";
import { SUPPORT_OPEN } from "@/lib/support-api";
import { ClientCostDialog } from "../client-cost";
import { DraftsDialog, useDrafts, type Draft } from "../drafts-dialog";
import { longDay, moneyText } from "../format";
import { PfDetail, PfMetric, PfMore, PfPanel, PfTag } from "../parts";
import { useCycleText, useLastLogin } from "../person";
import { usePlatformData } from "../platform-data";
import { stepOf, useSubscriptionActions } from "../subscription-actions";
import { NewTicketDialog } from "../support/new-ticket";
import { buildWork, sumMoney } from "../work";
import { useWorkActions } from "../work-actions";
import { WorkRow } from "../work-row";
import { useClientFile } from "./context";

/** «نظرة عامة»: what it pays, what it paid, what is waiting, and who to call. */
export function OverviewTab() {
  return (
    <div className="pf-pile" data-testid="client-overview">
      <Metrics />
      <UseLine />
      <div className="pf-two">
        <Facts />
        <div className="pf-pile">
          <Following />
          <AccountPanel />
        </div>
      </div>
    </div>
  );
}

/** What it pays each cycle, or the agreement's name when nothing recurs; null without an agreement. */
export function usePriceText() {
  const tPlan = useTranslations("accounts.agreement.plan");
  const { data } = useClientFile();
  const account = data.account ?? null;
  const { price, cycle } = useCycleText()(account);
  return { price: price ?? (account?.plan ? tPlan(account.plan) : null), cycle };
}

function Metrics() {
  const t = useTranslations("platform.file");
  const locale = useLocale();
  const { id, data, account, tickets, status } = useClientFile();
  const { price } = usePriceText();
  const n = (value: number) => formatNumber(value, locale);
  const money = clientTabHref(id, "subscription");
  const received = sumMoney(Object.entries(account?.account.received ?? {}).map(([currency, minor]) => ({ currency, minor })));
  const open = tickets?.filter((ticket) => SUPPORT_OPEN.includes(ticket.status));
  const nothing = moneyText([{ currency: data.client.default_currency, minor: 0 }], locale);
  const [costing, setCosting] = useState(false);
  const desk = usePlatformData().sources.company;
  const cost = desk?.client_costs.find((row) => row.client_id === id)?.monthly_minor;

  return (
    <div className="pf-metrics">
      <PfMetric
        label={t("metric.price")}
        value={price ?? t(status === "TRIAL" ? "onTrial" : "noAgreement")}
        icon={Wallet}
        href={money}
        data-testid="metric-price"
      />
      <PfMetric
        label={t("metric.received")}
        value={account === undefined ? "—" : received.length === 0 ? nothing : moneyText(received, locale)}
        icon={Banknote}
        tone="green"
        href={money}
        data-testid="metric-received"
      />
      <PfMetric
        label={t("metric.cost")}
        value={desk === null ? "—" : cost === undefined ? t("costUnknown") : moneyText([{ currency: "EGP", minor: cost }], locale)}
        icon={Server}
        tone="orange"
        onPick={desk === null ? undefined : () => setCosting(true)}
        data-testid="metric-cost"
      />
      <PfMetric
        label={t("metric.tickets")}
        value={open === undefined ? "—" : n(open.length)}
        icon={Headset}
        tone="violet"
        href={clientTabHref(id, "support")}
        data-testid="metric-tickets"
      />
      {costing && <ClientCostDialog client={{ id, name: data.client.name }} onClose={() => setCosting(false)} />}
    </div>
  );
}

/** Is it being used, and the everyday buttons. */
function UseLine() {
  const t = useTranslations("platform.file");
  const locale = useLocale();
  const { now } = usePlatformData();
  const { id, data, owed, end, status, subscriber, account, reload } = useClientFile();
  const lastLogin = useLastLogin();
  const draftsOf = useDrafts();
  const { start, dialogs } = useSubscriptionActions(reload);
  const [drafts, setDrafts] = useState<Draft[] | null>(null);
  const [logging, setLogging] = useState(false);
  const { client, summary } = data;
  const lessons = summary.usage?.lessons_this_month ?? 0;
  const step = stepOf(subscriber);

  return (
    <>
      <section className="pf-panel pf-tools" data-testid="client-use">
        <b>{t("lastLogin", { when: lastLogin({ client_type: client.client_type, last_login_at: summary.usage?.last_login_at ?? null }, now) })}</b>
        {client.client_type === "MANAGEMENT" && <small>{t("lessonsMonth", { count: lessons, n: formatNumber(lessons, locale) })}</small>}
        {account !== undefined && (
          <button type="button" className="pf-btn" onClick={() => start(subscriber, step)} data-testid="client-step">
            {t(step === "activate" ? "activate" : step === "agree" ? "agree" : "renew")}
          </button>
        )}
        <button
          type="button"
          className="pf-btn"
          onClick={() =>
            setDrafts(
              draftsOf([
                {
                  client: { id, name: client.name, owner_name: summary.owner?.full_name ?? null, owner_phone: summary.owner?.phone ?? null, account: data.account },
                  owed,
                  end,
                  status,
                },
              ]),
            )
          }
          data-testid="client-message"
        >
          {t("message")}
        </button>
        <button type="button" className="pf-btn" onClick={() => setLogging(true)} data-testid="client-new-ticket">
          {t("newTicket")}
        </button>
        <Link href={clientTabHref(id, "services")} className="pf-btn">
          {t("manageServices")}
        </Link>
      </section>
      {dialogs}
      {drafts !== null && <DraftsDialog drafts={drafts} title={t("message")} onClose={() => setDrafts(null)} />}
      {logging && <NewTicketDialog client={{ id, name: client.name }} onClose={() => setLogging(false)} onAdded={reload} />}
    </>
  );
}

/** «بيانات العميل»: what comes up on a call. */
function Facts() {
  const t = useTranslations("platform.file");
  const tProduct = useTranslations("platform.clients.product");
  const tClients = useTranslations("platform.clients");
  const locale = useLocale();
  const { data, end } = useClientFile();
  const { client, summary } = data;
  const owner = summary.owner;
  const address = subdomainUrl(client.subdomain);
  const product = client.client_type === "LMS" ? "courses" : client.client_type === "WHATSAPP" ? "whatsapp" : client.client_type === "VIDEO" ? null : "management";

  return (
    <PfPanel title={t("facts")} data-testid="client-facts">
      <div className="pf-pad">
        <PfDetail label={t("fact.owner")}>{owner?.full_name ?? tClients("noOwner")}</PfDetail>
        <PfDetail label={t("fact.phone")}>
          {owner?.phone ? (
            <a href={waLink(owner.phone, "")} target="_blank" rel="noopener noreferrer" dir="ltr" title={t("openWhatsapp")} data-testid="client-phone">
              {owner.phone}
            </a>
          ) : (
            "—"
          )}
        </PfDetail>
        <PfDetail label={t("fact.email")}>{owner ? <span dir="ltr">{owner.email}</span> : "—"}</PfDetail>
        <PfDetail label={t("fact.site")}>
          {address === null ? (
            t("noSite")
          ) : (
            <a href={address} target="_blank" rel="noopener noreferrer" dir="ltr" data-testid="client-site">
              {displayHost(address)}
            </a>
          )}
        </PfDetail>
        <PfDetail label={t("fact.service")}>{product === null ? tClients("service.VIDEO") : tProduct(product)}</PfDetail>
        <PfDetail label={t("fact.joined")}>{longDay(client.created_at, locale)}</PfDetail>
        <PfDetail label={t("fact.end")}>{longDay(end, locale)}</PfDetail>
      </div>
    </PfPanel>
  );
}

/** «المتابعة»: this client's part of the day's work, then what is missing or was switched off on purpose. */
function Following() {
  const t = useTranslations("platform.file");
  const tModule = useTranslations("platform.clients.service");
  const locale = useLocale();
  const { sources, now } = usePlatformData();
  const { act, manage } = useWorkActions();
  const { id, data } = useClientFile();
  const { client, modules, summary } = data;
  const work = useMemo(() => buildWork(sources, "all", now).filter((item) => item.clientId === id), [sources, now, id]);

  const services = clientTabHref(id, "services");
  const off = featuresOffCount(modules);
  const needsLogin = client.client_type !== "WHATSAPP";
  const hints = [
    ...modules.filter((m) => m.status === "PAUSED").map((m) => ({ key: `paused-${m.module}`, text: t("hint.paused", { service: tModule(m.module) }), href: services })),
    ...(!data.account && modules.some((m) => m.status === "ACTIVE" && !m.is_trial)
      ? [{ key: "no-agreement", text: t("hint.noAgreement"), href: clientTabHref(id, "subscription") }]
      : []),
    ...(needsLogin && summary.owner === null ? [{ key: "no-owner", text: t("hint.noOwner"), href: clientTabHref(id, "settings") }] : []),
    ...(needsLogin && subdomainUrl(client.subdomain) === null ? [{ key: "no-address", text: t("hint.noAddress"), href: clientViewHref(id, "brand") }] : []),
    ...(off > 0 ? [{ key: "features-off", text: t("hint.featuresOff", { count: off, n: formatNumber(off, locale) }), href: services }] : []),
  ];

  return (
    <PfPanel title={t("following")} action={<PfMore href={services}>{t("servicesLink")}</PfMore>} data-testid="client-following">
      {work.map((item) => (
        <WorkRow key={item.id} item={item} onAct={act} onManage={manage} />
      ))}
      {hints.length > 0 && (
        <div className="pf-pad">
          {hints.map((hint) => (
            <PfDetail
              key={hint.key}
              label={hint.text}
              action={
                <Link href={hint.href} className="pf-btn">
                  {t("open")}
                </Link>
              }
              data-testid={`hint-${hint.key}`}
            />
          ))}
        </div>
      )}
      {work.length === 0 && hints.length === 0 && <div className="pf-pad">{t("allClear")}</div>}
    </PfPanel>
  );
}

function AccountPanel() {
  const t = useTranslations("platform.file");
  const locale = useLocale();
  const { id, data, owed } = useClientFile();
  const { price, cycle } = usePriceText();
  return (
    <PfPanel title={t("account")} action={<PfMore href={clientTabHref(id, "subscription")}>{t("details")}</PfMore>} data-testid="client-account">
      <div className="pf-pad">
        <PfDetail label={t("owed")}>
          {owed.length === 0 ? moneyText([{ currency: data.client.default_currency, minor: 0 }], locale) : <PfTag tone="red">{moneyText(owed, locale)}</PfTag>}
        </PfDetail>
        <PfDetail label={t("agreement")}>{price === null ? t("noAgreement") : [price, cycle].filter(Boolean).join(" · ")}</PfDetail>
      </div>
    </PfPanel>
  );
}
