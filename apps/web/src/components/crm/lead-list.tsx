"use client";

import { CalendarDays, Phone, StickyNote } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { WhatsappIcon } from "@/components/learn/social-icons";
import type { LeadRow, LeadStage } from "@/lib/api";
import { formatLocalDateTime, formatRelativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { countryOf, isLate, isUntouched, isWaiting, plannedOf, programOf, stageOptions, whenText, whom } from "./lead-facts";
import css from "./leads.module.css";

export type Via = "whatsapp" | "call";
export type ListProps = {
  rows: LeadRow[];
  /** The WhatsApp chat with this lead; null when there is no number to write to. */
  chat: (lead: LeadRow) => string | null;
  /** The name of whoever has the lead. */
  owner: (lead: LeadRow) => string | null;
  /** May the caller write to this lead and record what came of it? */
  mayWork: (lead: LeadRow) => boolean;
  /** May they also change where it stands? A student's sale is closed. */
  mayMove: (lead: LeadRow) => boolean;
  onOpen: (lead: LeadRow) => void;
  onContact: (lead: LeadRow, via: Via) => void;
  onRecord: (lead: LeadRow) => void;
  onStage: (lead: LeadRow, stage: LeadStage) => void;
};

export function StageBadge({ stage }: { stage: LeadStage }) {
  const t = useTranslations("crm.stage");
  return (
    <span className={css.stage} data-stage={stage}>
      <span className={css.dot} />
      {t(stage)}
    </span>
  );
}

/** The next call (or the trial lesson), red once its time has passed. */
function Planned({ lead }: { lead: LeadRow }) {
  const t = useTranslations("crm.page");
  const locale = useLocale();
  const plan = plannedOf(lead);
  if (!plan) return null;
  const late = isLate(plan.due);
  return (
    <span className={cn(css.planned, late && css.late)}>
      <CalendarDays size={13} aria-hidden />
      {t(plan.kind, { when: whenText(plan.due, locale) })}
      {late && ` ${t("late")}`}
    </span>
  );
}

function Waiting({ lead }: { lead: LeadRow }) {
  const t = useTranslations("crm.page");
  if (isUntouched(lead)) return <span className={css.badge}>{t("untouched")}</span>;
  return isWaiting(lead) ? <span className={css.badge}>{t("waiting")}</span> : null;
}

function LastNote({ lead }: { lead: LeadRow }) {
  return lead.last_note ? (
    <span className={css.note}>
      <StickyNote size={12} aria-hidden />
      <span>{lead.last_note}</span>
    </span>
  ) : null;
}

/** The wide screen: a line per lead, and its stage changed right there. */
export function LeadTable({ rows, chat, owner, mayWork, mayMove, onOpen, onContact, onStage }: ListProps) {
  const t = useTranslations("crm");
  const locale = useLocale();
  return (
    <div className={css.table} role="table" aria-label={t("page.list")} data-testid="crm-table">
      <div className={css.tableHead} role="row">
        {(["name", "contact", "program", "country", "source", "date", "stage"] as const).map((key) => (
          <span key={key} role="columnheader">
            {t(`page.col.${key}`)}
          </span>
        ))}
      </div>
      {rows.map((lead) => {
        const country = countryOf(lead, locale);
        const link = mayWork(lead) ? chat(lead) : null;
        const who = whom(lead, t);
        return (
          <div key={lead.id} className={css.row} role="row" data-stage={lead.stage} onClick={() => onOpen(lead)}>
            <span className={css.nameCell} role="cell">
              <span className={css.avatar} aria-hidden>
                {[...lead.full_name.trim()][0]}
              </span>
              <span>
                <button type="button">
                  <bdi>{lead.full_name}</bdi>
                </button>
                {who && <span className={css.dim}>{who}</span>}
                <Planned lead={lead} />
                <LastNote lead={lead} />
              </span>
            </span>
            <span role="cell" onClick={(e) => link && e.stopPropagation()}>
              {link ? (
                <a className={css.waLink} href={link} target="_blank" rel="noopener noreferrer" title={t("page.whatsappTitle")} onClick={() => onContact(lead, "whatsapp")}>
                  <WhatsappIcon />
                  <bdi dir="ltr">{lead.whatsapp_phone}</bdi>
                </a>
              ) : (
                <bdi dir={lead.whatsapp_phone ? "ltr" : undefined} className={cn(css.small, css.dim)}>
                  {lead.whatsapp_phone ?? lead.intake?.phone_as_sent ?? t("page.noPhone")}
                </bdi>
              )}
            </span>
            <span role="cell">{programOf(lead) || "—"}</span>
            <span role="cell">
              {country?.flag && <span className={css.flag}>{country.flag}</span>}
              {lead.intake?.city ?? country?.name ?? "—"}
            </span>
            <span role="cell" className={css.source}>
              <span>{t(`source.${lead.source}`)}</span>
              {lead.intake?.campaign && <span className={cn(css.dim, css.small)}>{t("page.inCampaign", { name: lead.intake.campaign })}</span>}
            </span>
            <span role="cell" title={formatLocalDateTime(lead.created_at, locale)}>
              {formatRelativeTime(lead.created_at, locale)}
              <Waiting lead={lead} />
              <span className={cn(css.dim, css.small, css.by)}>{owner(lead)}</span>
            </span>
            <span role="cell" onClick={(e) => e.stopPropagation()}>
              {mayMove(lead) ? (
                <select
                  className={css.stageSelect}
                  data-stage={lead.stage}
                  value={lead.stage}
                  onChange={(e) => onStage(lead, e.target.value as LeadStage)}
                  aria-label={t("page.stageOf", { name: lead.full_name })}
                >
                  {stageOptions(lead).map((stage) => (
                    <option key={stage} value={stage}>
                      {t(`stage.${stage}`)}
                    </option>
                  ))}
                </select>
              ) : (
                <StageBadge stage={lead.stage} />
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}

/** A phone: who, where it stands, what is planned, and the two things to do about it. */
export function LeadCards({ rows, chat, owner, mayWork, onOpen, onContact, onRecord }: ListProps) {
  const t = useTranslations("crm");
  const locale = useLocale();
  return (
    <ul className={css.cards} aria-label={t("page.list")} data-testid="crm-cards">
      {rows.map((lead) => {
        const country = countryOf(lead, locale);
        const link = chat(lead);
        const facts = [lead.intake?.city ?? country?.name, whom(lead, t), programOf(lead)].filter(Boolean).join(" · ");
        const name = owner(lead);
        return (
          <li key={lead.id} className={css.card} data-stage={lead.stage}>
            <button type="button" className={css.cardMain} onClick={() => onOpen(lead)}>
              <span className={css.cardTop}>
                <strong>
                  <bdi>{lead.full_name}</bdi>
                </strong>
                <StageBadge stage={lead.stage} />
              </span>
              {(country?.flag || facts) && (
                <span className={css.cardMeta}>
                  {country?.flag && <span className={css.flag}>{country.flag}</span>}
                  {facts}
                </span>
              )}
              <Planned lead={lead} />
              <LastNote lead={lead} />
              <span className={css.cardMeta}>
                {t("page.arrived", { ago: formatRelativeTime(lead.created_at, locale) })}
                <Waiting lead={lead} />
                {name && ` · ${name}`}
                {lead.last_action_at && ` ${formatRelativeTime(lead.last_action_at, locale)}`}
              </span>
            </button>
            {mayWork(lead) && (
              <div className={css.cardActions}>
                {link && (
                  <a className={cn(css.btn, css.wa)} href={link} target="_blank" rel="noopener noreferrer" onClick={() => onContact(lead, "whatsapp")}>
                    <WhatsappIcon />
                    {t("page.whatsapp")}
                  </a>
                )}
                {lead.whatsapp_phone && (
                  <a className={cn(css.btn, css.ghost, css.call)} href={`tel:${lead.whatsapp_phone}`} aria-label={t("page.callName", { name: lead.full_name })} onClick={() => onContact(lead, "call")}>
                    <Phone size={17} aria-hidden />
                  </a>
                )}
                <button type="button" className={cn(css.btn, css.ghost)} onClick={() => onRecord(lead)}>
                  {t("page.record")}
                </button>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
