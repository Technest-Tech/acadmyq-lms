import { LEAD_STAGES, type LeadRow, type LeadStage, type SalesWorkspace } from "@/lib/api";
import { academyFormat, academyInput, academyNow, academyTimeZone, academyToday } from "@/lib/academy-clock";
import { COUNTRIES } from "@/lib/countries";
import { formatMoney } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import { formatHm12 } from "@/lib/time";

/**
 * What the leads page reads off a lead: who the lesson is for, what is planned and whether it has
 * passed, where they are, and who may touch it. Plain functions, so the table, the cards and the
 * drawer say the same thing.
 */

type T = (key: string, values?: Record<string, string | number>) => string;

export const isManager = (role: string | undefined): boolean =>
  role === "ACADEMY_OWNER" || role === "SUPER_ADMIN";

/** The office enrols a lead as a student once sales has confirmed the payment and handed it over. */
export const isOffice = (role: string | undefined): boolean =>
  ["ACADEMY_OWNER", "SUPER_ADMIN", "SUPERVISOR", "MANAGER"].includes(role ?? "");

/** The colleague who has this lead, when that keeps the caller off it. A former one does not. */
export function heldBy(lead: LeadRow, workspace: SalesWorkspace | null, userId: string | undefined, role: string | undefined): string | null {
  if (!lead.assignee_id || lead.assignee_id === userId || isManager(role)) return null;
  return workspace?.team[lead.assignee_id] ?? null;
}

// ── Dates (the academy's clock, "YYYY-MM-DDTHH:mm") ─────────────────────────

/** The follow-up saved on the lead. A request nobody answered carries the minute it arrived, which is not a plan. */
export function savedDue(lead: LeadRow): string | null {
  if (!lead.follow_up_at || (lead.stage === "NEW" && (lead.next_action ?? "REPLY") === "REPLY")) return null;
  return `${lead.follow_up_at}T${lead.follow_up_time ?? "23:59"}`;
}

export const isLate = (due: string): boolean => due < academyInput();

