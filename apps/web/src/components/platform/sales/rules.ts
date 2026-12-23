import type { DemoRequestProduct } from "@/lib/api";
import { SALES_STAGES, type SalesKind, type SalesLead, type SalesSource, type SalesStage, type SalesTrial, type SalesTrialKind } from "@/lib/sales-api";
import type { Tone } from "../parts";
import { LEAD_SCOPE, type Scope } from "../scope";

/** The office works on Cairo time; a trial "runs until 7/12" means that day there. */
const OFFICE_TZ = "Africa/Cairo";

/** Day/month with no leading zeros ("7/12"), as it is said in a WhatsApp message. */
export function dayMonth(iso: string): string {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: OFFICE_TZ,
    day: "numeric",
    month: "numeric",
  }).formatToParts(new Date(iso));
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";

  return `${Number(pick("day"))}/${Number(pick("month"))}`;
}

/**
 * The WhatsApp message that hands a lead their trial account.
 *
 * Always Arabic, whatever language the panel is in: it is read by the lead, not by us. The wording
 * is the approved one (docs/business-ops/whatsapp-scripts.md) — no emoji, the price nowhere in it.
 */
export function trialMessage(trial: Pick<SalesTrial, "academy_name" | "url" | "email" | "password" | "expires_at">): string {
  const lines = [
    `جهزتلك الحساب التجريبي باسم ${trial.academy_name}:`,
    trial.url ?? "",
    `الإيميل: ${trial.email ?? ""}`,
    `الباسورد: ${trial.password ?? ""}`,
    "",
    "فيه طلاب ومعلمين وحصص جاهزين. جرب تسجل حضور حصة وشوف الفاتورة والمرتب بيتحسبوا لوحدهم.",
  ];
  if (trial.expires_at) {
    lines.push(`الحساب شغال لحد ${dayMonth(trial.expires_at)}.`);
  }

  return lines.join("\n");
}

/** A Quran academy tries the Quran sample; everyone else the centre one. */
export function defaultTrialKind(kind: SalesKind): SalesTrialKind {
  return kind === "QURAN" ? "quran" : "centre";
}

/** `https://wa.me/<digits>` for a phone, or null when there is nothing to dial. */
export function whatsappLink(phone: string | null): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");

  return digits.length >= 8 ? `https://wa.me/${digits}` : null;
}

/** `days` from today as YYYY-MM-DD, on the device's own calendar. */
export function dateFromToday(days: number, now: Date = new Date()): string {
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + days);
  const pad = (n: number) => String(n).padStart(2, "0");

  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export const SALES_TABS = ["leads", "bookings", "trials", "campaigns"] as const;
export type SalesTab = (typeof SALES_TABS)[number];

export const STAGE_TONE: Record<SalesStage, Tone> = { NEW: "blue", QUALIFIED: "violet", TRIAL: "orange", QUOTED: "blue", WON: "green", LOST: "red" };

export const leadName = (lead: Pick<SalesLead, "name" | "academy_name">) => lead.academy_name ?? lead.name;

/** A lead's place in the scope selector; one that asked about nothing named shows over the whole company only. */
export const leadIn = (lead: Pick<SalesLead, "kind">, scope: Scope) => scope === "all" || LEAD_SCOPE[lead.kind] === scope;

export interface LeadFilter {
  scope: Scope;
  /** Only leads with, or at the stage of, a trial account. */
  trials: boolean;
  kind: SalesKind | null;
  stage: SalesStage | "due" | null;
  source: SalesSource | null;
  search: string;
}

const plain = (text: string) => text.trim().toLowerCase();

/** Who is owed a message first, the longest waiting on top; then the newest. */
const byNeed = (a: SalesLead, b: SalesLead) =>
  Number(b.follow_up_due) - Number(a.follow_up_due) ||
  (a.follow_up_due ? (a.follow_up_on ?? "").localeCompare(b.follow_up_on ?? "") : 0) ||
  b.created_at.localeCompare(a.created_at);

