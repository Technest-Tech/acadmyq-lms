"use client";

import {
  ArrowLeftRight,
  Bot,
  CalendarDays,
  CircleCheck,
  Copy,
  GraduationCap,
  Pencil,
  Phone,
  StickyNote,
  Trash2,
  Undo2,
  UserRound,
  UserRoundPlus,
  X,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useAuth } from "@/components/auth-provider";
import { WhatsappIcon } from "@/components/learn/social-icons";
import {
  ApiError,
  assignLead,
  deleteLead,
  getLead,
  LEAD_STAGES,
  logLeadContact,
  undoAgentChange,
  type ContactResult,
  type LeadActivity,
  type LeadRow,
  type LeadStage,
  type SalesWorkspace,
} from "@/lib/api";
import { INBOX_CAPABILITY } from "@/lib/inbox-api";
import { formatRelativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { FollowUpForm, resultOf, type Saved } from "./follow-up";
import { LeadChats } from "./lead-chat";
import { chatLink, countryOf, heldBy, isManager, momentText, programOf, quoteText, whenText, whom } from "./lead-facts";
import { LeadForm } from "./lead-form";
import { StageBadge, type Via } from "./lead-list";
import css from "./leads.module.css";

/** What the academy's site may send about the request, then about where it came from. */
const REQUEST = ["slots", "teacher_pref", "details", "lang", "page", "phone_as_sent"] as const;
const ORIGIN = ["channel", "source", "medium", "campaign", "ad", "ref_host", "entry_path", "device", "browser", "os"] as const;

/** One lead beside the list: write or call, record what came of it, and everything known about it. */
export function LeadDrawer({
  leadId,
  workspace,
  academy,
  canManage,
  refreshToken,
  onClose,
  onChanged,
  onSaved,
  onEnrol,
}: {
  leadId: string;
  workspace: SalesWorkspace;
  academy: string;
  canManage: boolean;
  refreshToken: number;
  onClose: () => void;
  onChanged: () => void;
  onSaved: (saved: Saved) => void;
  onEnrol: (lead: LeadRow) => void;
}) {
  const t = useTranslations("crm");
  const locale = useLocale();
  const { session } = useAuth();
  const [detail, setDetail] = useState<{ lead: LeadRow; activities: LeadActivity[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [version, setVersion] = useState(0);
  // A save clears the form; reading the lead again after somebody else's change does not.
  const [saves, setSaves] = useState(0);
  const [editing, setEditing] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const reload = () => setVersion((n) => n + 1);

  useEffect(() => {
    let live = true;
    void getLead(leadId)
      .then((r) => {
        if (!live) return;
        setDetail(r);
        setFailed(null);
      })
      // A failed refresh keeps what is on screen.
      .catch((e: unknown) => live && setFailed(t(e instanceof TypeError ? "drawer.offline" : "drawer.notFound")));
    return () => {
      live = false;
    };
  }, [leadId, version, refreshToken, t]);

  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    panel.current?.focus();
    document.body.style.overflow = "hidden";
    const key = (e: KeyboardEvent) => {
      // A dialog opened over the drawer answers first.
      if (document.querySelector('[data-slot="modal"]')) return;
      if (e.key === "Escape") close.current();
      if (e.key !== "Tab" || !panel.current) return;
      const stops = [...panel.current.querySelectorAll<HTMLElement>("a[href],button:not(:disabled),input,select,textarea")].filter((el) => el.offsetParent !== null);
      const first = stops[0];
      const last = stops.at(-1);
      if (e.shiftKey && (document.activeElement === first || document.activeElement === panel.current)) {
        e.preventDefault();
        last?.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first?.focus();
      }
    };
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("keydown", key);
      document.body.style.overflow = "";
      before?.focus?.();
    };
  }, []);

  const lead = detail?.lead;
  const holder = lead ? heldBy(lead, workspace, session?.user.id, session?.role) : null;
  const mayWork = canManage && holder === null;
  const contact = (via: Via) => void logLeadContact(leadId, via).then(reload, () => {});
  const about = lead ? whom(lead, t) : "";

  return createPortal(
    <div className={css.drawer} role="dialog" aria-modal="true" aria-label={t("drawer.title")} data-testid="crm-drawer" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={css.panel} ref={panel} tabIndex={-1}>
        <header className={css.drawerHead}>
          {lead ? (
            <div className={css.drawerWho}>
              <span className={cn(css.avatar, css.avatarBig)} aria-hidden>
                {[...lead.full_name.trim()][0]}
              </span>
              <div>
                <h2>
                  <bdi>{lead.full_name}</bdi>
                </h2>
                <p className={css.dim}>
                  {about && `${about} · `}
                  {t("page.arrived", { ago: formatRelativeTime(lead.created_at, locale) })}
                </p>
                <StageBadge stage={lead.stage} />
              </div>
            </div>
          ) : (
            <h2>{failed ?? t("drawer.loading")}</h2>
          )}
          <div className={css.headActions}>
            {lead && mayWork && lead.converted_student_id === null && !editing && (
              <button type="button" className={css.iconBtn} onClick={() => setEditing(true)} aria-label={t("drawer.edit")} title={t("drawer.edit")}>
                <Pencil size={16} aria-hidden />
              </button>
            )}
            <button type="button" className={css.iconBtn} onClick={editing ? () => setEditing(false) : onClose} aria-label={t("drawer.close")}>
              <X size={18} aria-hidden />
            </button>
          </div>
        </header>

        {lead && detail && editing && (
          <div className={css.drawerBody}>
            <LeadForm
              lead={lead}
              workspace={workspace}
              onCancel={() => setEditing(false)}
              onCreated={() => {
                setEditing(false);
                reload();
                onChanged();
              }}
            />
          </div>
        )}
        {lead && detail && !editing && (
          <div className={css.drawerBody}>
            <section className={cn(css.section, css.contactSection)}>
              <h3>{t("drawer.contact")}</h3>
              <ContactButtons lead={lead} link={mayWork ? chatLink(lead, academy, t, locale) : null} mayWork={mayWork} onContact={contact} />
            </section>

            {session?.capabilities?.includes(INBOX_CAPABILITY) && (
              <LeadChats
                leadId={lead.id}
                refreshToken={refreshToken}
                canManage={canManage}
                onChanged={() => {
                  reload();
                  onChanged();
                }}
              />
            )}

            {canManage && (
              <section className={css.section}>
                <h3>{t("drawer.follow")}</h3>
                {holder !== null ? (
                  <p>{t("drawer.heldBy", { name: holder })}</p>
                ) : (
                  <FollowUpForm
                    key={saves}
                    lead={lead}
                    workspace={workspace}
                    onEnrol={onEnrol}
                    onStale={() => {
                      reload();
                      onChanged();
                    }}
                    onSaved={(saved) => {
                      // The form that comes back must already know what was saved.
                      void getLead(leadId)
                        .then(setDetail, reload)
                        .then(() => setSaves((n) => n + 1));
                      onSaved(saved);
                    }}
                  />
                )}
              </section>
            )}

            <section className={css.section}>
              <h3>{t("drawer.log")}</h3>
              <ul className={css.log} data-testid="crm-log">
                {detail.activities.map((entry) => (
                  <LogEntry
                    key={entry.id}
                    entry={entry}
                    leadId={mayWork ? lead.id : null}
                    onUndone={() => {
                      reload();
                      onChanged();
                    }}
                  />
                ))}
              </ul>
            </section>

            <Details lead={lead} about={about} workspace={workspace} canManage={canManage} mayWork={mayWork} onAssigned={() => { reload(); onChanged(); }} />
            {mayWork && (
              <Remove
                leadId={lead.id}
                onRemoved={() => {
                  onChanged();
                  onClose();
                }}
              />
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

function ContactButtons({ lead, link, mayWork, onContact }: { lead: LeadRow; link: string | null; mayWork: boolean; onContact: (via: Via) => void }) {
  const t = useTranslations("crm");
  const [copied, setCopied] = useState(false);
  const phone = lead.whatsapp_phone;
  if (!phone) {
    const typed = lead.intake?.phone_as_sent;
    return (
      <p className={css.dim}>
        {typed && <bdi dir="ltr">{typed} </bdi>}
        {t(typed ? "drawer.typedPhone" : "drawer.noPhone")}
      </p>
    );
  }
  return (
    <div className={css.contact}>
      {link && (
        <a className={cn(css.btn, css.wa)} href={link} target="_blank" rel="noopener noreferrer" onClick={() => onContact("whatsapp")}>
          <WhatsappIcon />
          {t("page.whatsapp")}
        </a>
      )}
      {mayWork && (
        <a className={cn(css.btn, css.ghost)} href={`tel:${phone}`} onClick={() => onContact("call")}>
          <Phone size={16} aria-hidden />
          {t("page.call")}
        </a>
      )}
      <button
        type="button"
        className={cn(css.btn, css.ghost)}
        title={t("drawer.copy")}
        onClick={() => {
          void navigator.clipboard?.writeText(phone).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        }}
      >
        <Copy size={16} aria-hidden />
        {copied ? t("drawer.copied") : <bdi dir="ltr">{phone}</bdi>}
      </button>
    </div>
  );
}

function Details({
  lead,
  about,
  workspace,
  canManage,
  mayWork,
  onAssigned,
}: {
  lead: LeadRow;
  about: string;
  workspace: SalesWorkspace;
  canManage: boolean;
  mayWork: boolean;
  onAssigned: () => void;
}) {
  const t = useTranslations("crm");
  const locale = useLocale();
  const { session } = useAuth();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const sent = lead.intake ?? {};
  const country = countryOf(lead, locale);
  const section = workspace.departments?.find((d) => d.code === lead.department)?.name;
  const holder = lead.assignee_id ? (workspace.team[lead.assignee_id] ?? t("page.formerOwner")) : t("page.noOwner");
  // One person on the desk has nobody to hand a lead to.
  const mayAssign = canManage && mayWork && (Object.keys(workspace.team).length > 1 || isManager(session?.role));

  async function assign(to: string) {
    setBusy(true);
    setError(false);
    try {
      await assignLead(lead.id, lead.work_version ?? 0, to || null);
    } catch {
      setError(true);
    } finally {
      setBusy(false);
      onAssigned();
    }
  }

  const facts: [string, ReactNode][] = [
    [t("page.owner"),
      mayAssign ? (
        <select key="owner" className={css.select} value={lead.assignee_id ?? ""} disabled={busy} aria-label={t("page.owner")} onChange={(e) => void assign(e.target.value)}>
          <option value="">{t("page.noOwner")}</option>
          {lead.assignee_id && !workspace.team[lead.assignee_id] && <option value={lead.assignee_id}>{t("page.formerOwner")}</option>}
          {Object.entries(workspace.team).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
      ) : (
        holder
      )],
    [t("drawer.who"), about],
    [t("drawer.program"), programOf(lead)],
    [t("drawer.trial"),
      lead.trial_scheduled_at_utc &&
        `${t("drawer.trialWith", { when: momentText(lead.trial_scheduled_at_utc, locale), teacher: lead.trial_teacher_name ?? "—" })} · ${t(`trialStatus.${lead.trial_status ?? "SCHEDULED"}`)}`],
    [t("drawer.quote"), quoteText(lead, locale)],
    [t("drawer.reason"), lead.lost_reason],
    [t("drawer.section"), section],
    ...REQUEST.map((key): [string, ReactNode] => [t(`work.intake.${key}`), sent[key] && <span className="whitespace-pre-wrap">{sent[key]}</span>]),
  ];
  const place = [sent.city, sent.region, country?.name].filter(Boolean).join(locale === "ar" ? "، " : ", ");
  const origin: [string, ReactNode][] = [
    [t("page.col.source"), t(`source.${lead.source}`)],
    ...ORIGIN.map((key): [string, ReactNode] => [t(`work.intake.${key}`), sent[key]]),
    [t("drawer.place"), place && (
      <span key="place">
        {/* The flag's letters read left to right, so it stands outside the name. */}
        {country?.flag && <span className={css.flag}>{country.flag}</span>}
        <bdi>{place}</bdi>
      </span>
    )],
    [t("drawer.added"), momentText(sent.received_at ?? lead.created_at, locale)],
  ];
  return (
    <>
      <section className={css.section}>
        <h3>{t("drawer.details")}</h3>
        <Facts rows={facts} />
        {error && (
          <p className={css.error} role="alert">
            {t("outcome.error")}
          </p>
        )}
      </section>
      <section className={css.section}>
        <h3>{t("drawer.origin")}</h3>
        <Facts rows={origin} />
      </section>
    </>
  );
}

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className={css.facts}>
      {rows
        .filter(([, value]) => value)
        .map(([label, value], i) => (
          <div key={i} className="contents">
            <dt>{label}</dt>
            <dd>{typeof value === "string" ? <bdi>{value}</bdi> : value}</dd>
          </div>
        ))}
    </dl>
  );
}

function Remove({ leadId, onRemoved }: { leadId: string; onRemoved: () => void }) {
  const t = useTranslations("crm.drawer");
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function remove() {
    setBusy(true);
    setFailed(false);
    try {
      await deleteLead(leadId);
      onRemoved();
    } catch (e) {
      // Somebody deleted it first: that is what was asked for.
      if (e instanceof ApiError && e.status === 404) onRemoved();
      else setFailed(true);
      setBusy(false);
    }
  }
  return (
    <section className={cn(css.section, css.dashed)}>
      {failed && (
        <p className={css.error} role="alert">
          {t("removeFailed")}
        </p>
      )}
      {asking ? (
        <div className={css.confirm}>
          <span>{t("removeAsk")}</span>
          <button type="button" className={cn(css.btn, css.danger, css.compactBtn)} disabled={busy} onClick={() => void remove()} data-testid="crm-delete-confirm">
            {t("removeYes")}
          </button>
          <button type="button" className={cn(css.btn, css.ghost, css.compactBtn)} disabled={busy} onClick={() => setAsking(false)}>
            {t("removeNo")}
          </button>
        </div>
      ) : (
        <button type="button" className={cn(css.btn, css.ghost, css.compactBtn)} onClick={() => setAsking(true)}>
          <Trash2 size={14} aria-hidden />
          {t("remove")}
        </button>
      )}
    </section>
  );
}

// ── History ─────────────────────────────────────────────────────────────────

type Meta = {
  event?: string;
  via?: string;
  result?: ContactResult;
  from?: string;
  to?: string;
  planned?: boolean;
  follow_up_at?: string | null;
  follow_up_time?: string | null;
  lost_reason?: string | null;
  agent?: string | null;
  teacher_name?: string | null;
  scheduled_at_utc?: string | null;
  rescheduled?: boolean;
  moved?: boolean;
  status?: string | null;
  /** "AGENT" = the WhatsApp assistant did it, or it was done through it on somebody's word. */
  by?: string;
  agent_action?: string;
  why?: string | null;
  evidence?: { who: "CUSTOMER" | "US" | "TEAM"; by?: string | null; text: string } | null;
  approved_by?: string | null;
  undone?: boolean;
};

/**
 * One line of the history. Null = the system tidying up after something the history already says.
 * What the WhatsApp assistant changed says why and from which message, and is taken back from here.
 */
function LogEntry({ entry, leadId, onUndone }: { entry: LeadActivity; leadId: string | null; onUndone: () => void }) {
  const t = useTranslations("crm");
  const locale = useLocale();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const meta = (entry.meta ?? {}) as Meta;
  const date = meta.follow_up_at
    ? t("log.date", { when: whenText(`${meta.follow_up_at}T${meta.follow_up_time?.slice(0, 5) ?? "23:59"}`, locale) })
    : t("log.noDate");

  let icon = <CalendarDays aria-hidden />;
  let lines: (string | null | undefined | false)[];
  if (meta.event === "OPENED") {
    icon = meta.via === "call" ? <Phone aria-hidden /> : <WhatsappIcon />;
    lines = [t(meta.via === "call" ? "log.call" : "log.whatsapp")];
  } else if (meta.event === "ASSIGNED") {
    icon = <UserRound aria-hidden />;
    lines = [t("work.assigned", { name: meta.agent || t("page.noOwner") })];
  } else if (meta.event === "CONTACT" || meta.event === "PLAN") {
    const stage = LEAD_STAGES.find((s) => meta.result && resultOf(s) === meta.result);
    const from = LEAD_STAGES.includes(meta.from as LeadStage) ? (meta.from as LeadStage) : null;
    const moved = stage && from && from !== stage;
    if (meta.result) icon = <ArrowLeftRight aria-hidden />;
    else if (entry.body) icon = <StickyNote aria-hidden />;
    lines = [
      moved
        ? t("log.moved", { from: t(`stage.${from}`), to: t(`stage.${stage}`) })
        : meta.result && t("log.result", { result: stage ? t(`stage.${stage}`) : t(`work.resultLabel.${meta.result}`) }),
      entry.body,
      // Before the page kept what each save chose, every entry carried the date it left behind.
      (meta.planned ?? (meta.event === "CONTACT" && !!meta.follow_up_at)) && date,
    ];
  } else if (meta.event === "INBOX_IN" || meta.event === "INBOX_SETTLED") {
    icon = <WhatsappIcon />;
    lines = [t(meta.event === "INBOX_IN" ? "log.wrote" : "log.settled")];
  } else if (meta.event === "AGENT_UNDONE") {
    icon = <Undo2 aria-hidden />;
    lines = [t("log.agentUndone"), entry.body];
  } else if (meta.event === "TRIAL_TASK" || (entry.type === "STATUS_CHANGE" && meta.to === "TRIAL")) {
    return null;
  } else {
    switch (entry.type) {
      case "CREATED":
        icon = <UserRoundPlus aria-hidden />;
        lines = [t(meta.event === "INTAKE" ? "log.site" : meta.event === "INBOX" ? "log.inbox" : "log.added")];
        break;
      case "STATUS_CHANGE":
        icon = <ArrowLeftRight aria-hidden />;
        lines = [
          t("log.moved", { from: meta.from ? t(`status.${meta.from}` as never) : "—", to: meta.to ? t(`status.${meta.to}` as never) : "—" }),
          meta.lost_reason,
        ];
        break;
      case "TRIAL_BOOKED":
        icon = <GraduationCap aria-hidden />;
        lines = [
          t(meta.rescheduled || meta.moved ? "timeline.trialMoved" : "timeline.trialBooked", {
            when: meta.scheduled_at_utc ? momentText(meta.scheduled_at_utc, locale) : "—",
            teacher: meta.teacher_name ?? "—",
          }),
          entry.body,
        ];
        break;
      case "TRIAL_OUTCOME":
        icon = <GraduationCap aria-hidden />;
        lines = [t("timeline.trialOutcome", { status: meta.status ? t(`trialStatus.${meta.status}` as never) : "—" }), entry.body];
        break;
      case "CONVERTED":
        icon = <CircleCheck aria-hidden />;
        lines = [t("timeline.converted")];
        break;
      case "NOTE":
        icon = <StickyNote aria-hidden />;
        lines = [entry.body];
        break;
      default:
        lines = [date, entry.body];
    }
  }
  const byAgent = meta.by === "AGENT";
  if (byAgent && entry.type === "NOTE") icon = <Bot aria-hidden />;
  const action = byAgent && !meta.undone ? meta.agent_action : undefined;

  async function undo(id: string, act: string) {
    setBusy(true);
    setError("");
    try {
      await undoAgentChange(id, act);
      onUndone();
    } catch (e) {
      const changed = e instanceof ApiError && (e.status === 409 || e.status === 404);
      setError(t(changed ? "log.changedSince" : "log.undoFailed"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li>
      <span className={css.logIcon}>{icon}</span>
      <div>
        {lines.filter(Boolean).map((line, i) => (
          <p key={i} className={cn(meta.undone && css.undone)}>
            {line}
          </p>
        ))}
        {byAgent && meta.why && <p className={cn(css.dim, css.small)}>{t("log.why", { reason: meta.why })}</p>}
        {byAgent && meta.evidence && (
          <p className={cn(css.dim, css.small)}>{t(`log.evidence.${meta.evidence.who}`, { by: meta.evidence.by ?? "", text: meta.evidence.text })}</p>
        )}
        {byAgent && meta.approved_by && <p className={cn(css.dim, css.small)}>{t("log.approvedBy", { name: meta.approved_by })}</p>}
        <span className={cn(css.dim, css.small)}>
          {byAgent && `${t("log.agent")} · `}
          {entry.author_name && `${entry.author_name} · `}
          {momentText(entry.created_at, locale)}
          {meta.undone && ` · ${t("log.undone")}`}
        </span>
        {leadId && action && (
          <div className={css.undo}>
            <button type="button" className={cn(css.btn, css.ghost)} disabled={busy} onClick={() => void undo(leadId, action)} data-testid={`crm-undo-${action}`}>
              <Undo2 size={16} aria-hidden />
              {t("log.undo")}
            </button>
          </div>
        )}
        {error && <p className={css.error}>{error}</p>}
      </div>
    </li>
  );
}
