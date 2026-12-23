"use client";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useLocale, useTranslations } from "next-intl";
import {
  ArrowLeft,
  ArrowRight,
  CalendarDays,
  CheckCheck,
  ChevronDown,
  ClipboardPenLine,
  Ellipsis,
  Pencil,
  CalendarClock,
  Filter,
  History,
  LayoutGrid,
  ListChecks,
  ListFilter,
  MessageCircle,
  Plus,
  Search,
  Settings2,
  HandCoins,
  UserRound,
  UserRoundCheck,
  UsersRound,
  Wallet,
  X,
} from "lucide-react";
import { useAuth } from "@/components/auth-provider";
import { isOffice } from "./lead-badges";
import { KhatamLattice } from "@/components/ornaments";
import { Modal } from "@/components/ui/modal";
import { academyFormat, academyNow } from "@/lib/academy-clock";
import {
  ApiError,
  assignLead,
  LEAD_STATUSES,
  LEAD_SOURCES,
  listLeads,
  type LeadBucket,
  type LeadCase,
  type LeadRow,
  type SalesWorkspace,
  type LeadSummary,
} from "@/lib/api";

import { formatNumber } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import { Customer, Stage, Contact, NextStep } from "./customer";
import css from "./customer.module.css";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuItem,
  DropdownMenuContent,
} from "@/components/ui/dropdown-menu";
import styles from "./workspace.module.css";

const sections = ["follow", "clients", "trials", "payments"] as const;
type Section = (typeof sections)[number];
const buckets: LeadBucket[] = ["overdue", "today", "unscheduled", "upcoming"];
const sectionIcons = {
  follow: ListChecks,
  clients: UsersRound,
  trials: CalendarDays,
  payments: Wallet,
};
const sorts = {
  oldest: "follow_up,time,created_at",
  recent: "-created_at",
  name: "name",
};
const trialStates = ["SCHEDULED", "COMPLETED", "NO_SHOW", "CANCELLED"] as const;
type LeadEvent =
  | "edit"
  | "trial"
  | "detail"
  | "log"
  | "assign"
  | "wa"
  | "pay"
  | "paid"
  | "convert";
const cases: LeadCase[] = ["new", "later", "trial", "payment"];
/**
 * The one thing to do next for a lead, from where it stands. Null = talk to them and log it, which
 * the WhatsApp and log buttons already are.
 */
