"use client";

import { HandCoins, ListFilter, Plus, Search, Settings2, UsersRound } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useAuth } from "@/components/auth-provider";
import { Modal } from "@/components/ui/modal";
import { useToast } from "@/components/ui/toast";
import {
  getLead,
  getSalesWorkspace,
  LEAD_SOURCES,
  LEAD_STAGES,
  listLeads,
  logLeadContact,
  type LeadList,
  type LeadRow,
  type LeadStage,
  type SalesWorkspace,
} from "@/lib/api";
import { INBOX_CAPABILITY } from "@/lib/inbox-api";
import { formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";
import { Commissions } from "./commissions";
import { ConvertLeadFlow } from "./convert-lead-flow";
import { OutcomeSheet, resultOf, sendFollowUp, type Saved } from "./follow-up";
import { InboxWaiting } from "./inbox-waiting";
import { chatLink, hasBookedTrial, heldBy, isManager, isSettled } from "./lead-facts";
import { LeadDrawer } from "./lead-drawer";
import { LeadForm } from "./lead-form";
import { LeadCards, LeadTable, type ListProps } from "./lead-list";
import { LeadSettings } from "./lead-settings";
import css from "./leads.module.css";
import { RangePicker, rangeDays, type DayRange } from "./range-picker";
import dialog from "./forms.module.css";

const PAGE = 50;
/** The most the server sends at once; past it the search does better than scrolling. */
const MOST = 500;

/** Below this width the table does not fit beside the sidebar, and becomes a list of cards. */
const COMPACT = "(max-width: 1279px)";
const watchCompact = (notify: () => void) => {
  const query = matchMedia(COMPACT);
  query.addEventListener("change", notify);
  return () => query.removeEventListener("change", notify);
};
const useCompact = () => useSyncExternalStore(watchCompact, () => matchMedia(COMPACT).matches, () => false);

/** The open lead lives in the address (`/crm#<id>`): a link opens it, and the phone's back button closes it. */
const inAddress = () => /^#([0-9a-f-]{36})$/i.exec(window.location.hash)?.[1] ?? null;

/** The lead being contacted, kept for this browser tab: a phone may reload the page while WhatsApp is open. */
const PENDING = "crm_pending_contact";
function pendingContact(id?: string | null): string | null {
  try {
    if (id === undefined) return sessionStorage.getItem(PENDING);
    if (id === null) sessionStorage.removeItem(PENDING);
    else sessionStorage.setItem(PENDING, id);
  } catch {
    /* private mode */
  }
  return null;
}

type Tab = LeadStage | "all" | "due";
type Dialog = { kind: "new" | "settings" | "commissions" } | { kind: "enrol"; lead: LeadRow };

export function Leads() {
  const t = useTranslations("crm");
  const locale = useLocale();
  const { can, session } = useAuth();
  const compact = useCompact();
  const toast = useToast();
  const role = session?.role;
  const me = session?.user.id;
  const canManage = can("crm.manage");
  const manager = isManager(role) && canManage;
  const academy = session?.academy?.displayName ?? "";
  // The reps' own WhatsApp numbers, linked for reading: only where the academy has them.
  const inbox = session?.capabilities?.includes(INBOX_CAPABILITY) ?? false;

  const [workspace, setWorkspace] = useState<SalesWorkspace | null>(null);
  const [tab, setTab] = useState<Tab>("all");
  const [typed, setTyped] = useState("");
  const [search, setSearch] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [source, setSource] = useState("");
  const [campaign, setCampaign] = useState("");
  const [section, setSection] = useState("");
  const [owner, setOwner] = useState("");
  const [range, setRange] = useState<DayRange>({ preset: "all" });
  const [limit, setLimit] = useState(PAGE);
  const [version, setVersion] = useState(0);
  const [loaded, setLoaded] = useState<{ key: string; list: LeadList | null; failed: boolean } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [asked, setAsked] = useState<{ lead: LeadRow; start?: LeadStage } | null>(null);
  const [shown, setShown] = useState<Dialog | null>(null);

  const refresh = useCallback(() => setVersion((n) => n + 1), []);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(typed.trim()), 300);
    return () => clearTimeout(timer);
  }, [typed]);

  useEffect(() => {
    let live = true;
    void getSalesWorkspace()
      .then((r) => live && setWorkspace(r))
      .catch(() => {}); // asked again with the next refresh; the list says when nothing loads
    return () => {
      live = false;
    };
  }, [version]);

  const query = useMemo(() => {
    const days = rangeDays(range);
    return {
      page: 1,
      pageSize: limit,
      sort: tab === "due" ? "follow_up,time" : "-created_at",
      // Digits typed on an Arabic keyboard are the same number.
      search: search.replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))),
      filter: {
        ...(tab === "due" ? { due: "planned" } : tab === "all" ? {} : { stage: tab }),
        source,
        campaign,
        department: section,
        assignee: owner,
        ...(days ?? {}),
      },
    };
  }, [tab, limit, search, source, campaign, section, owner, range]);
  const key = `${JSON.stringify(query)}#${version}`;

  useEffect(() => {
    let live = true;
    void listLeads(query)
      .then((list) => live && setLoaded({ key, list, failed: false }))
      .catch(() => live && setLoaded((old) => ({ key, list: old?.list ?? null, failed: true })));
    return () => {
      live = false;
    };
  }, [query, key]);

  // Back from WhatsApp, or the phone was unlocked: colleagues may have changed the list meanwhile.
  useEffect(() => {
    const check = () => document.visibilityState === "visible" && refresh();
    const timer = setInterval(check, 30_000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [refresh]);

  useEffect(() => {
    const read = () => setOpenId(inAddress());
    read();
    window.addEventListener("popstate", read);
    window.addEventListener("hashchange", read);
    return () => {
      window.removeEventListener("popstate", read);
      window.removeEventListener("hashchange", read);
    };
  }, []);
  const open = useCallback((id: string) => {
    window.history.pushState(null, "", `#${id}`);
    setOpenId(id);
  }, []);
  const close = useCallback(() => {
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    setOpenId(null);
  }, []);

  // The page was reloaded while WhatsApp was open: ask for the outcome again.
  useEffect(() => {
    const id = pendingContact();
    if (!id) return;
    let live = true;
    void getLead(id)
      .then((r) => live && setAsked({ lead: r.lead }))
      .catch(() => pendingContact(null));
    return () => {
      live = false;
    };
  }, []);

  const list = loaded?.list ?? null;
  const failed = loaded?.key === key && loaded.failed;
  const rows = list?.rows ?? [];
  const all = list ? Object.values(list.stages).reduce((sum, n) => sum + n, 0) : 0;
  const number = (n: number) => formatNumber(n, locale);

  const mayWork = (lead: LeadRow) => canManage && heldBy(lead, workspace, me, role) === null;
  const nothingAsked = () => {
    pendingContact(null);
    setAsked(null);
  };

  function saved({ lead, stage, enrol, warnings }: Saved) {
    nothingAsked();
    refresh();
    toast.success(t("page.saved", { name: lead.full_name, stage: t(`stage.${stage}`) }));
    warnings?.forEach(toast.info); // the teacher has something else at that hour
    // `lead` was read before the payment was saved.
    if (enrol) setShown({ kind: "enrol", lead: { ...lead, payment_state: "CONFIRMED" } });
  }

  /** Changed on the row itself. What needs an answer first (which lesson, how much) opens its form. */
  async function setStage(lead: LeadRow, stage: LeadStage) {
    if (stage === "PAYMENT" || stage === "SUBSCRIBED" || (stage === "TRIAL" && !hasBookedTrial(lead))) {
      setAsked({ lead, start: stage });
      return;
    }
    const reply = await sendFollowUp(lead, { result: resultOf(stage) });
    if ("error" in reply) {
      toast.error(t(`outcome.${reply.error}`));
      refresh();
    } else saved({ lead, stage: reply.stage, enrol: false });
  }

  const listProps: ListProps = {
    rows,
    chat: (lead) => chatLink(lead, academy, t, locale),
    owner: (lead) => (lead.assignee_id ? (workspace?.team[lead.assignee_id] ?? t("page.formerOwner")) : (lead.last_author ?? null)),
    mayWork,
    mayMove: (lead) => mayWork(lead) && !isSettled(lead, role),
    onOpen: (lead) => open(lead.id),
    onContact: (lead, via) => {
      void logLeadContact(lead.id, via).catch(() => {});
      pendingContact(lead.id);
      setAsked({ lead });
    },
    onRecord: (lead) => setAsked({ lead }),
    onStage: (lead, stage) => void setStage(lead, stage),
  };

  // The sections the caller can tell apart: all of them for a manager, their own for a rep.
  const sections = (workspace?.departments ?? []).filter((d) => !workspace?.my_departments || workspace.my_departments.includes(d.code));
  const showSections = sections.length > 1 || (!workspace?.my_departments && sections.length > 0);
  const team = Object.entries(workspace?.team ?? {});
  const campaigns = list?.campaigns ?? [];
  const filters = [source, campaign, section, owner, range.preset === "all" ? "" : range.preset].filter(Boolean).length;
  const pick = (set: (value: string) => void) => (e: { target: { value: string } }) => {
    set(e.target.value);
    setLimit(PAGE);
  };
  const tabs: { id: Tab; name: string; count: number }[] = [
    { id: "due", name: t("page.due"), count: list?.due ?? 0 },
    { id: "all", name: t("page.all"), count: all },
    ...LEAD_STAGES.map((id) => ({ id, name: t(`stage.${id}`), count: list?.stages[id] ?? 0 })),
  ];

  return (
    <div className={css.page} data-testid="crm-leads">
      <header className={css.head}>
        <h1>{t("title")}</h1>
        {canManage && (
          <button type="button" className={cn(css.btn, css.primary)} onClick={() => setShown({ kind: "new" })} data-testid="crm-new-lead">
            <Plus size={18} aria-hidden />
            {t("newLead")}
          </button>
        )}
      </header>

      {inbox && <InboxWaiting refreshToken={version} onOpenLead={open} onChanged={refresh} />}

      <div className={css.tabs} role="tablist" aria-label={t("page.tabs")}>
        {tabs.map(({ id, name, count }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={css.tab}
            data-stage={id === "all" || id === "due" ? undefined : id}
            data-due={id === "due" && count > 0 ? true : undefined}
            onClick={() => {
              setTab(id);
              setLimit(PAGE);
            }}
          >
            <b>{number(count)}</b>
            <span>
              {id !== "all" && id !== "due" && <span className={css.dot} />}
              {name}
            </span>
          </button>
        ))}
      </div>

      <div className={css.toolbar}>
        <label className={css.search}>
          <Search size={16} aria-hidden />
          <input value={typed} onChange={(e) => setTyped(e.target.value)} type="search" placeholder={t(compact ? "page.searchShort" : "page.search")} aria-label={t("page.searchShort")} />
        </label>
        <button type="button" className={cn(css.btn, css.ghost, css.toggle)} aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}>
          <ListFilter size={16} aria-hidden />
          {t("page.filter")}
          {filters > 0 && <span className={css.count}>{number(filters)}</span>}
        </button>
        <div className={css.more} data-open={showFilters}>
          <select className={css.select} value={source} onChange={pick(setSource)} aria-label={t("page.source")}>
            <option value="">{t("page.allSources")}</option>
            {LEAD_SOURCES.map((id) => (
              <option key={id} value={id}>
                {t(`source.${id}`)}
              </option>
            ))}
          </select>
          {(campaigns.length > 1 || campaign) && (
            <select className={cn(css.select, css.wide)} value={campaign} onChange={pick(setCampaign)} aria-label={t("page.campaign")}>
              <option value="">{t("page.allCampaigns")}</option>
              {campaigns.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name} ({number(c.leads)})
                </option>
              ))}
            </select>
          )}
          {showSections && (
            <select className={css.select} value={section} onChange={pick(setSection)} aria-label={t("page.section")}>
              <option value="">{t("work.sections.all")}</option>
              {sections.map((d) => (
                <option key={d.code} value={d.code}>
                  {d.name}
                </option>
              ))}
              <option value="none">{t("work.sections.none")}</option>
            </select>
          )}
          {team.length > 1 && (
            <select className={css.select} value={owner} onChange={pick(setOwner)} aria-label={t("page.owner")}>
              <option value="">{t("page.everyone")}</option>
              {me && workspace?.team[me] && <option value={me}>{t("page.mine")}</option>}
              {team
                .filter(([id]) => id !== me)
                .map(([id, name]) => (
                  <option key={id} value={id}>
                    {name}
                  </option>
                ))}
              <option value="none">{t("page.noOwner")}</option>
            </select>
          )}
          <RangePicker
            value={range}
            onChange={(next) => {
              setRange(next);
              setLimit(PAGE);
            }}
          />
          <button type="button" className={cn(css.btn, css.ghost)} onClick={() => setShown({ kind: "commissions" })}>
            <HandCoins size={16} aria-hidden />
            {t("work.commission.title")}
          </button>
          {manager && (
            <button type="button" className={cn(css.btn, css.ghost)} disabled={!workspace} onClick={() => setShown({ kind: "settings" })}>
              <Settings2 size={16} aria-hidden />
              {t("page.settings")}
            </button>
          )}
        </div>
      </div>

      {failed && (
        <div className={css.banner} role="alert">
          {t("page.loadFailed")}
          <button type="button" className={cn(css.btn, css.ghost, css.compactBtn)} onClick={refresh}>
            {t("work.retry")}
          </button>
        </div>
      )}

      {!list && !failed && <p className={css.empty}>{t("work.loading")}</p>}
      {list && rows.length === 0 && (
        <div className={css.empty}>
          <UsersRound size={40} aria-hidden />
          <p>{t(tab === "due" && !search && !filters ? "page.emptyDue" : search || filters || tab !== "all" ? "page.emptyFiltered" : "page.empty")}</p>
        </div>
      )}
      {rows.length > 0 && (compact ? <LeadCards {...listProps} /> : <LeadTable {...listProps} />)}
      {list && list.total > rows.length && rows.length > 0 && (
        limit < MOST ? (
          <button type="button" className={cn(css.btn, css.ghost, css.loadMore)} onClick={() => setLimit((n) => Math.min(n + PAGE, MOST))}>
            {t("page.more", { count: list.total - rows.length })}
          </button>
        ) : (
          <p className={css.tooMany}>{t("page.tooMany", { n: number(MOST) })}</p>
        )
      )}

      {openId && workspace && (
        <LeadDrawer
          key={openId}
          leadId={openId}
          workspace={workspace}
          academy={academy}
          canManage={canManage}
          refreshToken={version}
          onClose={close}
          onChanged={refresh}
          onSaved={saved}
          onEnrol={(lead) => setShown({ kind: "enrol", lead })}
        />
      )}
      {asked && workspace && (
        <OutcomeSheet
          key={asked.lead.id}
          lead={asked.lead}
          start={asked.start}
          workspace={workspace}
          onClose={nothingAsked}
          onSaved={saved}
          onStale={() => {
            refresh();
            void getLead(asked.lead.id)
              .then((r) => setAsked((now) => now && { ...now, lead: r.lead }))
              .catch(nothingAsked);
          }}
        />
      )}

      {shown && (
        <Modal
          open
          themeClassName={dialog.dialog}
          onClose={() => setShown(null)}
          closeLabel={t("drawer.close")}
          title={t(shown.kind === "new" ? "form.title" : shown.kind === "settings" ? "page.settings" : shown.kind === "commissions" ? "work.commission.title" : "convert.title")}
          description={shown.kind === "enrol" ? t("convert.description") : undefined}
          size={shown.kind === "enrol" ? "xl" : "md"}
        >
          {shown.kind === "new" && (
            <LeadForm
              workspace={workspace}
              onCancel={() => setShown(null)}
              onCreated={() => {
                setShown(null);
                refresh();
                toast.success(t("alerts.created"));
              }}
            />
          )}
          {shown.kind === "commissions" && <Commissions />}
          {shown.kind === "settings" && workspace && <LeadSettings workspace={workspace} inbox={inbox} onSaved={(message) => { refresh(); toast.success(message); }} />}
          {shown.kind === "enrol" && (
            <ConvertLeadFlow
              lead={shown.lead}
              onCancel={() => setShown(null)}
              onDone={(created) => {
                setShown(null);
                refresh();
                toast.success(t(created ? "alerts.converted" : "alerts.linked"));
              }}
            />
          )}
        </Modal>
      )}
    </div>
  );
}