/** The leads a tab is about, before its own select: what the stages are counted over. */
export function leadsOf(leads: readonly SalesLead[], { scope, trials, kind, source, search }: Omit<LeadFilter, "stage">): SalesLead[] {
  const asked = plain(search);
  const digits = asked.replace(/[^0-9]/g, "");
  return leads
    .filter(
      (lead) =>
        leadIn(lead, scope) &&
        (!trials || lead.trial !== null || lead.stage === "TRIAL") &&
        (kind === null || lead.kind === kind) &&
        (source === null || lead.source === source) &&
        (asked === "" ||
          [lead.name, lead.academy_name, lead.handle, lead.note, lead.offer].some((text) => text !== null && plain(text).includes(asked)) ||
          (digits.length >= 3 && (lead.phone ?? "").replace(/[^0-9]/g, "").includes(digits))),
    )
    .sort(byNeed);
}

export const atStage = (leads: readonly SalesLead[], stage: LeadFilter["stage"]) =>
  stage === null ? [...leads] : leads.filter((lead) => (stage === "due" ? lead.follow_up_due : lead.stage === stage));

/** A number as the server keeps it, null when it is not one. Empty is allowed: some only show a handle. */
export function cleanPhone(typed: string): string | null {
  const phone = typed.replace(/[\s().-]/g, "");
  return phone === "" || /^\+?[0-9]{6,15}$/.test(phone) ? phone : null;
}

/** The two stages in a history line the server wrote ("NEW → QUALIFIED", "Lead added (NEW)"), or null for any other text. */
export function stagesIn(body: string): { from: SalesStage | null; to: SalesStage } | null {
  const stage = (word: string | undefined) => SALES_STAGES.find((key) => key === word) ?? null;
  const moved = /^([A-Z]+) → ([A-Z]+)$/.exec(body);
  const added = /^Lead (?:added|imported) \(([A-Z]+)\)$/.exec(body);
  const to = stage(moved?.[2] ?? added?.[1]);
  return to === null ? null : { from: moved ? stage(moved[1]) : null, to };
}

/** What someone who books a demo asked about, and what a lead asked about, said in each other's words. */
export const PRODUCT_OF_KIND: Record<SalesKind, DemoRequestProduct> = {
  QURAN: "ACADEMY_MANAGEMENT",
  NURSERY: "ACADEMY_MANAGEMENT",
  COURSES: "COURSE_PLATFORM",
  CUSTOM: "CUSTOM_BUILD",
  UNKNOWN: "UNDECIDED",
};
export const kindOfProduct = (product: string): SalesKind => (product === "COURSE_PLATFORM" ? "COURSES" : product === "CUSTOM_BUILD" ? "CUSTOM" : "UNKNOWN");

/** The moment (Unix seconds) it is `time` on `day` in Cairo, whose clock moves twice a year. */
export function cairoMoment(day: string, time: string): number {
  const wall = Date.parse(`${day}T${time}:00Z`);
  const ahead = (at: number) => {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: OFFICE_TZ, hourCycle: "h23", dateStyle: "short", timeStyle: "medium" }).format(at);
    return Date.parse(`${parts.replace(", ", "T")}Z`) - at;
  };
  // Asked again at the first answer: near the change, the offset of the guess is not the offset of the moment.
  const guess = wall - ahead(wall);
  return (wall - ahead(guess)) / 1000;
}

/** «00:00» to «23:30»: demos start on the half hour. */
export const HALF_HOURS = Array.from({ length: 48 }, (_, i) => `${String(Math.floor(i / 2)).padStart(2, "0")}:${i % 2 === 0 ? "00" : "30"}`);

/** «فتح حساب للعميل»: the new-client form with what the lead already told us. */
export function newClientHref(lead: Pick<SalesLead, "name" | "academy_name" | "phone" | "kind">): string {
  const scope = LEAD_SCOPE[lead.kind];
  const known = { name: lead.academy_name ?? "", owner: lead.name, phone: lead.phone ?? "", for: scope ?? "" };
  return `/admin/clients/new?${new URLSearchParams(Object.entries(known).filter(([, value]) => value !== "")).toString()}`;
}