function nextStep(r: LeadRow, now: Date, office: boolean): LeadEvent | null {
  if (r.payment_state === "PENDING") return "paid";
  // Once paid, the lead is the office's to enrol; sales has nothing left to do on it.
  if (r.payment_state === "CONFIRMED")
    return r.converted_student_id || !office ? null : "convert";
  if (r.converted_student_id) return null;
  const trialLive = r.trial_id !== null && r.trial_status === "SCHEDULED";
  if (r.status === "INTERESTED" && !trialLive) return "trial";
  if (r.status === "TRIAL") {
    if (r.trial_status === "COMPLETED") return "pay";
    if (r.trial_status === "NO_SHOW" || r.trial_status === "CANCELLED")
      return "trial";
    if (
      trialLive &&
      r.trial_scheduled_at_utc &&
      new Date(r.trial_scheduled_at_utc) < now
    )
      return "detail";
  }
  return null;
}
type QueueResponse = Awaited<ReturnType<typeof listLeads>>;
type Props = {
  workspace: SalesWorkspace | null;
  summary: LeadSummary | null;
  refreshToken: number;
  onOpen: (action: LeadEvent, lead: LeadRow) => void;
  onNew: () => void;
  onSettings: () => void;
  onCommissions: () => void;
  onClaim: (conflict: boolean) => void;
  board: ReactNode;
  /** Shown above the list on the follow-up section (who is waiting on a sales WhatsApp line). */
  banner?: ReactNode;
  error: boolean;
  onRetry: () => void;
};
function Nav({
  section,
  onSwitch,
  onNew,
  mobile,
}: {
  section: Section;
  onSwitch: (s: Section) => void;
  onNew: () => void;
  mobile?: boolean;
}) {
  const t = useTranslations("crm"),
    { can } = useAuth();
  return (
    <nav
      className={mobile ? styles.mobileNav : styles.nav}
      aria-label={t("title")}
    >
      {sections.map((key, i) => {
        const Icon = sectionIcons[key];
        return (
          <div key={key} className="contents">
            {i === 2 && mobile && can("crm.manage") && (
              <button
                className={styles.add}
                onClick={onNew}
                aria-label={t("newLead")}
              >
                <Plus size={25} />
              </button>
            )}
            <button
              onClick={() => onSwitch(key)}
              aria-current={key === section ? "page" : undefined}
            >
              <Icon size={mobile ? 21 : 18} />
              {t(`work.${key}`)}
            </button>
          </div>
        );
      })}
    </nav>
  );
}
export function Workspace({
  workspace,
  summary,
  refreshToken,
  onOpen,
  onNew,
  onSettings,
  onCommissions,
  onClaim,
  board,
  banner,
  error,
  onRetry,
}: Props) {
  const t = useTranslations("crm"),
    locale = useLocale();
  const { session, can } = useAuth();
  const manage = can("crm.manage"),
    userId = session?.user.id;
  const [portal, setPortal] = useState<HTMLElement | null>(null);
  const [section, setSection] = useState<Section>("follow");
  const [bucket, setBucket] = useState<LeadBucket | "open">("open");
  const [waiting, setWaiting] = useState<LeadCase | "">("");
  const [page, setPage] = useState(1),
    [tick, setTick] = useState(0);
  const [search, setSearch] = useState(""),
    [query, setQuery] = useState("");
  const [agent, setAgent] = useState(""),
    [dept, setDept] = useState(""),
    [status, setStatus] = useState(""),
    [source, setSource] = useState("");
  const [sort, setSort] = useState<keyof typeof sorts>("oldest");
  const [payment, setPayment] = useState("PENDING");
  const [showBoard, setShowBoard] = useState(false),
    [filters, setFilters] = useState(false);
  const [response, setResponse] = useState<QueueResponse | null>(null);
  const [loading, setLoading] = useState(true),
    [failed, setFailed] = useState(false);
  const [claiming, setClaiming] = useState(""),
    [claimError, setClaimError] = useState(false);
  const [stamp, setStamp] = useState(() => academyNow());
  const team = workspace?.team ?? {};
  // Sections the caller can tell apart: all of them for a manager, her own for a rep.
  const sectionNames = Object.fromEntries(
    (workspace?.departments ?? []).map((d) => [d.code, d.name]),
  );
  const mySections = (workspace?.departments ?? []).filter(
    (d) =>
      !workspace?.my_departments || workspace.my_departments.includes(d.code),
  );
  const showSections =
    mySections.length > 1 ||
    (!workspace?.my_departments && mySections.length > 0);
  const admin =
    session?.role === "ACADEMY_OWNER" || session?.role === "SUPER_ADMIN";
  const office = isOffice(session?.role);
  const scope =
    section === "trials" ? "TRIAL" : section === "payments" ? "" : status;
  const active = !!(search || agent || status || source || dept || waiting);
  useEffect(() => {
    setPortal(document.getElementById("crm-mobile-nav"));
    const check = () => {
      if (document.visibilityState === "visible") setTick((n) => n + 1);
    };
    const timer = setInterval(check, 30000);
    document.addEventListener("visibilitychange", check);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);
  useEffect(() => {
    if (search === query) return;
    const timer = setTimeout(() => {
      setPage(1);
      setQuery(search);
    }, 250);
    return () => clearTimeout(timer);
  }, [search, query]);
  const requestKey = JSON.stringify({
    section,
    agent,
    dept,
    status,
    scope,
    source,
    sort,
    bucket,
    waiting,
    payment,
    page,
    query,
  });
  const [loadedKey, setLoadedKey] = useState("");
  useEffect(() => {
    let live = true;
    if (showBoard) return;
    setLoading(true);
    void listLeads({
      page,
      pageSize: 20,
      sort: sorts[sort],
      search: query
        .trim()
        .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d))),
      filter: {
        ...(section === "follow" ? { due: bucket, waiting } : {}),
        status: scope,
        source,
        assignee: agent,
        department: dept,
        ...(section === "trials" ? { trial: status } : {}),
        ...(section === "payments" ? { payment } : {}),
      },
    })
      .then((r) => {
        if (!live) return;
        if (!r.rows.length && page > 1) {
          setPage(1);
          return;
        }
        setResponse(r);
        setLoadedKey(requestKey);
        setStamp(academyNow());
        setFailed(false);
      })
      .catch(() => {
        if (live) setFailed(true);
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
  }, [
    section,
    page,
    sort,
    scope,
    query,
    bucket,
    waiting,
    payment,
    source,
    agent,
    dept,
    status,
    showBoard,
    refreshToken,
    tick,
    requestKey,
  ]);
  function reset() {
    setSearch("");
    setQuery("");
    setAgent("");
    setDept("");
    setSort(section === "clients" ? "recent" : "oldest");
    setSource("");
    setStatus("");
    setPage(1);
    setBucket("open");
    setWaiting("");
    setPayment("PENDING");
    setShowBoard(false);
    setClaimError(false);
  }
  function scrollTop() {
    document.getElementById("crm-work")?.closest("main")?.scrollTo({ top: 0 });
  }
  function change(s: Section) {
    reset();
    setSection(s);
    setSort(s === "clients" ? "recent" : "oldest");
    scrollTop();
  }
  async function claim(r: LeadRow) {
    if (claiming || !userId) return;
    setClaimError(false);
    setClaiming(r.id);
    try {
      await assignLead(r.id, r.work_version ?? 0, userId);
      onClaim(false);
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) onClaim(true);
      else setClaimError(true);
    } finally {
      setClaiming("");
    }
  }
  const total = response?.total ?? 0;
  const counts = response?.buckets;
  const caseCounts = response?.cases;
  const date = academyFormat(numeralLocale(locale), {
    weekday: "long",
    day: "numeric",
    month: "long",
  }).format(stamp);

  const input = (
    value: string,
    fn: (v: string) => void,
    label: string,
    children: ReactNode,
  ) => (
    <label>
      <span>{label}</span>
      <select
        aria-label={label}
        value={value}
        onChange={(e) => {
          fn(e.target.value);
          setPage(1);
        }}
      >
        {children}
      </select>
    </label>
  );
  const controls = (
    <>
      {section === "follow" &&
        input(
          waiting,
          (v) => setWaiting(v as LeadCase | ""),
          t("work.case.label"),
          <>
            <option value="">{t("work.case.all")}</option>
            {cases.map((k) => (
              <option key={k} value={k}>
                {t(`work.case.${k}`)}
                {caseCounts?.[k] === undefined
                  ? ""
                  : ` (${formatNumber(caseCounts[k], locale)})`}
              </option>
            ))}
          </>,
        )}
      {section !== "payments" &&
        input(
          status,
          setStatus,
          t("filters.status"),
          <>
            <option value="">
              {t(section === "trials" ? "work.allTrials" : "work.allStages")}
            </option>
            {section === "trials"
              ? trialStates.map((s) => (
                  <option key={s} value={s}>
                    {t(`trialStatus.${s}`)}
                  </option>
                ))
              : LEAD_STATUSES.filter(
                  (k) => section !== "follow" || k !== "LOST",
                ).map((s) => (
                  <option key={s} value={s}>
                    {t(`status.${s}`)}
                  </option>
                ))}
          </>,
        )}
      {input(
        agent,
        setAgent,
        t("work.agent"),
        <>
          <option value="">{t("work.everyone")}</option>
          {userId && team[userId] && (
            <option value={userId}>{t("work.mine")}</option>
          )}
          <option value="none">{t("work.none")}</option>
          {Object.entries(team)
            .filter(([id]) => id !== userId)
            .map(([id, n]) => (
              <option key={id} value={id}>
                {n}
              </option>
            ))}
        </>,
      )}
      {showSections &&
        input(
          dept,
          setDept,
          t("work.sections.label"),
          <>
            <option value="">{t("work.sections.all")}</option>
            {mySections.map((d) => (
              <option key={d.code} value={d.code}>
                {d.name}
              </option>
            ))}
            <option value="none">{t("work.sections.none")}</option>
          </>,
        )}
      {input(
        source,
        setSource,
        t("filters.source"),
        <>
          <option value="">{t("work.allSources")}</option>
          {LEAD_SOURCES.map((s) => (
            <option key={s} value={s}>
              {t(`source.${s}`)}
            </option>
          ))}
        </>,
      )}
      {input(
        sort,
        (v) => setSort(v as keyof typeof sorts),
        t("work.sort"),
        (Object.keys(sorts) as (keyof typeof sorts)[]).map((k) => (
          <option key={k} value={k}>
            {t(`work.${k}`)}
          </option>
        )),
      )}
    </>
  );
  const nav = { section, onSwitch: change, onNew };
  const failedLoad = failed || error;
  const visible = loadedKey === requestKey ? response : null;
  return (
    <div className={styles.workspace} id="crm-work">
      <div className={styles.heading}>
        <div className={styles.pattern}>
          <KhatamLattice id="crm-queue-wall" size={62} className="size-full" />
        </div>
        <div className={styles.top}>
          <div>
            <h1>
              {t(section === "follow" ? "work.queue" : `work.${section}`)}
            </h1>
            <p>
              <CalendarDays size={15} />
              {date}
            </p>
          </div>
          <div className={styles.tools}>
            <button
              aria-label={t("work.commission.title")}
              title={t("work.commission.title")}
              onClick={onCommissions}
            >
              <HandCoins size={20} />
            </button>
            {admin && manage && (
              <button
                disabled={!workspace}
                aria-label={t("work.settings")}
                title={t("work.settings")}
                onClick={onSettings}
              >
                <Settings2 size={20} />
              </button>
            )}
            {manage && (
              <button
                data-testid="crm-new-lead"
                className={styles.newLead}
                onClick={onNew}
              >
                <Plus size={19} />
                {t("newLead")}
              </button>
            )}
          </div>
        </div>
        {section === "follow" && (
          <div className={styles.buckets}>
            {buckets.map((k) => (
              <button
                type="button"
                aria-pressed={bucket === k}
                key={k}
                onClick={() => {
                  setPage(1);
                  setBucket(bucket === k ? "open" : k);
                }}
              >
                <b>
                  {counts?.[k] === undefined
                    ? "–"
                    : formatNumber(counts[k], locale)}
                  {k === "overdue" && !!counts?.[k] && <i />}
                </b>
                {t(`work.${k}`)}
              </button>
            ))}
          </div>
        )}
        {section === "clients" && summary && (
          <div className={styles.summary}>
            <span>
              {t("stats.total")} <b>{formatNumber(summary.total, locale)}</b>
            </span>
            <span>
              {t("stats.subscribed")}{" "}
              <b>{formatNumber(summary.subscribed, locale)}</b>
            </span>
            <span>
              {t("stats.conversionRate")}{" "}
              <b>{formatNumber(summary.conversion_rate, locale)}%</b>
            </span>
          </div>
        )}
      </div>
      <Nav {...nav} />
      {portal && createPortal(<Nav {...nav} mobile />, portal)}
      <div className={styles.body}>
        {section === "follow" && banner}
        {section === "payments" && (
          <div className={styles.pays}>
            {["PENDING", "CONFIRMED"].map((s) => (
              <button
                key={s}
                aria-pressed={payment === s}
                onClick={() => {
                  setPayment(s);
                  setPage(1);
                }}
              >
                {t(s === "PENDING" ? "work.pending" : "work.paid")}
              </button>
            ))}
          </div>
        )}
        <div className={styles.toolbar}>
          {!showBoard && (
            <>
              <div className={styles.search}>
                <Search size={18} />
                <input
                  aria-label={t("work.search")}
                  placeholder={t("work.search")}
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
              <div className={styles.desktopFilters}>{controls}</div>
              <button
                className={styles.mobileFilter}
                aria-label={t("work.filters")}
                aria-pressed={!!(agent || status || source || dept || waiting)}
                onClick={() => setFilters(true)}
              >
                <Filter size={18} />
              </button>
            </>
          )}
          {section === "clients" && (
            <button
              className={styles.view}
              onClick={() => {
                reset();
                setShowBoard(!showBoard);
              }}
              aria-label={t(showBoard ? "work.roster" : "view.board")}
              title={t(showBoard ? "work.roster" : "view.board")}
            >
              {showBoard ? <ListChecks size={19} /> : <LayoutGrid size={19} />}
              <span>{t(showBoard ? "view.list" : "view.board")}</span>
            </button>
          )}
        </div>
        {!showBoard && (
          <div className={styles.caption}>
            <h2>
              {section === "follow"
                ? t(`work.${bucket}`)
                : t(`work.${section}`)}{" "}
              <span>{visible ? formatNumber(total, locale) : "–"}</span>
            </h2>
            {active || bucket !== "open" ? (
              <button onClick={reset}>
                <X size={15} />
                {t("work.clear")}
              </button>
            ) : (
              <span className={css.sortHint}>
                <ListFilter size={15} />
                {t(`work.${sort}`)}
              </span>
            )}
          </div>
        )}
        {(failedLoad || claimError) && (
          <div className={styles.error} role="alert">
            {t("work.error")}{" "}
            <button
              onClick={() => {
                setClaimError(false);
                onRetry();
              }}
            >
              {t("work.retry")}
            </button>
          </div>
        )}
        {showBoard ? (
          board
        ) : (
          <div
            className={visible?.rows.length ? css.list : styles.list}
            aria-busy={loading}
          >
            {!visible && !failedLoad && (
              <div className={styles.empty} role="status">
                {t("work.loading")}
              </div>
            )}
            {visible && !total && !failedLoad && (
              <div className={styles.empty}>
                <CheckCheck size={36} />
                <h3>
                  {t(
                    active
                      ? "work.noResults"
                      : section === "clients"
                        ? "work.noRows"
                        : "work.empty",
                  )}
                </h3>
                {section === "clients" && !active && manage ? (
                  <>
                    <p>{t("work.first")}</p>
                    <button onClick={onNew} className={styles.primary}>
                      <Plus size={18} />
                      {t("newLead")}
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => change("clients")}
                    className={styles.secondary}
                  >
                    {t("work.showAll")}
                  </button>
                )}
              </div>
            )}
            {!!visible?.rows.length && (
              <div role="table" aria-label={t(`work.${section}`)}>
                <div className={css.headers} role="row">
                  {(
                    [
                      "customer",
                      "stage",
                      "last",
                      "next",
                      "owner",
                      "actions",
                    ] as const
                  ).map((key) => (
                    <span key={key} role="columnheader">
                      {t(`work.profile.${key}`)}
                    </span>
                  ))}
                </div>
                {visible.rows.map((r) => {
                  const mine = r.assignee_id === userId,
                    unassigned = !r.assignee_id;
                  const owner = mine
                    ? t("work.me")
                    : r.assignee_id
                      ? team[r.assignee_id] || t("work.inactive")
                      : t("work.none");
                  const pending = r.payment_state === "PENDING";
                  const closed =
                    r.status === "LOST" ||
                    (!pending && r.status === "SUBSCRIBED");
                  const forLead = (action: string) =>
                    `${action} · ${r.full_name}`;
                  const reassign =
                    manage &&
                    !closed &&
                    (mine || unassigned || admin || !team[r.assignee_id ?? ""]);
                  const edit =
                    manage &&
                    !r.converted_student_id &&
                    (mine || unassigned || admin);
                  const detail = () => onOpen("detail", r);
                  const step = nextStep(r, stamp, office);
                  const StepIcon =
                    step === "trial"
                      ? CalendarClock
                      : step === "convert"
                        ? UserRoundCheck
                        : step === "detail"
                          ? History
                          : Wallet;
                  return (
                    <article
                      role="row"
                      key={r.id}
                      className={css.row}
                      onClick={(e) => {
                        if (
                          !(e.target as HTMLElement).closest(
                            "button,[role=menuitem]",
                          ) &&
                          e.currentTarget.contains(e.target as Node) &&
                          !window.getSelection()?.toString()
                        )
                          detail();
                      }}
                    >
                      <div role="cell" className={css.client}>
                        <button onClick={detail}>
                          <Customer
                            lead={r}
                            tag={
                              showSections && r.department
                                ? sectionNames[r.department]
                                : undefined
                            }
                          />
                        </button>
                      </div>
                      <div role="cell" className={css.stage}>
                        <Stage lead={r} />
                      </div>
                      <div role="cell" className={css.recent}>
                        <Contact lead={r} stamp={stamp} />
                      </div>
                      <div role="cell" className={css.next}>
                        <NextStep
                          lead={r}
                          stamp={stamp}
                          showTrial={section === "trials"}
                        />
                      </div>
                      <div role="cell" className={css.rep}>
                        <button
                          disabled={!reassign}
                          aria-label={forLead(t("work.taken", { name: owner }))}
                          onClick={() => onOpen("assign", r)}
                        >
                          <UserRound size={15} />
                          <span>{owner}</span>
                          {reassign && <ChevronDown size={13} />}
                        </button>
                      </div>
                      <div role="cell" className={css.actions}>
                        {manage &&
                        !closed &&
                        workspace &&
                        (mine || unassigned) ? (
                          unassigned ? (
                            <button
                              type="button"
                              disabled={!!claiming}
                              className={css.claim}
                              aria-label={forLead(t("work.claim"))}
                              onClick={() => void claim(r)}
                            >
                              <UserRoundCheck size={17} />
                              {t("work.claim")}
                            </button>
                          ) : (
                            <>
                              {r.whatsapp_phone && (
                                <button
                                  className={css.wa}
                                  title={t("whatsapp")}
                                  onClick={() => onOpen("wa", r)}
                                  aria-label={forLead(t("whatsapp"))}
                                >
                                  <MessageCircle size={18} />
                                  <span>{t("work.wa")}</span>
                                </button>
                              )}
                              {r.payment_state === "CONFIRMED" &&
                              !r.converted_student_id &&
                              !office ? (
                                <span className={css.handed}>
                                  <UserRoundCheck size={16} />
                                  {t("work.handed")}
                                </span>
                              ) : step ? (
                                <button
                                  className={css.log}
                                  aria-label={forLead(t(`work.step.${step}`))}
                                  onClick={() => onOpen(step, r)}
                                >
                                  <StepIcon size={16} />
                                  {t(`work.step.${step}`)}
                                </button>
                              ) : (
                                <button
                                  className={css.log}
                                  aria-label={forLead(t("work.log"))}
                                  onClick={() => onOpen("log", r)}
                                >
                                  <ClipboardPenLine size={16} />
                                  {t("work.log")}
                                </button>
                              )}
                            </>
                          )
                        ) : (
                          <button
                            aria-label={forLead(t("work.viewHistory"))}
                            className={css.claim}
                            onClick={() => onOpen("detail", r)}
                          >
                            <History size={16} />
                            {t("work.viewHistory")}
                          </button>
                        )}
                        <DropdownMenu>
                          <DropdownMenuTrigger>
                            <button
                              type="button"
                              className={css.more}
                              aria-label={forLead(t("work.profile.more"))}
                            >
                              <Ellipsis size={19} />
                            </button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent>
                            <DropdownMenuItem onClick={detail}>
                              <History />
                              {t("work.profile.title")}
                            </DropdownMenuItem>
                            {manage && !closed && mine && step && (
                              <DropdownMenuItem
                                onClick={() => onOpen("log", r)}
                              >
                                <ClipboardPenLine />
                                {t("work.log")}
                              </DropdownMenuItem>
                            )}
                            {manage &&
                              !closed &&
                              mine &&
                              !r.payment_state &&
                              step !== "pay" && (
                                <DropdownMenuItem
                                  onClick={() => onOpen("pay", r)}
                                >
                                  <Wallet />
                                  {t("work.step.pay")}
                                </DropdownMenuItem>
                              )}
                            {reassign && (
                              <DropdownMenuItem
                                onClick={() => onOpen("assign", r)}
                              >
                                <UserRound />
                                {t("work.handoff")}
                              </DropdownMenuItem>
                            )}
                            {edit && (
                              <DropdownMenuItem
                                onClick={() => onOpen("edit", r)}
                              >
                                <Pencil />
                                {t("detail.edit")}
                              </DropdownMenuItem>
                            )}
                            {edit && !closed && (
                              <DropdownMenuItem
                                onClick={() => onOpen("trial", r)}
                              >
                                <CalendarClock />
                                {t(
                                  r.trial_id
                                    ? "detail.rebookTrial"
                                    : "detail.bookTrial",
                                )}
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}
        {!showBoard && visible && total > visible.pageSize && (
          <div className={styles.pager}>
            <button
              disabled={page <= 1}
              onClick={() => {
                setPage(page - 1);
                scrollTop();
              }}
            >
              <ArrowLeft className="rtl:rotate-180" size={16} />
              {t("work.prev")}
            </button>
            <span dir="ltr">
              {formatNumber(page, locale)} /{" "}
              {formatNumber(Math.ceil(total / visible.pageSize), locale)}
            </span>
            <button
              disabled={page * visible.pageSize >= total}
              onClick={() => {
                setPage(page + 1);
                scrollTop();
              }}
            >
              {t("work.more")}
              <ArrowRight className="rtl:rotate-180" size={16} />
            </button>
          </div>
        )}
      </div>
      <Modal
        open={filters}
        title={t("work.filters")}
        closeLabel={t("work.close")}
        onClose={() => setFilters(false)}
      >
        <div className={styles.form}>
          {controls}
          <button className={styles.primary} onClick={() => setFilters(false)}>
            {t("work.apply")}
          </button>
          <button
            onClick={() => {
              reset();
              setFilters(false);
            }}
            className={styles.secondary}
          >
            {t("work.clear")}
          </button>
        </div>
      </Modal>
    </div>
  );
}
