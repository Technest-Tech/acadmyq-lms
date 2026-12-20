"use client";

import {
  Check,
  MessageCircleCheck,
  PhoneMissed,
  Clock3,
  Heart,
  Wallet,
  BadgeCheck,
  CircleX,
  UserRoundMinus,
  RotateCcw,
  ChevronDown,
  MessageCircle,
  ArrowUpRight,
  UserRound,
  CalendarClock,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { academyInput, academyNow, academyTimeZone } from "@/lib/academy-clock";
import {
  ApiError,
  assignLead,
  configureSales,
  logContact,
  type ContactResult,
  type LeadAction,
  type LeadRow,
  type SalesWorkspace,
  type LeadDelays,
} from "@/lib/api";
import { CURRENCIES } from "@/lib/countries";
import { formatMoney } from "@/lib/money";
import { formatLocalDateTime } from "@/lib/time";
import { useAuth } from "@/components/auth-provider";
import { waLink } from "./lead-badges";
import styles from "./workspace.module.css";

export function nextAction(lead: LeadRow): LeadAction {
  if (lead.payment_state === "PENDING") return "PAYMENT";
  if (lead.payment_state === "CONFIRMED") return "ENROLL";
  if (lead.next_action) return lead.next_action;
  if (lead.status === "TRIAL") {
    if (lead.trial_status === "COMPLETED") return "TRIAL_FEEDBACK";
    if (lead.trial_status === "SCHEDULED") return "CONFIRM_TRIAL";
    return "REBOOK";
  }
  return lead.status === "NEW"
    ? "REPLY"
    : lead.status === "INTERESTED"
      ? "DECISION"
      : "CONTACT";
}
export function paymentText(lead: LeadRow, locale: string) {
  return lead.quote_minor && lead.quote_currency
    ? formatMoney(
        { amount: lead.quote_minor, currency: lead.quote_currency },
        locale,
        { trimZeroDecimals: true },
      )
    : "";
}
type Props = {
  lead: LeadRow;
  /** The result the form opens on, when the row's own button already says what happened. */
  preset?: ContactResult;
  workspace: SalesWorkspace;
  onSaved: () => void;
  onConflict: () => void;
};
function useSave(onSaved: () => void, onConflict: () => void) {
  const t = useTranslations("crm.work");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function save(fn: () => Promise<unknown>) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await fn();
      onSaved();
    } catch (e) {
      if (e instanceof ApiError && e.status === 409) onConflict();
      else
        setError(
          e instanceof ApiError && e.message.includes("CRM_FUTURE_REQUIRED")
            ? t("future")
            : t("error"),
        );
    } finally {
      setBusy(false);
    }
  }
  return {
    save,
    busy,
    feedback: error ? (
      <p role="alert" className="text-destructive text-sm">
        {error}
      </p>
    ) : null,
  };
}
export function Assignment({ lead, workspace, onSaved, onConflict }: Props) {
  const t = useTranslations("crm.work");
  const { busy, feedback, save } = useSave(onSaved, onConflict);
  const { session } = useAuth();
  return (
    <div className={styles.form}>
      <Identity lead={lead} detail={lead.interested_in} />
      {feedback}
      {[...Object.entries(workspace.team), ["", t("none")]].map(
        ([id, name]) => (
          <button
            key={id}
            className={styles.member}
            disabled={busy || (lead.assignee_id ?? "") === id}
            onClick={() =>
              void save(() =>
                assignLead(lead.id, lead.work_version ?? 0, id || null),
              )
            }
          >
            <UserRound size={18} />
            {name} {id === session?.user.id && " · " + t("me")}
            {(lead.assignee_id ?? "") === id && <Check size={18} />}
          </button>
        ),
      )}
    </div>
  );
}
function inMinutes(n: number) {
  return academyInput(new Date(academyNow().getTime() + n * 60000));
}
const resultIcons = {
  CONTACTED: MessageCircleCheck,
  NO_REPLY: PhoneMissed,
  LATER: Clock3,
  INTERESTED: Heart,
  PENDING: Wallet,
  CONFIRMED: BadgeCheck,
  CANCEL_PAYMENT: CircleX,
  LOST: UserRoundMinus,
};
function Identity({ lead, detail }: { lead: LeadRow; detail?: string | null }) {
  return (
    <div className={styles.identity}>
      <span aria-hidden="true" className={styles.initial}>
        {lead.full_name.trim().slice(0, 1)}
      </span>
      <strong>{lead.full_name}</strong>
      <bdi>{detail}</bdi>
    </div>
  );
}
export function FollowUpForm({
  lead,
  workspace,
  onSaved,
  onConflict,
  preset,
}: Props) {
  const t = useTranslations("crm.work");
  const { session } = useAuth();
  const locale = useLocale();
  const { busy, feedback, save } = useSave(onSaved, onConflict);
  const { delays } = workspace;
  const pending = lead.payment_state === "PENDING";
  const enrolled = lead.status === "SUBSCRIBED";
  const startPayment = enrolled && !pending;
  // A preset the lead cannot take (confirming a payment nobody asked for) is ignored.
  const opening: ContactResult =
    preset === "CONFIRMED" && pending
      ? "CONFIRMED"
      : preset === "PENDING" && lead.payment_state !== "CONFIRMED"
        ? "PENDING"
        : startPayment
          ? "PENDING"
          : "CONTACTED";
  const [result, setResult] = useState<ContactResult>(opening);
  // Opened from a row's own step button, the form asks only what that step needs.
  const [short, setShort] = useState(
    (preset === "PENDING" || preset === "CONFIRMED") && opening === preset,
  );
  const defaultAction =
    nextAction(lead) === "REPLY" ? "CONTACT" : nextAction(lead);
  const [action, setAction] = useState<LeadAction>(defaultAction);
  const [due, setDue] = useState(() =>
    inMinutes(
      opening === "CONFIRMED"
        ? 5
        : opening === "PENDING"
          ? delays.payment
          : delays.retry,
    ),
  );
  const [note, setNote] = useState("");
  const [amount, setAmount] = useState(
    lead.quote_minor ? String(lead.quote_minor / 100) : "",
  );
  const [currency, setCurrency] = useState(
    lead.quote_currency || session?.academy?.defaultCurrency || "EGP",
  );
  const closing =
    result === "LOST" ||
    (enrolled && (result === "CONFIRMED" || result === "CANCEL_PAYMENT"));
  const fixedAction =
    result === "CONFIRMED" || lead.payment_state === "CONFIRMED"
      ? "ENROLL"
      : result === "PENDING" || (pending && result !== "CANCEL_PAYMENT")
        ? "PAYMENT"
        : null;
  const results: ContactResult[] = startPayment
    ? []
    : ["CONTACTED", "NO_REPLY", "LATER"];
  if (!enrolled) results.push("INTERESTED");
  if (lead.payment_state !== "CONFIRMED") results.push("PENDING");
  if (pending) results.push("CONFIRMED", "CANCEL_PAYMENT");
  if (!enrolled) results.push("LOST");
  const reason = result === "LOST" || result === "CANCEL_PAYMENT";
  const [shortcut, setShortcut] = useState<number | null>(null);
  function choose(value: ContactResult) {
    setShortcut(null);
    setResult(value);
    setAction(
      value === "INTERESTED"
        ? "DECISION"
        : value === "CANCEL_PAYMENT"
          ? "CONTACT"
          : defaultAction,
    );
    setDue(
      inMinutes(
        value === "PENDING"
          ? delays.payment
          : value === "CONFIRMED"
            ? 5
            : delays.retry,
      ),
    );
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    void save(() =>
      logContact(lead.id, {
        version: lead.work_version ?? 0,
        result,
        note: note.trim() || undefined,
        ...(!closing ? { next_action: fixedAction ?? action, due } : {}),
        ...(result === "PENDING"
          ? {
              quote_minor: Math.round(Number(amount) * 100),
              quote_currency: currency,
            }
          : {}),
      }),
    );
  }
  return (
    <form onSubmit={submit} className={styles.form}>
      <Identity
        lead={lead}
        detail={pending ? paymentText(lead, locale) : lead.interested_in}
      />
      {!short && (
        <fieldset className={styles.results}>
          <legend>{t("result")}</legend>
          <div>
            {results.map((item) => {
              const Icon = resultIcons[item];
              return (
                <button
                  key={item}
                  type="button"
                  aria-pressed={result === item}
                  onClick={() => {
                    if (result !== item) choose(item);
                  }}
                >
                  <Icon size={17} />
                  {t(`fields.${item}`)}
                  {result === item && <Check size={15} />}
                </button>
              );
            })}
          </div>
        </fieldset>
      )}
      {result === "PENDING" && (
        <div className="grid grid-cols-[1fr_6rem] gap-2">
          <label>
            {t("quote")}
            <input
              dir="ltr"
              type="number"
              inputMode="decimal"
              min="0.01"
              step="0.01"
              max="999999999.99"
              required
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label>
            {t("currency")}
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              {Array.from(
                new Set([currency, ...CURRENCIES.map((c) => c.code)]),
              ).map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      {result === "CONFIRMED" && (
        <div className={styles.notice}>
          <p>{t("confirmHint")}</p>
          <label className={styles.check}>
            <input required type="checkbox" />
            {t("paidCheck")}
          </label>
        </div>
      )}
      {!short && (
        <label>
          {t(reason ? "reason" : "notes")}
          <textarea
            placeholder={t(reason ? "fields.why" : "fields.memo")}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            required={reason}
            rows={2}
            maxLength={500}
          />
        </label>
      )}
      {short && result === "PENDING" && (
        <div className={styles.line}>
          <span>{t("step.remind")}</span>
          <bdi dir="ltr">{due.replace("T", " ")}</bdi>
        </div>
      )}
      {!closing && !short && (
        <>
          {fixedAction && (
            <div className={styles.line}>
              <span>{t("next")}</span>
              <strong>{t(`task.${fixedAction}`)}</strong>
            </div>
          )}
          <label>
            {t("date")}
            <input
              required
              type="datetime-local"
              dir="ltr"
              value={due}
              min={inMinutes(1)}
              onChange={(e) => {
                setShortcut(null);
                setDue(e.target.value);
              }}
            />
            <small>{t("clock", { zone: academyTimeZone() })}</small>
          </label>
          <div className={styles.quick}>
            {(["hour", "tomorrow", "later"] as const).map((label, i) => (
              <button
                key={label}
                type="button"
                aria-pressed={shortcut === i}
                onClick={() => {
                  setShortcut(i);
                  setDue(
                    i === 0
                      ? inMinutes(60)
                      : inMinutes(i === 1 ? 1440 : 4320).slice(0, 10) +
                          "T10:00",
                  );
                }}
              >
                {t(label)}
              </button>
            ))}
          </div>
        </>
      )}
      <div className={styles.dock}>
        {feedback}
        <button type="submit" disabled={busy} className={styles.primary}>
          <Check size={18} />
          {short
            ? t(`step.${result === "PENDING" ? "pay" : "paid"}`)
            : t("save")}
        </button>
        {short && (
          <button
            type="button"
            className={styles.secondary}
            onClick={() => setShort(false)}
          >
            {t("step.more")}
          </button>
        )}
      </div>
    </form>
  );
}
export function Composer({
  lead,
  onLog,
}: {
  lead: LeadRow;
  onLog: () => void;
}) {
  const locale = useLocale(),
    t = useTranslations("crm");
  const slot = lead.trial_scheduled_at_utc;
  const action = nextAction(lead);
  const template =
    action === "CONFIRM_TRIAL" && (!slot || new Date(slot) < academyNow())
      ? "CONTACT"
      : action;
  const suggested = t(`work.message.${template}`, {
    slot: slot
      ? formatLocalDateTime(slot, locale) + " (" + academyTimeZone() + ")"
      : "",
    amount: paymentText(lead, locale),
  });
  const [text, setText] = useState(suggested);
  return (
    <div className={styles.form}>
      <Identity lead={lead} detail={lead.whatsapp_phone} />
      <label>
        {t("work.template")}
        <textarea
          rows={5}
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={1500}
        />
      </label>
      <div className={styles.line}>
        <button
          type="button"
          className={styles.resetDraft}
          disabled={text === suggested}
          onClick={() => setText(suggested)}
        >
          <RotateCcw size={15} />
          {t("work.fields.restore")}
        </button>
        <bdi>{text.length} / 1500</bdi>
      </div>
      <p>{t("work.waHint")}</p>
      <a
        href={
          waLink(lead.whatsapp_phone) +
          "?text=" +
          encodeURIComponent(text.trim())
        }
        target="_blank"
        rel="noopener noreferrer"
        className={styles.primary}
      >
        <MessageCircle size={18} />
        {t("whatsapp")}
        <ArrowUpRight size={16} />
      </a>
      <button type="button" className={styles.secondary} onClick={onLog}>
        {t("work.log")}
      </button>
    </div>
  );
}
function DelayField({
  name,
  initial,
}: {
  name: keyof LeadDelays;
  initial: number;
}) {
  const t = useTranslations("crm.work");
  const [unit, setUnit] = useState(
    initial % 1440 === 0 ? 1440 : initial % 60 === 0 ? 60 : 1,
  );
  const [amount, setAmount] = useState(String(initial / unit));
  return (
    <div className={styles.delay}>
      <label>
        {t(`delay.${name}`)}
        <input
          type="number"
          dir="ltr"
          inputMode="numeric"
          required
          min={1}
          max={Math.floor(43200 / unit)}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
      <div className="relative">
        <select
          aria-label={t("fields.unit", { field: t(`delay.${name}`) })}
          value={unit}
          onChange={(e) => setUnit(Number(e.target.value))}
        >
          {[1, 60, 1440].map((n, i) => (
            <option value={n} key={n}>
              {t(
                i === 0
                  ? "fields.minutes"
                  : i === 1
                    ? "fields.hours"
                    : "fields.days",
              )}
            </option>
          ))}
        </select>
        <ChevronDown size={16} aria-hidden="true" />
      </div>
      <input type="hidden" name={name} value={Number(amount) * unit} />
    </div>
  );
}
export function DelaySettings({
  initial,
  onSaved,
}: {
  initial: LeadDelays;
  onSaved: () => void;
}) {
  const t = useTranslations("crm.work");
  const { save, busy, feedback } = useSave(onSaved, onSaved);
  return (
    <form
      className={styles.form}
      onSubmit={(e) => {
        e.preventDefault();
        const fields = new FormData(e.currentTarget);
        const values = { ...initial };
        for (const key of Object.keys(values) as (keyof LeadDelays)[])
          values[key] = Number(fields.get(key));
        void save(() => configureSales(values));
      }}
    >
      <p>{t("settingsHint")}</p>
      {(Object.keys(initial) as (keyof LeadDelays)[]).map((key) => (
        <DelayField key={key} name={key} initial={initial[key]} />
      ))}
      {feedback}
      <button className={styles.primary} disabled={busy}>
        <CalendarClock size={18} />
        {t("saveChanges")}
      </button>
    </form>
  );
}