/** "اليوم 5:00 م", "غدًا 5:00 م", "السبت 2 يناير 5:00 م". */
export function whenText(due: string, locale: string): string {
  const [day, time] = due.split("T") as [string, string];
  const tag = numeralLocale(locale);
  const away = Math.round((Date.parse(day) - Date.parse(academyToday())) / 86_400_000);
  const name =
    Math.abs(away) <= 1
      ? new Intl.RelativeTimeFormat(tag, { numeric: "auto" }).format(away, "day")
      : new Intl.DateTimeFormat(tag, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(Date.parse(day));
  // A promise from before the page kept hours names a day only.
  return time === "23:59" ? name : `${name} ${formatHm12(time, locale)}`;
}

/** An instant in the record: "26 ديسمبر 10:13 ص", and the year only when it is another one. */
export function momentText(iso: string, locale: string): string {
  const at = academyInput(iso);
  const [day, time] = at.split("T") as [string, string];
  const date = new Intl.DateTimeFormat(numeralLocale(locale), {
    day: "numeric",
    month: "long",
    ...(day.slice(0, 4) !== academyToday().slice(0, 4) && { year: "numeric" }),
    timeZone: "UTC",
  }).format(Date.parse(day));
  return `${date} ${formatHm12(time, locale)}`;
}

/** What is planned for the lead: its trial while that is where it stands, else the follow-up. */
export function plannedOf(lead: LeadRow): { kind: "lesson" | "follow"; due: string } | null {
  if (lead.stage === "TRIAL" && lead.trial_scheduled_at_utc) return { kind: "lesson", due: academyInput(lead.trial_scheduled_at_utc) };
  const due = savedDue(lead);
  return due && lead.stage !== "SUBSCRIBED" && lead.stage !== "LOST" ? { kind: "follow", due } : null;
}

/** A new lead still waiting for a first contact after two hours. */
export const isUntouched = (lead: LeadRow): boolean =>
  lead.stage === "NEW" && !lead.last_contact_at && academyNow().getTime() - Date.parse(lead.created_at) > 2 * 3_600_000;

/** Somebody the desk already knows wrote again and has had no answer yet. */
export const isWaiting = (lead: LeadRow): boolean => lead.next_action === "REPLY" && !["NEW", "SUBSCRIBED", "LOST"].includes(lead.stage);

// ── Stages ──────────────────────────────────────────────────────────────────

export const hasBookedTrial = (lead: LeadRow): boolean => lead.trial_id !== null && lead.trial_status === "SCHEDULED";

/** The stages this lead can be put in. A trial is attended only once there was one. */
export function stageOptions(lead: LeadRow, afterContact = false): LeadStage[] {
  const enrolled = lead.converted_student_id !== null;
  const begun =
    lead.trial_scheduled_at_utc !== null && lead.trial_status !== "CANCELLED" && Date.parse(lead.trial_scheduled_at_utc) <= academyNow().getTime();
  return LEAD_STAGES.filter((stage) => {
    if (stage === "NEW") return lead.stage === "NEW" && !afterContact;
    if (enrolled) return stage === lead.stage || stage === "NO_REPLY" || stage === "PAYMENT" || stage === "SUBSCRIBED";
    return stage !== "TRIAL_DONE" || begun || lead.stage === "TRIAL_DONE";
  });
}

/** Paid or enrolled: nothing is left to record but notes. A manager can still undo a payment. */
export const isSettled = (lead: LeadRow, role: string | undefined): boolean =>
  lead.stage === "SUBSCRIBED" && (lead.converted_student_id !== null || !isManager(role));

// ── Who and where ───────────────────────────────────────────────────────────

/** The child behind the parent: name and age, or what the site's form said. */
export function whom(lead: LeadRow, t: T): string {
  const student = lead.prospect_name || lead.student_name;
  const years = (n: number) => t("work.profile.years", { age: n });
  const known = [student && student !== lead.full_name ? student : "", lead.prospect_age ? t("page.age", { years: years(lead.prospect_age) }) : ""].filter(Boolean);
  if (known.length > 0) return known.join(" · ");
  const sent = lead.intake ?? {};
  if (sent.for_whom === "me") return t("page.self");
  // Isolated, so "7-10 ans" keeps its order inside Arabic text.
  if (sent.age) return t("page.childAge", { age: `\u2068${sent.age}\u2069` });
  return sent.for_whom === "child" ? t("page.child") : "";
}

const byDial = [...COUNTRIES].sort((a, b) => b.dialCode.length - a.dialCode.length);

/** The country the site sent, else the one the number belongs to (+1 is shared, so it names none). */
export function countryOf(lead: LeadRow, locale: string): { flag: string; name: string } | null {
  const sent = lead.intake?.country?.trim() ?? "";
  const matches = byDial.filter((c) => lead.whatsapp_phone?.startsWith(c.dialCode));
  const code = /^[a-z]{2}$/i.test(sent)
    ? sent.toUpperCase()
    : matches[0] && matches[0].dialCode !== matches[1]?.dialCode
      ? matches[0].code
      : null;
  if (!code) return sent ? { flag: "", name: sent } : null;
  let name = code;
  try {
    name = new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    /* an unknown code stays as it was sent */
  }
  return { flag: String.fromCodePoint(...[...code].map((c) => 0x1f1a5 + c.charCodeAt(0))), name };
}

export const programOf = (lead: LeadRow): string => lead.interested_in || lead.intake?.program || "";

export function quoteText(lead: LeadRow, locale: string): string {
  return lead.quote_minor && lead.quote_currency
    ? formatMoney({ amount: lead.quote_minor, currency: lead.quote_currency }, locale, { trimZeroDecimals: true })
    : "";
}

// ── WhatsApp ────────────────────────────────────────────────────────────────

/** The chat, opened with the first words for where the lead stands. They are read, and sent, in WhatsApp. */
export function chatLink(lead: LeadRow, academy: string, t: T, locale: string): string | null {
  const digits = lead.whatsapp_phone?.replace(/\D/g, "");
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(firstWords(lead, academy, t, locale))}`;
}

function firstWords(lead: LeadRow, academy: string, t: T, locale: string): string {
  const name = lead.full_name.trim();
  const lang = lead.intake?.lang?.trim().toLowerCase().slice(0, 2);
  // The site's visitors are answered in the language they read it in.
  if (lang === "fr") return `Bonjour ${name}, c’est ${academy}.${lead.stage === "NEW" ? " Merci pour votre demande de cours d’essai !" : ""}`;
  if (lang === "en") return `Assalamu alaikum ${name}, this is ${academy}.${lead.stage === "NEW" ? " Thank you for requesting a trial lesson!" : ""}`;
  const who = { name, academy };
  switch (lead.stage) {
    case "NEW":
      return t("wa.first", who);
    case "TRIAL":
      if (lead.trial_scheduled_at_utc && Date.parse(lead.trial_scheduled_at_utc) > academyNow().getTime()) {
        const zone = academyFormat(locale, { timeZoneName: "short" }).formatToParts(new Date(lead.trial_scheduled_at_utc)).find((p) => p.type === "timeZoneName")?.value;
        return t("wa.lesson", { ...who, slot: `${whenText(academyInput(lead.trial_scheduled_at_utc), locale)} (${zone ?? academyTimeZone()})` });
      }
      return t("wa.feedback", who);
    case "TRIAL_DONE":
      return t("wa.feedback", who);
    case "PAYMENT":
      return t("wa.payment", who);
    case "SUBSCRIBED":
      return t("wa.enrol", who);
    default:
      return t("wa.talk", who);
  }
}
