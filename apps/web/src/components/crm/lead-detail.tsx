"use client";

import {
  ArrowRightLeft,
  CalendarClock,
  CheckCircle2,
  Lock,
  MessageCircle,
  Pencil,
  Copy,
  Check,
  ClipboardPenLine,
  UserRound,
  Send,
  StickyNote,
  Sparkles,
  Trash2,
  UserPlus,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import {
  isClosed,
  STATUS_TONE,
  TrialChip,
  waLink,
} from "@/components/crm/lead-badges";
import { LeadForm } from "@/components/crm/lead-form";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  addLeadNote,
  assignLead,
  ApiError,
  getLead,
  LEAD_STATUSES,
  type SalesWorkspace,
  type ContactResult,
  type LeadAction,
  type LeadActivity,
  type LeadRow,
  type LeadStatus,
} from "@/lib/api";
import { useAuth } from "@/components/auth-provider";
import { TrialOutcomeForm } from "@/components/trials/trial-outcome-form";
import { paymentText } from "./work-forms";
import { LeadChats } from "./lead-chat";
import { INBOX_CAPABILITY } from "@/lib/inbox-api";

import { formatHm12, formatLocalDateTime } from "@/lib/time";
import { Customer, Stage, NextStep, Contact } from "./customer";
import { academyNow } from "@/lib/academy-clock";
import css from "./customer.module.css";
import { cn } from "@/lib/utils";

/** What the academy's site may send with a lead, in the order the desk reads it. */
const INTAKE_FIELDS = [
  "program",
  "for_whom",
  "age",
  "slots",
  "teacher_pref",
  "details",
  "lang",
  "campaign",
  "ad",
  "channel",
  "source",
  "medium",
  "country",
  "region",
  "city",
  "page",
  "entry_path",
  "ref_host",
  "device",
  "browser",
  "os",
  "phone_as_sent",
  "received_at",
] as const;

/**
 * One lead, fully readable in one glance: contact + source header, the booked trial, the
 * clickable status stepper (TRIAL/SUBSCRIBED/LOST route through the manager's forms), the
 * follow-up date editor, and the activity timeline with an add-note box on top. A converted
 * lead is locked — only notes stay open, mirroring the server rule.
 */
