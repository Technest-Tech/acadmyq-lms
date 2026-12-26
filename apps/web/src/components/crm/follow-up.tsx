"use client";

import { X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { Modal } from "@/components/ui/modal";
import { academyInput, academyNow } from "@/lib/academy-clock";
import { ApiError, saveFollowUp, type ContactResult, type FollowUpInput, type LeadRow, type LeadStage, type SalesWorkspace } from "@/lib/api";
import { CURRENCIES } from "@/lib/countries";
import { formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";
import { BookLeadTrialForm } from "./book-lead-trial-form";
import { hasBookedTrial, isLate, isManager, isOffice, isSettled, plannedOf, savedDue, stageOptions, whenText } from "./lead-facts";
import css from "./leads.module.css";

/** What each stage is called when it is saved as the result of a contact. */
const RESULT: Record<Exclude<LeadStage, "NEW">, ContactResult> = {
  NO_REPLY: "NO_REPLY",
  CONTACTED: "CONTACTED",
  TRIAL: "TRIAL",
  TRIAL_DONE: "TRIAL_DONE",
  PAYMENT: "PENDING",
  SUBSCRIBED: "CONFIRMED",
  LOST: "LOST",
};

const HALF_HOUR = 30 * 60_000;
const HOUR = 60;
const DAY = 24 * HOUR;
const QUICK = [
  { key: "in2h", minutes: 2 * HOUR },
  { key: "tomorrow", minutes: DAY },
  { key: "in3d", minutes: 3 * DAY },
  { key: "inWeek", minutes: 7 * DAY },
] as const;

const later = (minutes: number): string =>
  academyInput(new Date(Math.ceil((academyNow().getTime() + minutes * 60_000) / HALF_HOUR) * HALF_HOUR));

/** What was saved, for the page to say so and to open what comes next. */
export type Saved = { lead: LeadRow; stage: LeadStage; enrol: boolean; warnings?: string[] };

/** Sends one follow-up; the words for whatever went wrong come back instead of being thrown. */
export async function sendFollowUp(
  lead: LeadRow,
  input: Omit<FollowUpInput, "version">,
): Promise<{ stage: LeadStage } | { error: "offline" | "error" | "stale" | "taken" | "future" }> {
  try {
    const { stage } = await saveFollowUp(lead.id, { version: lead.work_version ?? 0, ...input });
    return { stage };
  } catch (e) {
    if (e instanceof TypeError) return { error: "offline" };
    if (!(e instanceof ApiError)) return { error: "error" };
    if (e.status === 409) return { error: e.message.includes("CRM_ASSIGNED") ? "taken" : "stale" };
    return { error: e.message.includes("CRM_FUTURE_REQUIRED") ? "future" : "error" };
  }
}

export const resultOf = (stage: LeadStage): ContactResult | undefined => (stage === "NEW" ? undefined : RESULT[stage]);

/** Where the lead stands, the next date and a note, saved together with one button. */
export function FollowUpForm({
  lead,
  workspace,
  start,
  afterContact = false,
  onSaved,
  onStale,
  onEnrol,
}: {
  lead: LeadRow;
  workspace: SalesWorkspace;
  /** The stage somebody already picked, before this opened. */
  start?: LeadStage;
  /** Asked right after WhatsApp or a call: the answer is the point, even when nothing changed. */
  afterContact?: boolean;
  onSaved: (saved: Saved) => void;
  /** Somebody else changed the lead meanwhile: read it again. What was typed here stays. */
  onStale: () => void;
  onEnrol?: (lead: LeadRow) => void;
}) {
  const t = useTranslations("crm");
  const locale = useLocale();
  const { session } = useAuth();
  const role = session?.role;
  const saved = savedDue(lead);
  const settled = isSettled(lead, role);

  // The first tries go out a day later, or whatever the desk set: unless a time still to come is there.
  function proposal(stage: LeadStage): { due: string | null; quick: string | null } | null {
    if (stage === "NEW" || (saved !== null && !isLate(saved))) return null;
    const minutes = stage === "PAYMENT" ? workspace.delays.payment : workspace.delays.retry;
    return { due: later(minutes), quick: QUICK.find((q) => q.minutes === minutes)?.key ?? null };
  }

  const opening = start ?? (afterContact && lead.stage !== "NEW" && lead.stage !== "SUBSCRIBED" ? lead.stage : null);
  const [picked, setPicked] = useState<LeadStage | null>(opening);
  const [when, setWhen] = useState(() => (opening ? proposal(opening) : null));
  const [chosen, setChosen] = useState(false); // the date was picked by hand, so changing the stage leaves it
  const [moving, setMoving] = useState(false);
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState(lead.quote_minor ? String(lead.quote_minor / 100) : "");
  const [currency, setCurrency] = useState(lead.quote_currency || session?.academy?.defaultCurrency || "EGP");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Right after a first contact nothing is preselected: "new" is no longer true.
  const stage = picked ?? (afterContact && lead.stage === "NEW" ? null : lead.stage);
  const booking = stage === "TRIAL" && !settled && (moving || !hasBookedTrial(lead));
  const dated = stage !== null && !settled && !["TRIAL", "SUBSCRIBED", "LOST"].includes(stage);
  const due = when ? when.due : saved;
  const minor = Math.round(Number(amount) * 100);
  const repriced = stage === "PAYMENT" && minor > 0 && (minor !== (lead.quote_minor ?? 0) || currency !== lead.quote_currency);

  const input: Omit<FollowUpInput, "version"> = {};
  const answered = stage !== null && !settled && (stage !== lead.stage || repriced || (afterContact && stage !== "SUBSCRIBED"));
  if (answered) input.result = resultOf(stage);
  if (dated && when && when.due !== saved) input.due = when.due;
  if (note.trim()) input.note = note.trim();
  if (repriced) Object.assign(input, { quote_minor: minor, quote_currency: currency });
  const dirty = Object.values(input).some((value) => value !== undefined);

  function choose(next: LeadStage) {
    setPicked(next);
    setMoving(false);
    setError(null);
    if (!chosen) setWhen(next === lead.stage && !afterContact ? null : proposal(next));
  }
  function setDate(next: string | null, quick: string | null) {
    setWhen({ due: next, quick });
    setChosen(true);
  }

  async function save() {
    setBusy(true);
    setError(null);
    const reply = await sendFollowUp(lead, input);
    setBusy(false);
    if ("error" in reply) {
      setError(t(`outcome.${reply.error}`));
      if (reply.error === "stale" || reply.error === "taken") onStale();
      return;
    }
    onSaved({ lead, stage: reply.stage, enrol: input.result === "CONFIRMED" && isOffice(role) && lead.converted_student_id === null });
  }

  const lesson = plannedOf(lead);
  const student = lead.converted_student_id !== null;
  return (
    <>
      {(lead.stage === "SUBSCRIBED" || student) && (
        <div className={css.settled}>
          <strong>
            {!student
              ? t("outcome.paid")
              : lead.payment_state === "PENDING"
                ? t("outcome.studentOwes")
                : t("outcome.student", { name: lead.student_name ?? lead.full_name })}
          </strong>
          {!student && onEnrol && isOffice(role) && (
            <button type="button" className={cn(css.btn, css.primary)} onClick={() => onEnrol(lead)}>
              {t("outcome.enrol")}
            </button>
          )}
        </div>
      )}
      <form
        className={css.follow}
        onSubmit={(e) => {
          e.preventDefault();
          if (dirty && !busy) void save();
        }}
      >
        {!settled && (
          <div className={css.chips} role="group" aria-label={t("page.tabs")}>
            {stageOptions(lead, afterContact).map((s) => (
              <button key={s} type="button" className={css.chip} data-stage={s} aria-pressed={stage === s} onClick={() => choose(s)}>
                <span className={css.dot} />
                {t(`stage.${s}`)}
              </button>
            ))}
          </div>
        )}

        {stage === "TRIAL" && !booking && lesson && (
          <div className={css.when}>
            <span className={css.label}>
              {t("outcome.lesson")}
              <strong className={cn(isLate(lesson.due) && css.late)}>
                {whenText(lesson.due, locale)}
                {isLate(lesson.due) ? ` ${t("page.late")}` : ""}
              </strong>
              {lead.trial_teacher_name}
            </span>
            <div className={css.chips}>
              <button type="button" className={cn(css.chip, css.quiet)} onClick={() => setMoving(true)}>
                {t("outcome.moveLesson")}
              </button>
            </div>
          </div>
        )}

        {stage === "PAYMENT" && (
          <div className={css.money}>
            <input
              type="number"
              inputMode="decimal"
              min="0.01"
              max="999999999.99"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              aria-label={t("outcome.amount")}
              placeholder={t("outcome.amount")}
            />
            <select value={currency} onChange={(e) => setCurrency(e.target.value)} aria-label={t("outcome.currency")}>
              {[...new Set([currency, ...CURRENCIES.map((c) => c.code)])].map((code) => (
                <option key={code}>{code}</option>
              ))}
            </select>
          </div>
        )}
        {stage === "SUBSCRIBED" && lead.stage !== "SUBSCRIBED" && (
          <p className={css.hint} data-stage="SUBSCRIBED">
            {t(isOffice(role) && !student ? "outcome.paidOffice" : "outcome.paidRep")}
          </p>
        )}
        {lead.stage === "SUBSCRIBED" && !settled && isManager(role) && stage !== "SUBSCRIBED" && !booking && (
          <p className={css.hint} data-stage="NO_REPLY">
            {t("outcome.undoPaid")}
          </p>
        )}

        {dated && (
          <div className={css.when}>
            <span className={css.label}>
              {t("outcome.when")}
              {due !== null && (
                <strong className={cn(isLate(due) && css.late)}>
                  {whenText(due, locale)}
                  {isLate(due) ? ` ${t("page.late")}` : ""}
                </strong>
              )}
            </span>
            <div className={css.chips} role="group" aria-label={t("outcome.when")}>
              {QUICK.map((q) => (
                <button key={q.key} type="button" className={css.chip} aria-pressed={when?.quick === q.key} onClick={() => setDate(later(q.minutes), q.key)}>
                  {t(`outcome.${q.key}`, { n: formatNumber(3, locale) })}
                </button>
              ))}
              {due !== null && (
                <button type="button" className={cn(css.chip, css.quiet)} onClick={() => setDate(null, null)}>
                  {t("outcome.none")}
                </button>
              )}
            </div>
            <label className={css.exact}>
              <span>{t("outcome.exact")}</span>
              <input type="datetime-local" value={due ?? ""} onChange={(e) => setDate(e.target.value || null, null)} />
            </label>
          </div>
        )}

        {!booking && (
          <>
            <textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              rows={2}
              maxLength={2000}
              aria-label={t("outcome.note")}
              placeholder={t(stage === "LOST" ? "outcome.lostHint" : "outcome.noteHint")}
            />
            {error && (
              <p className={css.error} role="alert">
                {error}
              </p>
            )}
            <button type="submit" className={cn(css.btn, css.primary, css.tall)} disabled={busy || !dirty}>
              {t(busy ? "outcome.saving" : "outcome.save")}
            </button>
          </>
        )}
      </form>
      {booking && (
        <BookLeadTrialForm
          lead={lead}
          onCancel={() => {
            setMoving(false);
            if (!hasBookedTrial(lead)) setPicked(null);
          }}
          onBooked={(warnings) => onSaved({ lead, stage: "TRIAL", enrol: false, warnings })}
        />
      )}
    </>
  );
}

/** Opens over the list once WhatsApp or the dialler was tapped: one question while the answer is fresh. */
export function OutcomeSheet({
  onClose,
  ...form
}: { onClose: () => void } & Omit<Parameters<typeof FollowUpForm>[0], "afterContact">) {
  const t = useTranslations("crm");
  return (
    <Modal open onClose={onClose} title={t("outcome.title", { name: form.lead.full_name })} closeLabel={t("drawer.close")} size="lg">
      <div className={css.sheet}>
        <FollowUpForm {...form} afterContact />
        <button type="button" className={cn(css.btn, css.laterBtn)} onClick={onClose}>
          <X size={14} aria-hidden />
          {t("outcome.later")}
        </button>
      </div>
    </Modal>
  );
}
