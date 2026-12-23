import { apiFetch, type PaymentMethodType } from "@/lib/api";
import type { CertificateFacts, LearnCertificate } from "@/lib/learn-api";

/**
 * The studio's own reads (components/studio). Kept beside `lib/api.ts`, not inside it: that file is
 * the whole product's client, and the studio only adds to it.
 */

export type StudioOverviewDays = 7 | 30;

export interface StudioOverviewDay {
  /** A calendar day on the ACADEMY's clock, `YYYY-MM-DD`. */
  date: string;
  total_minor: number;
  orders: number;
}

export interface StudioOverviewReceipt {
  order_id: string;
  order_number: string;
  buyer_name: string | null;
  method_type: PaymentMethodType | null;
  /** The ORDER's price in its own currency: what approving the receipt books. */
  price_minor: number;
  currency: string;
  item_type: "COURSE" | "PRODUCT";
  item_title: string | null;
  received_at: string | null;
}

export interface StudioOverviewItem {
  item_type: "COURSE" | "PRODUCT";
  id: string;
  title: string;
  cover_url: string | null;
  /** False for one deleted since: its sales still count, but it has no page to open. */
  in_catalogue: boolean;
  /** Paid orders in the period. */
  orders: number;
  revenue_minor: number;
}

/**
 * GET /api/courses/overview: what the studio's home shows about money, for the last 7 or 30 days
 * ending today on the academy's clock.
 *
 * A sale is a PAID order, dated by the day it was confirmed. A refunded order is not a sale.
 * `sales` and `courses` are in the site's currency ONLY; anything sold in another currency is
 * listed apart in `other_currencies` and is never added to the total.
 */
export interface StudioOverview {
  days: StudioOverviewDays;
  timezone: string;
  /** The site's currency: what `sales` and `courses` are in. */
  currency: string;
  from: string;
  to: string;
  sales: {
    total_minor: number;
    orders: number;
    /** One entry per day of the window, oldest first, zero days included. */
    series: StudioOverviewDay[];
    other_currencies: { currency: string; total_minor: number; orders: number }[];
  };
  review: {
    /** Every order waiting for a decision, not only the ones listed. */
    count: number;
    /** The newest few, one row per order. */
    receipts: StudioOverviewReceipt[];
  };
  /** Best sellers of the period, courses and digital products together, best first. */
  courses: StudioOverviewItem[];
}

/** Needs `course_order.read`: without it the server answers 403, and the caller should not ask. */
export function getStudioOverview(days: StudioOverviewDays): Promise<StudioOverview> {
  return apiFetch(`/api/courses/overview?days=${days}`);
}

/**
 * Order messages from the trainer's own WhatsApp number: on or off. Needs `settings.manage` and a
 * plan with WhatsApp.
 */
export function getCourseMessages(): Promise<{ enabled: boolean }> {
  return apiFetch("/api/courses/whatsapp-messages");
}

export function setCourseMessages(enabled: boolean): Promise<{ enabled: boolean }> {
  return apiFetch("/api/courses/whatsapp-messages", { method: "PUT", body: JSON.stringify({ enabled }) });
}

/** What the trainer may write on a certificate; each in Arabic and in English. */
export type CertificateTextField =
  | "title"
  | "presentation"
  | "body"
  | "signer_name"
  | "signer_title"
  | "signer2_name"
  | "signer2_title";

export interface CertificateWords {
  ar: string;
  en: string;
}

export interface CertificatePicture {
  id: string;
  url: string;
}

/** How a certificate looks and who gets one: the site's, or one course's own. */
export interface CertificateChoice {
  enabled: boolean;
  /** A number of the design catalogue (components/certificates/certificate-designs.tsx). */
  design: number;
  /** Null: the site's own colour. */
  color: string | null;
  show_logo: boolean;
  /** Null: the site's own logo. */
  logo: CertificatePicture | null;
  signature: CertificatePicture | null;
  signature2: CertificatePicture | null;
  /** The quiz average it takes, in percent. Null: finishing the course is enough. */
  min_quiz_average: number | null;
  /** Only what the trainer wrote; an empty field prints the ready words. `{course}` is the course's name. */
  text: Record<CertificateTextField, CertificateWords>;
}

/** What a course does about its certificate: the site's, one of its own, or none. */
export type CertificateMode = "SITE" | "OWN" | "OFF";

export interface CertificateCourse {
  id: string;
  title: string;
  status: string;
  mode: CertificateMode;
  settings: CertificateChoice | null;
}

/** What stands in for whatever is left empty. */
export interface CertificateReady {
  name: string;
  color: string;
  logo_url: string | null;
  text: Partial<Record<CertificateTextField, CertificateWords>>;
  /** The page that checks a certificate, for a number nobody has: what the preview's QR code opens. */
  verify_url: string | null;
}

export interface CertificateSettings {
  site: CertificateChoice;
  courses: CertificateCourse[];
  defaults: CertificateReady;
  /** The designs a course may use, by number. */
  designs: number[];
}

/** Needs `course.manage`. */
export function getCertificateSettings(): Promise<CertificateSettings> {
  return apiFetch("/api/courses/certificate-settings");
}