export function LeadDetail({
  leadId,
  canManage,
  refreshToken,
  onChanged,
  onMove,
  onBookTrial,
  onDelete,
  startEditing = false,
  onWork,
  workspace,
  canMove = true,
  onConvert,
}: {
  /** May set the stage by hand. A rep moves a lead by what she did, not by picking a stage. */
  canMove?: boolean;
  onConvert?: (lead: LeadRow) => void;
  leadId: string;
  onWork?: (kind: "wa" | "log" | "assign", lead: LeadRow) => void;
  workspace?: SalesWorkspace | null;
  canManage: boolean;
  /** Open straight on the edit form (the board's / table's "Edit"). */
  startEditing?: boolean;
  /** Bump from the manager after a move/convert so the open modal re-reads the lead. */
  refreshToken: number;
  onChanged: () => void;
  onMove: (lead: LeadRow, status: LeadStatus) => void;
  onBookTrial: (lead: LeadRow) => void;
  /** Ask to delete this lead (the manager's confirm, which replaces this modal). */
  onDelete?: (lead: LeadRow) => void;
}) {
  const t = useTranslations("crm");
  const locale = useLocale();

  const [lead, setLead] = useState<LeadRow | null>(null);
  const [activities, setActivities] = useState<LeadActivity[]>([]);
  const [details, setDetails] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [copied, setCopied] = useState(false);
  const [stamp, setStamp] = useState(() => academyNow());
  useEffect(() => {
    const timer = setInterval(() => setStamp(academyNow()), 30000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 2000);
    return () => clearTimeout(timer);
  }, [copied]);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [noteBusy, setNoteBusy] = useState(false);
  const [outcome, setOutcome] = useState(false);
  const { session, can } = useAuth();
  const trials = useTranslations("trials");
  const [editing, setEditing] = useState(startEditing);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let cancelled = false;
    void getLead(leadId)
      .then((r) => {
        if (cancelled) return;
        setLead(r.lead);
        setActivities(r.activities);
      })
      .catch((err) => {
        if (!cancelled)
          setError(err instanceof ApiError ? err.message : String(err));
      });
    return () => {
      cancelled = true;
    };
  }, [leadId, refreshToken, reload]);

  async function submitNote() {
    if (!lead || !note.trim()) return;
    setNoteBusy(true);
    try {
      const r = await addLeadNote(lead.id, note.trim());
      setActivities((prev) => [r.activity, ...prev]);
      setNote("");
      setLead({ ...lead, last_note: r.activity.body });
      onChanged();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setNoteBusy(false);
    }
  }

  if (lead === null) {
    return (
      <div className="space-y-3 py-2" data-testid="crm-detail-loading">
        {error ? (
          <AlertBanner
            variant="error"
            message={error}
            onDismiss={() => setError(null)}
          />
        ) : (
          <>
            <div className="bg-muted h-6 w-1/2 animate-pulse rounded" />
            <div className="bg-muted h-24 animate-pulse rounded-xl" />
            <div className="bg-muted h-40 animate-pulse rounded-xl" />
          </>
        )}
      </div>
    );
  }

  const wa = waLink(lead.whatsapp_phone);
  const converted = lead.converted_student_id !== null;
  const closed = isClosed(lead.status) && lead.payment_state !== "PENDING";
  const mine = lead.assignee_id === session?.user.id;
  const owner = lead.assignee_id
    ? workspace?.team[lead.assignee_id] || t("work.inactive")
    : t("work.none");
  const editable =
    canManage &&
    !converted &&
    (mine ||
      !lead.assignee_id ||
      session?.role === "ACADEMY_OWNER" ||
      session?.role === "SUPER_ADMIN");
  const canAssign =
    canManage &&
    (!lead.assignee_id ||
      mine ||
      !workspace?.team[lead.assignee_id] ||
      session?.role === "ACADEMY_OWNER" ||
      session?.role === "SUPER_ADMIN");
  if (outcome && lead.trial_id && lead.trial_status) {
    return (
      <TrialOutcomeForm
        trial={{
          id: lead.trial_id,
          status: lead.trial_status,
          outcome_notes: lead.trial_notes,
        }}
        onCancel={() => setOutcome(false)}
        onSaved={() => {
          setOutcome(false);
          setReload((n) => n + 1);
          onChanged();
        }}
      />
    );
  }

  // Correcting the details happens right here, in place of the view — never a second modal on top.
  if (editing && editable) {
    return (
      <div className="space-y-4" data-testid="crm-lead-edit">
        <h3 className="text-lg font-bold">{t("detail.editTitle")}</h3>
        <LeadForm
          lead={lead}
          workspace={workspace}
          onCancel={() => setEditing(false)}
          onCreated={() => {
            setEditing(false);
            setReload((n) => n + 1);
            onChanged();
          }}
        />
      </div>
    );
  }

  return (
    <div className={css.profile} data-testid="crm-lead-detail">
      {error && (
        <AlertBanner
          variant="error"
          message={error}
          onDismiss={() => setError(null)}
        />
      )}

      <div className={css.profileHeader}>
        <Customer lead={lead} />
        <div className={css.controls}>
          {lead.whatsapp_phone && (
            <button
              title={t("work.profile.copy")}
              aria-label={t(
                copied ? "work.profile.copied" : "work.profile.copy",
              )}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(lead.whatsapp_phone!);
                  setCopied(true);
                } catch {
                  window.prompt(t("work.profile.copy"), lead.whatsapp_phone!);
                }
              }}
            >
              {copied ? <Check size={18} /> : <Copy size={17} />}
            </button>
          )}
          {editable && (
            <button
              onClick={() => setEditing(true)}
              title={t("detail.edit")}
              aria-label={t("detail.edit")}
              data-testid="crm-detail-edit"
            >
              <Pencil size={17} />
            </button>
          )}
        </div>
      </div>
      <div className={css.meta}>
        <Stage lead={lead} />
        <button
          disabled={
            !canAssign ||
            !onWork ||
            (closed && !(converted && !lead.payment_state))
          }
          onClick={() => onWork?.("assign", lead)}
        >
          <UserRound size={15} />
          {owner}
          {canAssign &&
            onWork &&
            (!closed || (converted && !lead.payment_state)) && (
              <span>{t("work.handoff")}</span>
            )}
        </button>
      </div>
      <div className={css.focus}>
        <NextStep lead={lead} stamp={stamp} exact />
        {canManage && !lead.assignee_id && !closed && workspace && session && (
          <button
            className={css.take}
            disabled={claiming}
            onClick={async () => {
              setClaiming(true);
              setError(null);
              try {
                await assignLead(
                  lead.id,
                  lead.work_version ?? 0,
                  session.user.id,
                );
              } catch (e) {
                setError(
                  e instanceof ApiError && e.status === 409
                    ? t("work.conflict")
                    : t("work.error"),
                );
              } finally {
                setClaiming(false);
                setReload((n) => n + 1);
                onChanged();
              }
            }}
          >
            <UserRound size={17} />
            {t("work.claim")}
          </button>
        )}
        {onWork &&
          workspace &&
          (!closed || (converted && !lead.payment_state)) &&
          canManage &&
          (mine || (closed && !lead.assignee_id)) && (
            <div className={css.actions}>
              {wa && mine && !closed && (
                <button
                  className={css.wa}
                  onClick={() => onWork("wa", lead)}
                  data-testid="crm-detail-whatsapp"
                >
                  <MessageCircle size={18} />
                  {t("work.wa")}
                </button>
              )}
              <button className={css.log} onClick={() => onWork("log", lead)}>
                <ClipboardPenLine size={17} />
                {t(closed ? "work.track" : "work.log")}
              </button>
              {editable && onConvert && lead.payment_state === "CONFIRMED" && (
                <button className={css.log} onClick={() => onConvert(lead)}>
                  <UserPlus size={17} />
                  {t("work.step.enrol")}
                </button>
              )}
            </div>
          )}
      </div>
      {session?.capabilities?.includes(INBOX_CAPABILITY) && (
        <LeadChats
          leadId={lead.id}
          refreshToken={refreshToken}
          canManage={canManage}
          onChanged={() => {
            setReload((n) => n + 1);
            onChanged();
          }}
        />
      )}
      <div className={css.tabs}>
        <button aria-pressed={!details} onClick={() => setDetails(false)}>
          {t("work.profile.activity")} <span>{activities.length}</span>
        </button>
        <button aria-pressed={details} onClick={() => setDetails(true)}>
          {t("work.profile.details")}
        </button>
      </div>
      <div hidden={!details} className={css.facts}>
        <dl>
          <dt>{t("work.profile.source")}</dt>
          <dd>{t(`source.${lead.source}`)}</dd>
          <dt>{t("work.profile.added")}</dt>
          <dd>{formatLocalDateTime(lead.created_at, locale)}</dd>
          <dt>{t("work.profile.stage")}</dt>
          <dd>{t(`status.${lead.status}`)}</dd>
          {(workspace?.departments?.length ?? 0) > 0 && (
            <>
              <dt>{t("work.sections.label")}</dt>
              <dd>
                {workspace?.departments?.find((d) => d.code === lead.department)
                  ?.name ?? t("work.sections.none")}
              </dd>
            </>
          )}
          {lead.payment_state && (
            <>
              <dt>
                {t(
                  lead.payment_state === "PENDING"
                    ? "work.pending"
                    : "work.paid",
                )}
              </dt>
              <dd>{paymentText(lead, locale)}</dd>
            </>
          )}
        </dl>
        {lead.intake && Object.keys(lead.intake).length > 0 && (
          <>
            <h4>{t("work.intake.title")}</h4>
            <dl data-testid="crm-intake">
              {INTAKE_FIELDS.filter((key) => lead.intake?.[key]).map((key) => (
                <div key={key} className="contents">
                  <dt>{t(`work.intake.${key}`)}</dt>
                  <dd>
                    <bdi className="whitespace-pre-wrap">
                      {key === "received_at"
                        ? formatLocalDateTime(lead.intake?.[key] ?? "", locale)
                        : lead.intake?.[key]}
                    </bdi>
                  </dd>
                </div>
              ))}
            </dl>
          </>
        )}
        {/* ── Converted lock note ────────────────────────────────────────── */}
        {converted && (
          <div className="border-primary/20 bg-primary/5 flex items-start gap-3 rounded-xl border px-4 py-3">
            <Lock className="text-primary mt-0.5 size-4 shrink-0" aria-hidden />
            <p className="text-muted-foreground text-xs">
              {t.rich("detail.convertedNote", {
                name: lead.student_name ?? "—",
                b: (chunks) => (
                  <span className="text-foreground font-semibold">
                    {chunks}
                  </span>
                ),
              })}
            </p>
          </div>
        )}

        {/* ── The booked trial ───────────────────────────────────────────── */}
        {(lead.trial_id !== null || editable) && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3">
            <div className="min-w-0 flex-1 space-y-1">
              <span className="text-sm font-medium">{t("detail.trial")}</span>
              {lead.trial_id === null ? (
                <p className="text-muted-foreground text-xs">
                  {t("detail.noTrial")}
                </p>
              ) : (
                <div className="flex flex-wrap items-center gap-1.5">
                  <TrialChip lead={lead} />
                  {lead.trial_notes && (
                    <span className="text-muted-foreground text-xs">
                      · {lead.trial_notes}
                    </span>
                  )}
                </div>
              )}
            </div>
            {editable &&
              lead.trial_id &&
              lead.trial_status !== "CANCELLED" &&
              lead.trial_status !== "CONVERTED" &&
              can("trial.manage") &&
              session?.capabilities?.includes("trials") && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setOutcome(true)}
                >
                  {trials("outcome.title")}
                </Button>
              )}
            {editable && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onBookTrial(lead)}
                className="shrink-0 gap-1.5"
                data-testid="crm-detail-book-trial"
              >
                <CalendarClock className="size-3.5" aria-hidden />
                {lead.trial_id === null
                  ? t("detail.bookTrial")
                  : t("detail.rebookTrial")}
              </Button>
            )}
          </div>
        )}

        {/* ── Status stepper ─────────────────────────────────────────────── */}
        <div className={css.progress}>
          <h4>
            {t(
              editable && canMove ? "work.profile.move" : "work.profile.stage",
            )}
          </h4>
          <div
            className="flex flex-wrap gap-1.5"
            role="radiogroup"
            data-testid="crm-detail-stepper"
          >
            {LEAD_STATUSES.map((s) => (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={lead.status === s}
                disabled={!editable || !canMove || lead.status === s}
                onClick={() => onMove(lead, s)}
                className={cn(
                  "rounded-full px-3 py-1.5 text-xs font-medium ring-1 transition-colors",
                  lead.status === s
                    ? STATUS_TONE[s]
                    : "text-muted-foreground ring-border hover:bg-muted/50",
                  (!editable || !canMove || lead.status === s) &&
                    "cursor-default",
                  (!editable || !canMove) && lead.status !== s && "opacity-40",
                )}
              >
                {t(`status.${s}`)}
              </button>
            ))}
          </div>
          {lead.status === "LOST" && lead.lost_reason && (
            <p className="text-muted-foreground text-xs">
              {t("detail.lostReason")}: {lead.lost_reason}
            </p>
          )}
        </div>
        {canManage && onDelete && (editable || converted) && (
          <button
            className={css.remove}
            onClick={() => onDelete(lead)}
            data-testid="crm-detail-delete"
          >
            <Trash2 size={15} />
            {t("board.delete")}
          </button>
        )}
      </div>
      {/* ── Timeline ───────────────────────────────────────────────────── */}
      <div hidden={details} className={css.feed}>
        <h4>{t("work.profile.last")}</h4>
        <Contact lead={lead} stamp={stamp} />
        <h4>{t("timeline.title")}</h4>

        {canManage && (
          <div className="flex gap-2">
            <input
              aria-label={t("timeline.addNote")}
              placeholder={t("timeline.notePlaceholder")}
              value={note}
              maxLength={2000}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey) {
                  e.preventDefault();
                  void submitNote();
                }
              }}
              className="border-input bg-background placeholder:text-muted-foreground focus:border-primary focus:ring-primary/15 flex-1 rounded-xl border px-3.5 py-2 text-sm outline-none transition-colors focus:ring-3"
              data-testid="crm-note-input"
            />
            <Button
              type="button"
              size="sm"
              onClick={() => void submitNote()}
              disabled={noteBusy || !note.trim()}
              className="gap-1.5"
              data-testid="crm-note-submit"
            >
              {noteBusy ? (
                <span className="size-3.5 animate-spin rounded-full border border-current border-t-transparent" />
              ) : (
                <Send className="size-3.5" aria-hidden />
              )}
              {t("timeline.addNote")}
            </Button>
          </div>
        )}

        {activities.length === 0 ? (
          <p className="text-muted-foreground/70 rounded-xl border border-dashed px-3 py-6 text-center text-xs">
            {t("timeline.empty")}
          </p>
        ) : (
          <ol className="space-y-3" data-testid="crm-timeline">
            {activities.map((a) => (
              <ActivityItem key={a.id} activity={a} locale={locale} />
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

// ── Timeline entry ───────────────────────────────────────────────────────────

function ActivityItem({
  activity,
  locale,
}: {
  activity: LeadActivity;
  locale: string;
}) {
  const t = useTranslations("crm");

  const meta = (activity.meta ?? {}) as {
    from?: string;
    to?: string;
    lost_reason?: string | null;
    follow_up_at?: string | null;
    follow_up_time?: string | null;
    event?: string;
    agent?: string | null;
    result?: ContactResult;
    next_action?: LeadAction;
    teacher_name?: string | null;
    scheduled_at_utc?: string | null;
    rescheduled?: boolean;
    status?: string | null;
  };

  const icon =
    activity.type === "NOTE" ? (
      <StickyNote className="size-3.5" aria-hidden />
    ) : activity.type === "STATUS_CHANGE" ? (
      <ArrowRightLeft className="size-3.5" aria-hidden />
    ) : activity.type === "FOLLOW_UP_SET" ? (
      <CalendarClock className="size-3.5" aria-hidden />
    ) : activity.type === "TRIAL_BOOKED" ||
      activity.type === "TRIAL_OUTCOME" ? (
      <Sparkles className="size-3.5" aria-hidden />
    ) : activity.type === "CONVERTED" ? (
      <CheckCircle2 className="size-3.5" aria-hidden />
    ) : (
      <UserPlus className="size-3.5" aria-hidden />
    );

  const date = meta.follow_up_at
    ? [
        meta.follow_up_at,
        meta.follow_up_time ? formatHm12(meta.follow_up_time, locale) : null,
      ]
        .filter(Boolean)
        .join(" ")
    : null;
  const text =
    meta.event === "ASSIGNED"
      ? t("work.assigned", { name: meta.agent || t("work.none") })
      : meta.event === "CONTACT" || meta.event === "TRIAL_TASK"
        ? [
            meta.result
              ? t(`work.resultLabel.${meta.result}`)
              : t("work.autoTrial"),
            activity.body,
            meta.next_action ? t(`work.task.${meta.next_action}`) : null,
            date,
          ]
            .filter(Boolean)
            .join(" · ")
        : activity.type === "NOTE"
          ? activity.body
          : activity.type === "STATUS_CHANGE"
            ? t("timeline.statusChange", {
                // The cast belongs on the whole key: `status.${never}` collapses to never and
                // rejects the interpolated status outright.
                from: meta.from ? t(`status.${meta.from}` as never) : "—",
                to: meta.to ? t(`status.${meta.to}` as never) : "—",
              }) + (meta.lost_reason ? ` — ${meta.lost_reason}` : "")
            : activity.type === "FOLLOW_UP_SET"
              ? meta.follow_up_at
                ? t("timeline.followUpSet", { date: date ?? meta.follow_up_at })
                : t("timeline.followUpCleared")
              : activity.type === "TRIAL_BOOKED"
                ? t(
                    meta.rescheduled
                      ? "timeline.trialMoved"
                      : "timeline.trialBooked",
                    {
                      when: meta.scheduled_at_utc
                        ? formatLocalDateTime(meta.scheduled_at_utc, locale)
                        : "—",
                      teacher: meta.teacher_name ?? "—",
                    },
                  ) + (activity.body ? ` — ${activity.body}` : "")
                : activity.type === "TRIAL_OUTCOME"
                  ? t("timeline.trialOutcome", {
                      status: meta.status
                        ? t(`trialStatus.${meta.status}` as never)
                        : "—",
                    }) + (activity.body ? ` — ${activity.body}` : "")
                  : activity.type === "CONVERTED"
                    ? t("timeline.converted")
                    : t("timeline.created");

  return (
    <li className="flex items-start gap-3">
      <span
        className={cn(
          "mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full ring-1",
          activity.type === "NOTE"
            ? "bg-muted text-muted-foreground ring-border"
            : activity.type === "CONVERTED"
              ? "bg-emerald-500/10 text-emerald-600 ring-emerald-500/20 dark:text-emerald-400"
              : activity.type === "TRIAL_BOOKED" ||
                  activity.type === "TRIAL_OUTCOME"
                ? "bg-sky-500/10 text-sky-600 ring-sky-500/20 dark:text-sky-400"
                : "bg-primary/10 text-primary ring-primary/20",
        )}
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p
          className={cn(
            "text-sm",
            activity.type === "NOTE"
              ? "text-foreground"
              : "text-muted-foreground",
          )}
        >
          {text}
        </p>
        <p className="text-muted-foreground/70 mt-0.5 text-[11px]">
          {activity.author_name ?? "—"} ·{" "}
          {formatLocalDateTime(activity.created_at, locale)}
        </p>
      </div>
    </li>
  );
}
