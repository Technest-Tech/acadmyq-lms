"use client";
import { useLocale, useTranslations } from "next-intl";
import { Clock3, TriangleAlert, MessageSquareText } from "lucide-react";
import { COUNTRIES } from "@/lib/countries";
import type { LeadRow } from "@/lib/api";
import {
  academyInstant,
  academyInput,
  academyFormat,
} from "@/lib/academy-clock";
import { formatHm12, formatLocalDateTime } from "@/lib/time";
import { numeralLocale } from "@/lib/numerals";
import { nextAction, paymentText } from "./work-forms";
import css from "./customer.module.css";

const countries = [...COUNTRIES].sort(
  (a, b) => b.dialCode.length - a.dialCode.length,
);
export function Customer({ lead, tag }: { lead: LeadRow; tag?: string }) {
  const t = useTranslations("crm");
  const matches = countries.filter((c) =>
    lead.whatsapp_phone?.startsWith(c.dialCode),
  );
  const country =
    matches[0]?.dialCode !== matches[1]?.dialCode ? matches[0] : null;
  const student = lead.prospect_name || lead.student_name;
  const info = [
    student !== lead.full_name && student,
    lead.prospect_age && t("work.profile.years", { age: lead.prospect_age }),
    lead.interested_in,
    tag,
  ].filter(Boolean);
  return (
    <span className={css.person}>
      <span className={css.avatar} aria-hidden>
        {Array.from(
          lead.full_name.trim().replace(/^أم /, ""),
        )[0]?.toUpperCase()}
      </span>
      <span className={css.name}>
        <strong>
          <bdi>{lead.full_name}</bdi>
        </strong>
        <span className={css.phone}>
          {country && <span aria-hidden>{country.flag}</span>}
          <bdi dir={lead.whatsapp_phone ? "ltr" : "auto"}>
            {lead.whatsapp_phone || t("work.profile.noPhone")}
          </bdi>
        </span>
        {!!info.length && (
          <small>
            {info.map((part, index) => (
              <span key={index}>
                {index > 0 ? " · " : ""}
                <bdi>{part}</bdi>
              </span>
            ))}
          </small>
        )}
      </span>
    </span>
  );
}
export function Stage({ lead }: { lead: LeadRow }) {
  const t = useTranslations("crm");
  const pending = lead.payment_state === "PENDING",
    paid = lead.payment_state === "CONFIRMED",
    trial = lead.status === "TRIAL" && lead.trial_status;
  return (
    <span
      className={css.badge}
      data-tone={
        pending
          ? "amber"
          : paid
            ? "green"
            : trial
              ? "purple"
              : lead.status === "NEW"
                ? "blue"
                : lead.status === "LOST"
                  ? "grey"
                  : "green"
      }
    >
      {pending
        ? t("work.pending")
        : paid
          ? t("work.paid")
          : trial
            ? t("status.TRIAL") + " · " + t(`trialStatus.${trial}`)
            : t(`status.${lead.status}`)}
    </span>
  );
}
function span(minutes: number): [number, "day" | "hour" | "minute"] {
  return minutes >= 1440
    ? [Math.floor(minutes / 1440), "day"]
    : minutes >= 60
      ? [Math.floor(minutes / 60), "hour"]
      : [Math.max(1, Math.floor(minutes)), "minute"];
}
export function Contact({ lead, stamp }: { lead: LeadRow; stamp: Date }) {
  const t = useTranslations("crm.work"),
    locale = useLocale();
  const at = lead.last_contact_at;
  const elapsed = at ? (stamp.getTime() - new Date(at).getTime()) / 60000 : 0;
  const [n, unit] = span(elapsed);
  return (
    <span className={css.contact}>
      <span
        className={css.by}
        title={at ? formatLocalDateTime(at, locale) : undefined}
      >
        {at
          ? elapsed < 1
            ? t("profile.just")
            : new Intl.RelativeTimeFormat(locale).format(-n, unit)
          : t("profile.untouched")}
        {lead.last_contact_by && (
          <>
            {" "}
            · <bdi>{lead.last_contact_by}</bdi>
          </>
        )}
      </span>
      {lead.last_note ? (
        <span className={css.note} title={lead.last_note}>
          <MessageSquareText size={14} aria-label={t("profile.note")} />
          <bdi>{lead.last_note}</bdi>
        </span>
      ) : (
        lead.last_result && <span>{t(`resultLabel.${lead.last_result}`)}</span>
      )}
    </span>
  );
}
export function NextStep({
  lead,
  stamp,
  showTrial = false,
  exact = false,
}: {
  lead: LeadRow;
  stamp: Date;
  showTrial?: boolean;
  exact?: boolean;
}) {
  const t = useTranslations("crm"),
    locale = useLocale(),
    date = lead.follow_up_at,
    time = lead.follow_up_time;
  const closed =
    lead.status === "LOST" ||
    (lead.status === "SUBSCRIBED" && lead.payment_state !== "PENDING");
  const now = academyInput(stamp),
    today = now.slice(0, 10);
  const late =
    date &&
    !closed &&
    (date < today || (date === today && time && time < now.slice(11)));
  const day = !date
    ? t("work.unscheduled")
    : date === today
      ? t("work.today")
      : academyFormat(numeralLocale(locale), {
          day: "numeric",
          month: "short",
          ...(date.slice(0, 4) !== today.slice(0, 4)
            ? { year: "numeric" }
            : {}),
        }).format(academyInstant(date, "12:00"));
  const due = time ? day + " · " + formatHm12(time, locale) : day;
  let when = due;
  if (late && date) {
    const [n, unit] = time
      ? span((stamp.getTime() - academyInstant(date, time).getTime()) / 60000)
      : ([
          Math.round((Date.parse(today) - Date.parse(date)) / 86400000),
          "day",
        ] as const);
    when = t("work.profile.late", {
      duration: new Intl.NumberFormat(locale, {
        style: "unit",
        unit,
        unitDisplay: "long",
      }).format(n),
    });
  }
  const task = nextAction(lead);
  return (
    <span className={css.task}>
      <strong>
        {closed
          ? t(`status.${lead.status}`)
          : task === "CONFIRM_TRIAL" &&
              lead.trial_scheduled_at_utc &&
              new Date(lead.trial_scheduled_at_utc) < stamp
            ? t("work.pastTrial")
            : t(`work.task.${task}`)}
        {lead.payment_state && paymentText(lead, locale) && (
          <bdi> · {paymentText(lead, locale)}</bdi>
        )}
      </strong>
      {!closed && (
        <span className={late ? css.late : css.time} title={due}>
          {late ? (
            <TriangleAlert size={15} aria-label={t("work.overdue")} />
          ) : (
            <Clock3 size={14} />
          )}
          {when}
          {exact && late ? " · " + due : ""}
        </span>
      )}
      {showTrial && lead.trial_scheduled_at_utc && (
        <small>
          {lead.trial_teacher_name} ·{" "}
          {formatLocalDateTime(lead.trial_scheduled_at_utc, locale)}
        </small>
      )}
    </span>
  );
}