function choiceBody({ logo, signature, signature2, ...choice }: CertificateChoice) {
  return {
    ...choice,
    logo_asset_id: logo?.id ?? null,
    signature_asset_id: signature?.id ?? null,
    signature2_asset_id: signature2?.id ?? null,
  };
}

/** The whole site's choice. */
export function saveCertificateSettings(choice: CertificateChoice): Promise<CertificateSettings> {
  return apiFetch("/api/courses/certificate-settings", { method: "PUT", body: JSON.stringify(choiceBody(choice)) });
}

/** One course: the site's (its own is forgotten), its own, or no certificate. */
export function saveCourseCertificate(
  courseId: string,
  mode: CertificateMode,
  choice: CertificateChoice,
): Promise<CertificateSettings> {
  return apiFetch(`/api/courses/certificate-settings/${courseId}`, {
    method: "PUT",
    body: JSON.stringify(mode === "OWN" ? { ...choiceBody(choice), mode } : { mode }),
  });
}

export type CertificateStatus = "VALID" | "REVOKED";

/** One certificate that was issued, as the trainer's list has it. */
export interface CertificateRow extends CertificateFacts {
  id: string;
  learner_id: string;
  learner_email: string;
  course_id: string;
  status: CertificateStatus;
  /** The day in the trainer's academy, `YYYY-MM-DD`; with the reason, for the trainer alone. */
  revoked_on: string | null;
  revoked_reason: string | null;
  verify_url: string | null;
}

export interface CertificateFilters {
  search?: string;
  course_id?: string;
  status?: CertificateStatus;
  offset?: number;
}

export interface CertificatePage {
  certificates: CertificateRow[];
  /** Every one the filters find; the page holds `limit` of them. */
  total: number;
  limit: number;
  /** What the search and the course leave, by state. */
  counts: { all: number; valid: number; revoked: number };
  /** `open` is false for a deleted course whose certificates are still out there. */
  courses: { id: string; title: string; open: boolean }[];
}

/** A certificate ready to draw, by its id in the list. */
export interface PrintableCertificate extends LearnCertificate {
  id: string;
}

/** Someone who studies the course and has no certificate for it. */
export interface CertificateCandidate {
  id: string;
  full_name: string;
  email: string;
  lessons_done: number;
  lessons_total: number;
}

function certificateQuery(filters: Record<string, string | number | undefined>): string {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  const tail = query.toString();
  return tail === "" ? "" : `?${tail}`;
}

/** Needs `learner.read`, like the learners themselves; everything that changes one, `course.manage`. */
export function listCertificates(filters: CertificateFilters = {}): Promise<CertificatePage> {
  return apiFetch(`/api/courses/certificates${certificateQuery({ ...filters })}`);
}

/** Everything the filters find in one answer, for a file: up to ten thousand. */
export function listAllCertificates(filters: Omit<CertificateFilters, "offset"> = {}): Promise<CertificatePage> {
  return apiFetch(`/api/courses/certificates${certificateQuery({ ...filters, all: 1 })}`);
}

/** Ready to draw, in this order and up to fifty. A revoked one is left out. */
export function printCertificates(ids: string[]): Promise<{ certificates: PrintableCertificate[] }> {
  const query = new URLSearchParams(ids.map((id) => ["ids[]", id]));
  return apiFetch(`/api/courses/certificates/print?${query}`);
}

export function listCertificateCandidates(
  courseId: string,
  search: string,
): Promise<{ learners: CertificateCandidate[] }> {
  return apiFetch(`/api/courses/certificates/candidates${certificateQuery({ course_id: courseId, search })}`);
}

type OneCertificate = Promise<{ certificate: CertificateRow }>;

/** By hand: whatever the learner has finished and whatever the course gives by itself. */
export function issueCertificate(learnerId: string, courseId: string): OneCertificate {
  return apiFetch("/api/courses/certificates", {
    method: "POST",
    body: JSON.stringify({ learner_id: learnerId, course_id: courseId }),
  });
}

/** Another name on the same number. The learner's account keeps its own. */
export function renameCertificate(id: string, learnerName: string): OneCertificate {
  return apiFetch(`/api/courses/certificates/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ learner_name: learnerName }),
  });
}

export function revokeCertificate(id: string, reason: string): OneCertificate {
  return apiFetch(`/api/courses/certificates/${id}/revoke`, { method: "POST", body: JSON.stringify({ reason }) });
}

export function restoreCertificate(id: string): OneCertificate {
  return apiFetch(`/api/courses/certificates/${id}/restore`, { method: "POST" });
}

/** Devices per learner, and the learner's name over the video. Needs `settings.manage`. */
export interface WatchSettings {
  /** Null: no limit. */
  max_devices: number | null;
  name_on_video: boolean;
  /** Limit ("1", "2"...) → how many learners are signed in on more devices than that right now. */
  learners_over: Record<string, number>;
}

export function getWatchSettings(): Promise<WatchSettings> {
  return apiFetch("/api/courses/watch-settings");
}

/** Either one alone. A lower number signs learners who are over it out of their oldest devices. */
export function setWatchSettings(
  change: Partial<Pick<WatchSettings, "max_devices" | "name_on_video">>,
): Promise<WatchSettings> {
  return apiFetch("/api/courses/watch-settings", { method: "PUT", body: JSON.stringify(change) });
}
