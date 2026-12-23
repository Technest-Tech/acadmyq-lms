"use client";

import {
  ArrowLeft,
  ArrowUpLeft,
  CalendarClock,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  Inbox,
  Plus,
  ReceiptText,
  Sparkles,
  TriangleAlert,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useId, useMemo, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { formatNumber } from "@/lib/money";
import { clientRows, inPeriodTab } from "./clients";
import { dayText, moneyParts, moneyText, smoothPath } from "./format";
import { PageHead } from "./page-head";
import { PfBadge, PfSelect } from "./parts";
import { deskToday, usePlatformData, type SourceKey } from "./platform-data";
import { belongsTo, SERVICE_SCOPES, type ServiceScope } from "./scope";
import { buildWork, clientsIn, collected, deptsOf, duesIn, filterWork, sumMoney, type WorkDept } from "./work";
import { useTeam } from "./use-team";
import { useWorkActions } from "./work-actions";
import { NewTaskDialog } from "./work-dialogs";
import { WorkRow } from "./work-row";

/** How many tasks the list opens on, as in the design. */
const FIRST_ROWS = 7;

/** «شغل اليوم»: everything waiting on the owner, the most harmful first, beside the month's money and the services. */
export function TodayScreen() {
  const t = useTranslations("platform");
  const locale = useLocale();
  const { session, can } = useAuth();
  const { sources, failed, now, refresh } = usePlatformData();
  const today = sources.dues?.today ?? deskToday(now);
  const firstName = session?.user.fullName.trim().split(/\s+/)[0] ?? "";

  return (
    <>
      <PageHead
        title={t("today.hello", { name: firstName })}
        sub={
          <>
            <CalendarDays size={15} aria-hidden />
            {dayText(today, locale, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}
          </>
        }
        start="today"
        newClient
      />
      <div className="pf-ui pf-pile" data-testid="today">
        {failed.length > 0 && (
          <div className="pf-note" role="alert" data-testid="today-incomplete">
            <span>{t("today.incomplete", { parts: failed.map((key) => t(`source.${key}`)).join(locale === "ar" ? "، " : ", ") })}</span>
            <button type="button" onClick={refresh}>
              {t("today.retry")}
            </button>
          </div>
        )}
        <Stats />
        <div className="pf-today">
          <WorkQueue />
          <div className="pf-pile">
            <CashCard today={today} />
            <ServicesCard />
            {can("platform.manage") && (
              <Link href="/admin/assistant" className="pf-ask">
                <Sparkles size={20} aria-hidden />
                {t("today.ask")}
                <ArrowLeft size={16} className="pf-flip" aria-hidden />
              </Link>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

function Stats() {
  const t = useTranslations("platform.today");
  const locale = useLocale();
  const { sources, known, settled, now, scope, work, setFilter } = usePlatformData();
  const owed = useMemo(
    () => sumMoney(duesIn(sources.dues?.late ?? [], sources.clients, scope).map((d) => ({ currency: d.currency, minor: d.remaining_minor }))),
    [sources, scope],
  );
  // The same question as the subscriptions list's tab, so the number here is the number of its rows.
  const renewals = useMemo(() => {
    const today = sources.dues?.today ?? deskToday(now);
    return clientRows(sources.clients, null, []).filter((row) => belongsTo(row.client, scope) && inPeriodTab(row, "week", today)).length;
  }, [sources, scope, now]);
  const n = (value: number) => formatNumber(value, locale);
  // A number nobody has read yet is a dash, never a zero.
  const from = (source: SourceKey, value: ReactNode) => (known.has(source) ? value : "—");
  const [lead, ...others] = owed;

  const body = (label: string, value: ReactNode, icon: typeof Wallet, tone: "red" | "orange" | "violet" | "green", more?: string) => (
    <>
      <PfBadge icon={icon} tone={tone} size={21} />
      <div>
        <small>{label}</small>
        <strong>{value}</strong>
        {more && <small className="pf-more-money">{more}</small>}
      </div>
      <ChevronLeft size={15} className="pf-flip" aria-hidden />
    </>
  );

  return (
    <div className="pf-stats">
      <button type="button" data-stat="urgent" onClick={() => setFilter((f) => ({ ...f, urgentOnly: true }))}>
        {body(t("stat.urgent"), settled ? n(work.filter((item) => item.urgent).length) : "—", TriangleAlert, "red")}
      </button>
      <Link href="/admin/accounts?tab=proofs" data-stat="proofs">
        {body(t("stat.proofs"), from("dues", n(work.filter((item) => item.kind === "proof").length)), ReceiptText, "orange")}
      </Link>
      <Link href="/admin/subscriptions?tab=week" data-stat="renewals">
        {body(t("stat.renewals"), from("clients", n(renewals)), CalendarClock, "violet")}
      </Link>
      <Link href="/admin/accounts?state=late" data-stat="owed">
        {body(
          t("stat.owed"),
          from("dues", moneyText([lead ?? { currency: "EGP", minor: 0 }], locale)),
          Wallet,
          "green",
          others.length > 0 ? moneyText(others, locale) : undefined,
        )}
      </Link>
    </div>
  );
}

function WorkQueue() {
  const t = useTranslations("platform");
  const locale = useLocale();
  const { work, later: putOff, settled, filter, setFilter } = usePlatformData();
  const { act, manage } = useWorkActions();
  const team = useTeam();
  const [later, setLater] = useState(false);
  const [adding, setAdding] = useState(false);
  const [all, setAll] = useState(false);
  // Somebody who works alone has no "mine": a filter left on when team mode was put out must not hide work.
  const asked = { ...filter, mineOnly: filter.mineOnly && team.on };
  const source = later ? putOff : work;
  const list = filterWork(source, later ? { ...asked, urgentOnly: false, mineOnly: false } : asked);
  const depts = deptsOf(source, filter.dept);
  const pick = (next: { later?: boolean; urgentOnly?: boolean; mineOnly?: boolean }) => {
    setLater(next.later === true);
    setFilter((f) => ({ ...f, urgentOnly: next.urgentOnly === true, mineOnly: next.mineOnly === true }));
  };
  const shown = all ? list : list.slice(0, FIRST_ROWS);

  const tab = (label: string, on: boolean, pick: () => void, key: string) => (
    <button type="button" aria-pressed={on} onClick={pick} data-tab={key}>
      {label}
    </button>
  );

  return (
    <section className="pf-panel pf-queue" aria-label={t("work.list")} data-testid="work-queue">
      <div className="pf-panel-head">
        <h2>
          {t("work.list")}
          {settled && (
            <span className="pf-num" data-testid="work-count">
              {formatNumber(list.length, locale)}
            </span>
          )}
        </h2>
        <button type="button" className="pf-btn" onClick={() => setAdding(true)} data-testid="new-task-open">
          <Plus size={17} aria-hidden />
          {t("work.new")}
        </button>
      </div>
      <div className="pf-sort">
        <div role="group" aria-label={t("work.show")}>
          {tab(t("work.all"), !later && !asked.urgentOnly && !asked.mineOnly, () => pick({}), "all")}
          {tab(t("work.urgentOnly"), !later && asked.urgentOnly, () => pick({ urgentOnly: true }), "urgent")}
          {tab(t("work.later"), later, () => pick({ later: true }), "later")}
          {team.on && tab(t("work.mine"), !later && asked.mineOnly, () => pick({ mineOnly: true }), "mine")}
        </div>
        <PfSelect
          aria-label={t("work.deptLabel")}
          data-testid="dept"
          value={filter.dept ?? ""}
          onChange={(e) => setFilter((f) => ({ ...f, dept: e.target.value === "" ? null : (e.target.value as WorkDept) }))}
        >
          <option value="">{t("work.allDepts")}</option>
          {depts.map((dept) => (
            <option key={dept} value={dept}>
              {t(`work.dept.${dept}`)}
            </option>
          ))}
        </PfSelect>
      </div>

      {list.length === 0 ? (
        <div className="pf-empty" data-testid="work-empty">
          <Inbox aria-hidden />
          <strong>{t(settled ? "work.none" : "loading")}</strong>
        </div>
      ) : (
        shown.map((item) => <WorkRow key={item.id} item={item} onAct={act} onManage={manage} />)
      )}
      {list.length > FIRST_ROWS && (
        <button type="button" className="pf-expand" aria-expanded={all} onClick={() => setAll((open) => !open)} data-testid="work-expand">
          {all ? t("work.less") : t("work.more", { n: formatNumber(list.length, locale) })}
          <ChevronDown size={16} style={{ transform: all ? "rotate(180deg)" : undefined }} aria-hidden />
        </button>
      )}
      {adding && <NewTaskDialog onClose={() => setAdding(false)} />}
    </section>
  );
}

/** What came in this month, day by day, from the payments book. */
function CashCard({ today }: { today: string }) {
  const t = useTranslations("platform.today");
  const locale = useLocale();
  const gradient = useId();
  const { sources, known, scope } = usePlatformData();
  const { sums, days } = useMemo(
    () => collected(sources.payments, sources.clients, scope, today),
    [sources.payments, sources.clients, scope, today],
  );
  const ready = known.has("payments");
  const [lead = { currency: "EGP", minor: 0 }, ...others] = sums;
  const { amount, unit } = moneyParts(lead, locale);
  const line = smoothPath(days);
  const day = (iso: string) => dayText(iso, locale, { day: "numeric", month: "long" });

  return (
    <section className="pf-cash" data-testid="cash">
      <div className="pf-spread">
        <span>{t("cash", { month: dayText(today, locale, { month: "long" }) })}</span>
        <Link href="/admin/performance" aria-label={t("cashMore")} title={t("cashMore")}>
          <ArrowUpLeft size={20} className="pf-flip" aria-hidden />
        </Link>
      </div>
      <h2>
        {ready ? (
          <>
            {amount} <em>{unit}</em>
          </>
        ) : (
          "—"
        )}
      </h2>
      {ready && others.length > 0 && <small>{moneyText(others, locale)}</small>}
      <svg className="pf-spark" preserveAspectRatio="none" viewBox="0 0 100 40" aria-hidden>
        {ready && (
          <>
            <defs>
              <linearGradient x1="0" x2="0" y1="0" y2="1" id={gradient}>
                <stop stopColor="var(--pf-cash-line)" stopOpacity=".19" />
                <stop offset="1" stopColor="var(--pf-cash-line)" stopOpacity=".01" />
              </linearGradient>
            </defs>
            <path fill={`url(#${gradient})`} d={`${line}L100 40H0Z`} />
            <path vectorEffect="non-scaling-stroke" strokeWidth="3" fill="none" stroke="var(--pf-cash-line)" d={line} />
          </>
        )}
      </svg>
      <div className="pf-spread" dir="ltr">
        <small dir="auto">{day(`${today.slice(0, 8)}01`)}</small>
        <small dir="auto">{day(today)}</small>
      </div>
      <Link href="/admin/performance" className="pf-cash-more">
        {t("cashMore")}
        <ArrowLeft size={16} className="pf-flip" aria-hidden />
      </Link>
    </section>
  );
}

const STATUSES = ["ACTIVE", "TRIAL", "SUSPENDED"] as const;

/** Each service with its clients and how many of them have something waiting; inside one service, its clients by status. */
function ServicesCard() {
  const t = useTranslations("platform");
  const locale = useLocale();
  const { sources, known, now, scope, setScope } = usePlatformData();
  const n = (value: number) => formatNumber(value, locale);
  const ready = known.has("clients");
  const { clients } = sources;
  const waiting = useMemo(
    () => new Map(SERVICE_SCOPES.map((service) => [service, buildWork(sources, service, now)])),
    [sources, now],
  );

  const row = (count: number, busy: number) =>
    ready ? [t("today.accounts", { count, n: n(count) }), busy > 0 ? t("today.waiting", { count: busy, n: n(busy) }) : ""].filter(Boolean).join(" · ") : "—";
  const square = (service: ServiceScope) => <i style={{ background: `var(--pf-scope-${service})` }} aria-hidden />;
  const chevron = <ChevronLeft size={16} className="pf-flip" aria-hidden />;

  return (
    <section className="pf-panel" data-testid="services">
      <div className="pf-panel-head">
        <h2>{t(scope === "all" ? "today.services" : "today.clients")}</h2>
        <Link href={scope === "all" ? "/admin/performance" : "/admin/clients"} className="pf-link">
          {t("today.details")}
          <ArrowLeft size={15} className="pf-flip" aria-hidden />
        </Link>
      </div>
      {scope === "all"
        ? SERVICE_SCOPES.map((service) => (
            <button type="button" className="pf-line" key={service} data-service={service} onClick={() => setScope(service)}>
              {square(service)}
              <span>
                {t(`scope.${service}`)}
                <small>{row(clients.filter((c) => belongsTo(c, service)).length, clientsIn(waiting.get(service) ?? []))}</small>
              </span>
              {chevron}
            </button>
          ))
        : STATUSES.map((status) => {
            const mine = new Set(clients.filter((c) => c.status === status && belongsTo(c, scope)).map((c) => c.id));
            return (
              <Link href={`/admin/clients?status=${status}`} className="pf-line" key={status} data-status={status}>
                {square(scope)}
                <span>
                  {t(`today.status.${status}`)}
                  <small>
                    {row(mine.size, clientsIn((waiting.get(scope) ?? []).filter((item) => item.clientId !== null && mine.has(item.clientId))))}
                  </small>
                </span>
                {chevron}
              </Link>
            );
          })}
    </section>
  );
}
