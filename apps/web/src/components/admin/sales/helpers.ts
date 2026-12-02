import type { SalesKind, SalesTrial, SalesTrialKind } from "@/lib/sales-api";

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
