// LMS public learner site API client (docs/lms). Separate from lib/api.ts: the learner site is a
// public, per-academy surface authenticated by a Sanctum BEARER token (stored in localStorage),
// with the academy carried in the `X-Academy` header (the subdomain handle). No cookies.

import type { CertificateContent } from "@/lib/api";
import { apiBase } from "@/lib/api-base";

const tokenKey = (academy: string) => `lms_token_${academy}`;

export function getLearnToken(academy: string): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem(tokenKey(academy));
}

export function setLearnToken(academy: string, token: string): void {
  window.localStorage.setItem(tokenKey(academy), token);
}

export function clearLearnToken(academy: string): void {
  window.localStorage.removeItem(tokenKey(academy));
}

/**
 * This browser's own random name, sent with a sign-in so that signing in again from here replaces
 * the last one instead of counting as another device. It says nothing about the person. Undefined
 * where the browser keeps no storage: then every sign-in counts by itself.
 */
function deviceKey(): string | undefined {
  try {
    const kept = window.localStorage.getItem("lms_device");
    if (kept) return kept;
    // Not `randomUUID`: a site opened over plain http does not have it.
    const fresh = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    window.localStorage.setItem("lms_device", fresh);
    return fresh;
  } catch {
    return undefined;
  }
}

/** A session that stopped being one while the page still held it. `code` is the server's reason. */
export interface LearnSessionEnd {
  academy: string;
  code: string | undefined;
}

const sessionListeners = new Set<(end: LearnSessionEnd) => void>();

/** Hear about it once per session, whichever request found out. Returns the way to stop listening. */
export function onLearnSessionEnd(listener: (end: LearnSessionEnd) => void): () => void {
  sessionListeners.add(listener);
  return () => void sessionListeners.delete(listener);
}

/** Drop the token this request was sent with, unless a newer sign-in already replaced it. */
function endSession(academy: string, sent: string | null, error: LearnApiError): void {
  if (error.status !== 401 || sent === null || getLearnToken(academy) !== sent) return;
  clearLearnToken(academy);
  sessionListeners.forEach((listener) => listener({ academy, code: learnErrorCode(error) }));
}

export class LearnApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public body?: unknown,
  ) {
    super(message);
    this.name = "LearnApiError";
  }
}

/** The stable `code` of a refusal (e.g. `course_not_on_sale`), when the API sent one. */
export function learnErrorCode(e: unknown): string | undefined {
  return e instanceof LearnApiError ? (e.body as { code?: string } | null | undefined)?.code : undefined;
}

/**
 * The trainer's plan has lapsed: the site keeps serving the learners it has and refuses anything new
 * (an account, a code, an order, a free join, a booking) with this one code.
 */
export function isSiteLapsed(e: unknown): boolean {
  return learnErrorCode(e) === "site_lapsed";
}

/**
 * The answer's body, when it is JSON. A refusal that never reached the API (the web server turning
 * away an upload that is too big, a gateway's error page) answers with HTML: that must still end
 * as a `LearnApiError` with its status, not as a JSON syntax error nobody can translate.
 */
function parseBody(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/** The API's own sentence. For the error's `message` (logs, the console) and never for the page. */
function serverMessage(body: unknown): string | null {
  const message = (body as { message?: unknown } | null)?.message;
  return typeof message === "string" && message !== "" ? message : null;
}

async function learnFetch<T>(academy: string, path: string, opts: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Accept: "application/json",
    "X-Academy": academy,
    ...((opts.headers as Record<string, string>) ?? {}),
  };
  const token = getLearnToken(academy);
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${apiBase()}/api/learn${path}`, {
    ...opts,
    headers,
    credentials: "same-origin",
  });

  const body = parseBody(await res.text());

  if (!res.ok) {
    const error = new LearnApiError(res.status, serverMessage(body) ?? `Request failed (${res.status})`, body);
    endSession(academy, token, error);
    throw error;
  }
  return body as T;
}

/**
 * Same request, but for a `FormData` body (the transfer-receipt upload). The Content-Type header is
 * deliberately NOT set: the browser has to write it itself so the multipart boundary is correct.
 */
async function learnUpload<T>(academy: string, path: string, form: FormData): Promise<T> {
  const headers: Record<string, string> = { Accept: "application/json", "X-Academy": academy };
  const token = getLearnToken(academy);
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(`${apiBase()}/api/learn${path}`, {
    method: "POST",
    headers,
    body: form,
    credentials: "same-origin",
  });

  const body = parseBody(await res.text());

  if (!res.ok) {
    const error = new LearnApiError(res.status, serverMessage(body) ?? `Upload failed (${res.status})`, body);
    endSession(academy, token, error);
    throw error;
  }
  return body as T;
}

// ── site profile (docs/lms/09) ───────────────────────────────────────────────

/**
 * The per-academy content of the shared site template. Every LMS client renders the SAME sections;
 * this is the only thing that differs between them. Blank strings and empty lists are normal — the
 * template substitutes its own translated copy, which is how a client who never opened the editor
 * still gets a finished, bilingual site.
 */
export interface LearnSiteContent {
  brand: {
    name: string;
    tagline: string;
    logo_url: string;
    /**
     * The compact/square mark and the browser-tab icon. Optional in the TYPE (not in the document)
     * because during a rolling deploy the web can be a version ahead of the API: a missing key must
     * degrade to the full logo, never throw on a page every visitor sees.
     */
    logo_mark_url?: string;
    favicon_url?: string;
    /** `#rrggbb`; drives the whole palette through CSS variables. */
    color: string;
    hero_style: "gradient" | "image" | "plain";
  };
  hero: {
    eyebrow: string;
    title: string;
    subtitle: string;
    image_url: string;
    /** `booking` = the site's first booking form (docs/lms/13); browse when there is none. */
    primary_cta: "browse" | "redeem" | "contact" | "booking";
    /** Overrides the primary button's label; blank ⇒ the template's translated one. */
    cta_label?: string;
    badges: string[];
  };
  stats: { show: boolean; items: { value: string; label: string }[] };
  about: {
    show: boolean;
    heading: string;
    /** The story. `mission` and `approach` are the two blocks only the About page adds on top. */
    body: string;
    image_url: string;
    points: string[];
    mission?: string;
    approach?: string;
  };
  features: {
    show: boolean;
    heading: string;
    subheading: string;
    items: { icon: string; title: string; body: string }[];
  };
  steps: {
    show: boolean;
    heading: string;
    items: { title: string; body: string }[];
  };
  instructors: {
    show: boolean;
    heading: string;
    items: {
      name: string;
      role: string;
      bio: string;
      photo_url: string;
      /** Comma-separated areas of expertise, rendered as chips. */
      expertise?: string;
      link_url?: string;
    }[];
  };
  testimonials: {
    show: boolean;
    heading: string;
    items: {
      name: string;
      role: string;
      quote: string;
      photo_url: string;
      rating: number;
    }[];
  };
  faq: { show: boolean; heading: string; items: { q: string; a: string }[] };
  cta: {
    show: boolean;
    title: string;
    subtitle: string;
    button_label: string;
    button_href: string;
  };
  contact: {
    show: boolean;
    email: string;
    phone: string;
    whatsapp: string;
    address: string;
    /** When someone is there to answer — free text, e.g. "Sat–Thu, 10:00–18:00". */
    hours?: string;
    map_url: string;
    socials: Record<string, string>;
  };
  footer: { note: string; links: { label: string; href: string }[] };
  seo: { title: string; description: string; og_image_url: string };
  pages: { about: boolean; faq: boolean; contact: boolean };
  /**
   * The trust pages (docs/lms/10 §6). Empty strings are the normal state — the template renders its
   * own translated default policy, so a client who never opened the editor still has a refund
   * policy, terms and a privacy page. `business_name` names who the buyer is actually contracting
   * with, because the platform is never the seller of a course.
   */
  legal: {
    show: boolean;
    terms: string;
    refund: string;
    privacy: string;
    business_name: string;
    updated_at: string;
  };
}

/** Live catalogue counters — what the stats band shows when the client wrote no numbers of its own. */
export interface LearnSiteStats {
  courses: number;
  lessons: number;
  learners: number;
  certificates: number;
  /** Published books. Optional: an older API build does not send it. */
  books?: number;
  /** Published blog posts (docs/lms/12) — the header's Blog link turns on this. */
  posts?: number;
}

/**
 * Which doors into a course this client actually has open, across their published catalogue
 * (docs/lms/09 §2). Real rows, computed server-side and delivered with the site document, so the
 * hero's CTAs, the FAQ's answers and the footer render the truth on the FIRST frame — inferring it
 * later from the catalogue fetch would mean a visible CTA swap on every page load.
 */
export interface LearnSiteCommerce {
  /** At least one published free course with lessons in it. */
  free: boolean;
  /** The newest such course — where "start with a free course" goes. */
  free_course: { slug: string; title: string } | null;
  /** A priced course can actually be bought here: checkout on AND a live receiving account. */
  checkout: boolean;
  /** Access codes unlock at least one published course. */
  codes: boolean;
  /** The catalogue contains something that costs money. */
  paid: boolean;
  /**
   * The bookshop (docs/lms/11). Absent from an older API build — a missing block means "this client
   * sells no books", which is what makes the header's Books link safe to render on the first frame
   * instead of flickering in after a catalogue fetch.
   */
  books?: LearnSiteBooks;
  /**
   * Booking forms (docs/lms/13) — "book a consultation", "book a course", named by the client.
   * Oldest first; the first is the site's "main" one wherever the template needs just one. Absent
   * from an older API build, which means "no forms".
   */
  bookings?: LearnSiteBooking[];
  /** False once the trainer ended certificates for every course: the site then promises none. */
  certificates?: boolean;
}

/** One ACTIVE booking form, as the site document advertises it. */
export interface LearnSiteBooking {
  slug: string;
  /** The client's own name for it — the nav label and the button text. */
  title: string;
  description: string | null;
  /** Asks "which course?" — the course page offers it as a way in. */
  ask_course: boolean;
  /** Listed in the header nav. */
  nav: boolean;
  /** Gets a card in the home page's booking band. */
  home: boolean;
}

/** Whether this client sells digital products at all, and on what terms. */
export interface LearnSiteBooks {
  /** At least one published book with a file behind it — the predicate the nav link turns on. */
  any: boolean;
  count: number;
  free: boolean;
  /** The newest free book — where a "start with a free download" CTA goes. */
  free_book: { slug: string; title: string } | null;
  paid: boolean;
  /** A priced book can actually be bought: checkout on AND a live receiving account. */
  checkout: boolean;
  /** At least one free sample chapter exists anywhere in the shop. */
  preview: boolean;
}

export type LearnLook = "new" | "classic";

export interface LearnSite {
  site: LearnSiteContent;
  stats: LearnSiteStats;
  /**
   * LAPSED when the trainer's plan has stopped: learners keep what they have, nothing new starts and
   * `commerce` reads every door closed. Absent from an older API build — treat that as OPEN.
   */
  standing?: "OPEN" | "LAPSED";
  /**
   * Which drawing of the site this client gets: `new` for a course platform (components/learn/new),
   * `classic` for everyone else. Absent from an older API build — treat that as `classic`.
   */
  look?: LearnLook;
  /** Absent from an older API build — treat a missing block as "nothing is switched on". */
  commerce?: LearnSiteCommerce;
  academy: { name: string; subdomain: string | null; url?: string | null };
}

export function learnSite(academy: string): Promise<LearnSite> {
  return learnFetch(academy, "/site");
}

// ── types ────────────────────────────────────────────────────────────────────

export interface LearnCourseCard {
  id: string;
  title: string;
  slug: string;
  subtitle: string | null;
  cover_image_path: string | null;
  lesson_count: number;
  /** Catalogue facts (docs/lms/09). Optional: an older API build sends only `lesson_count`. */
  section_count?: number;
  /** Total runtime of every timed lesson, in seconds. 0 when the course carries no durations. */
  duration_seconds?: number;
  preview_count?: number;
  /** ACTIVE enrolments — real social proof, shown only when there is some. */
  learner_count?: number;
  published_at?: string | null;
  updated_at?: string | null;
  /** One-off unlock price in integer minor units, in the academy's currency. 0 = free. */
  price_minor: number;
  /** The price before the discount, shown crossed out. Null when there is none to show. */
  compare_at_minor?: number | null;
  currency: string;
  is_free: boolean;
  /** How this course may be unlocked (docs/lms/10 §1). Optional: an older API build omits them. */
  checkout_enabled?: boolean;
  code_enabled?: boolean;
  /** The honest Buy-button predicate: priced + checkout on + the client has a live payment method. */
  sells_online?: boolean;
  /**
   * The server's whole answer: can a visitor get this course right now (free, buy or code, and it
   * has a lesson that can be opened — not only a video still processing, or one that failed).
   * `false` = still published, but not on sale. Optional: an older API omits it.
   */
  available?: boolean;
  /** Sales metadata (docs/lms/09 §4) — null until the client fills it in; never invented. */
  level?: LearnCourseLevel | null;
  category?: string | null;
}

export type LearnCourseLevel =
  | "BEGINNER"
  | "INTERMEDIATE"
  | "ADVANCED"
  | "ALL_LEVELS";

export type LearnLessonType = "YOUTUBE" | "TEXT" | "PDF" | "AUDIO" | "VIDEO_UPLOAD" | "QUIZ";

export type LearnMediaStatus = "PENDING" | "UPLOADING" | "PROCESSING" | "READY" | "FAILED";

export interface LearnLesson {
  id: string;
  title: string;
  type: LearnLessonType;
  is_preview: boolean;
  duration_seconds: number | null;
  /** Present only for preview lessons (catalog) or any lesson (enrolled player). */
  youtube_video_id?: string | null;
  body?: string | null;
  attachment_path?: string | null;
  /** VIDEO_UPLOAD / uploaded AUDIO: an upload is attached, and whether it's finished transcoding. */
  has_media?: boolean;
  media_status?: LearnMediaStatus;
  /** Questions attached to the lesson (a QUIZ lesson's, or the optional ones under any other). */
  question_count?: number;
}

export interface LearnSection {
  id: string;
  title: string;
  lessons: LearnLesson[];
}

export interface LearnCourseDetail {
  course: {
    id: string;
    title: string;
    slug: string;
    subtitle: string | null;
    description: string | null;
    cover_image_path: string | null;
    /** The cover at an address that does not expire, for the card a shared link shows. */
    share_image_url?: string | null;
    /** Player payload only: false once the trainer took it off the site, so it has no page there. */
    on_site?: boolean;
    /** Sales-page facts — absent from the player payload, which sells nothing. */
    learner_count?: number;
    published_at?: string | null;
    updated_at?: string | null;
    /** One-off unlock price in integer minor units, in the academy's currency. 0 = free. */
    price_minor: number;
    /** The price before the discount, shown crossed out. Null when there is none to show. */
    compare_at_minor?: number | null;
    currency: string;
    is_free: boolean;
    checkout_enabled?: boolean;
    code_enabled?: boolean;
    sells_online?: boolean;
    available?: boolean;
    /**
     * The ways to pay the academy really has live, by type — what the Buy hint may name. Never
     * account details (those are on the checkout screen, after sign-in). Empty when the course is
     * not sold at checkout; absent from an older API.
     */
    payment_methods?: string[];
    level?: LearnCourseLevel | null;
    category?: string | null;
    /**
     * The sales blocks (docs/lms/09 §4): what you'll be able to do, what you need first, who it is
     * for. Empty lists are the normal state and the page hides those sections entirely.
     */
    outcomes?: string[];
    requirements?: string[];
    audience?: string[];
    /** Finishing it gives a certificate. Sales page only. */
    certificate?: boolean;
  };
  sections: LearnSection[];
}

export interface LearnProfile {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
}

export interface LearnProgress {
  status: "IN_PROGRESS" | "COMPLETED";
  position_seconds: number;
  completed_at: string | null;
}

// ── auth ─────────────────────────────────────────────────────────────────────

export function learnRegister(
  academy: string,
  input: { full_name: string; email: string; password: string; phone?: string },
): Promise<{ token: string; learner: LearnProfile }> {
  return learnFetch(academy, "/auth/register", {
    method: "POST",
    body: JSON.stringify({ ...input, device_key: deviceKey() }),
  });
}

export function learnLogin(
  academy: string,
  input: { email: string; password: string },
): Promise<{ token: string; learner: LearnProfile }> {
  return learnFetch(academy, "/auth/login", {
    method: "POST",
    body: JSON.stringify({ ...input, device_key: deviceKey() }),
  });
}

export function learnMe(
  academy: string,
): Promise<{ learner: LearnProfile; enrolled_course_ids: string[] }> {
  return learnFetch(academy, "/me");
}

export function learnLogout(academy: string): Promise<{ ok: boolean }> {
  return learnFetch(academy, "/auth/logout", { method: "POST" });
}

// ── catalog / redeem / player ──────────────────────────────────────────────────

export function learnCatalog(academy: string): Promise<{ courses: LearnCourseCard[] }> {
  return learnFetch(academy, "/courses");
}

export function learnCourse(academy: string, slug: string): Promise<LearnCourseDetail> {
  return learnFetch(academy, `/courses/${slug}`);
}

/**
 * What redeeming a code did. A code is only used up for something it opens: with nothing open the
 * API refuses (`code_course_unavailable`, see `learnErrorCode`) and the code stays as it was.
 */
export interface LearnRedeemResult {
  ok: boolean;
  /** This learner had already used the code: no second use was counted. */
  already_redeemed: boolean;
  /** They already hold everything the code opens now, so it was NOT used. Optional: an older API omits it. */
  already_enrolled?: boolean;
  /** The courses they can open with it now — newly added, and the ones they already held. */
  courses: { id: string; title: string; slug: string }[];
  /** Courses of the code that are not open yet; the same code opens them later, at no extra use. */
  pending_count?: number;
}

export function learnRedeem(academy: string, code: string): Promise<LearnRedeemResult> {
  return learnFetch(academy, "/redeem", {
    method: "POST",
    body: JSON.stringify({ code }),
  });
}

/** A course this learner can open in the player, whether or not it is still on the site. */
export interface LearnMyCourse {
  id: string;
  title: string;
  slug: string;
  subtitle: string | null;
  cover_image_path: string | null;
  lesson_count: number;
  duration_seconds: number;
  /** False once the trainer took it off the site: it has no sales page, only the player. */
  on_site: boolean;
  enrolled_at: string | null;
  last_studied_at: string | null;
  certificate_issued_at: string | null;
}

/** One of this learner's own codes that still has something for them. */
export interface LearnWaitingCode {
  code: string;
  /** Courses on it that are not open yet. Counted, never named: a draft is not public. */
  pending_count: number;
  /** Courses on it that opened since. Entering the same code again adds them, at no extra use. */
  ready_count: number;
}

/** What the learner's library is made of; the course studied last comes first. */
export function learnMyCourses(
  academy: string,
): Promise<{ courses: LearnMyCourse[]; waiting_codes: LearnWaitingCode[] }> {
  return learnFetch(academy, "/my-courses");
}

/** Self-enroll in a FREE course — no code, just a signed-in learner (the API re-checks the price). */
export function learnEnrollFree(
  academy: string,
  slug: string,
): Promise<{
  ok: boolean;
  already_enrolled: boolean;
  course: { id: string; title: string; slug: string };
}> {
  return learnFetch(academy, `/courses/${slug}/enroll`, { method: "POST" });
}

/** Who is watching, as the server words it for the layer over the video. */
export interface LearnWatching {
  name: string;
  /** Their phone, else their email. */
  contact: string;
}

export function learnPlayer(
  academy: string,
  slug: string,
): Promise<
  LearnCourseDetail & {
    progress: Record<string, LearnProgress>;
    /** Set when the trainer wants the learner's name over the video. */
    name_on_video?: LearnWatching | null;
    certificate: LearnCertificateTerms;
  }
> {
  return learnFetch(academy, `/courses/${slug}/content`);
}

/**
 * Saves a resume point and/or completion for one lesson. Completing the last outstanding lesson
 * finishes the course, which is why a certificate can come back from a progress save.
 */
export function learnSaveProgress(
  academy: string,
  lessonId: string,
  input: { position_seconds?: number; completed?: boolean },
): Promise<{ ok: boolean; certificate: { serial: string } | null }> {
  return learnFetch(academy, `/lessons/${lessonId}/progress`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/**
 * A short-lived signed URL for an uploaded lesson's media (VIDEO_UPLOAD / uploaded AUDIO). `protocol`
 * is `hls` for a transcoded video (play with hls.js) or `progressive` for audio / a v0 MP4 (a plain
 * `<audio>`/`<video>` source).
 */
export function learnPlayback(
  academy: string,
  lessonId: string,
): Promise<{
  url: string;
  kind: "VIDEO" | "AUDIO";
  protocol: "hls" | "progressive";
}> {
  return learnFetch(academy, `/lessons/${lessonId}/playback`);
}

/**
 * The same, for a FREE PREVIEW lesson on the public course page — no sign-in, no enrolment. The API
 * answers only for a preview lesson of the published course `slug`; a refusal carries a `code`
 * (`not_a_preview`, `preview_not_ready`, `preview_failed`, `preview_not_found`, `preview_no_media`)
 * in its body.
 */
export function learnPreviewPlayback(
  academy: string,
  slug: string,
  lessonId: string,
): Promise<{
  url: string;
  kind: "VIDEO" | "AUDIO";
  protocol: "hls" | "progressive";
}> {
  return learnFetch(academy, `/courses/${slug}/lessons/${lessonId}/preview`);
}

// ── quizzes & certificates (docs/lms/04) ───────────────────────────────────────

export type LearnQuestionType =
  | "SINGLE"
  | "MULTIPLE"
  | "TRUE_FALSE"
  | "TEXT"
  | "NUMBER"
  | "MATCH"
  | "ORDER"
  | "BLANKS"
  | "LONG"
  | "FILE";

/** A quiz, or an assignment: the same thing, with a hand-in date and words of its own. */
export type QuizKind = "QUIZ" | "ASSIGNMENT";

export const QUIZ_FILE_KINDS = ["IMAGE", "PDF", "AUDIO"] as const;
export type QuizFileKind = (typeof QUIZ_FILE_KINDS)[number];

/** A file handed in as an answer. It is private: it has no link, only its learner and the staff may fetch it. */
export interface QuizFile {
  id: string;
  name: string;
  kind: QuizFileKind;
  size_bytes: number;
}

/** A picture or a sound shown with a question, or a picture that is an answer. The link lasts hours. */
export interface QuizMedia {
  id: string;
  kind: "IMAGE" | "AUDIO";
  url: string;
}

/** One thing on a question that is not a choice: a side of a pair, or something to put in its place. */
export interface QuizPiece {
  id: string;
  text: string;
}

// NB: no is_correct anywhere below — grading is server-side.
export interface LearnQuizQuestion {
  id: string;
  prompt: string;
  type: LearnQuestionType;
  points: number;
  media: QuizMedia | null;
  /** Empty for a type that is not answered by picking. */
  options: Array<{ id: string; text: string; media: QuizMedia | null }>;
  /** MATCH: each left is given one of the rights, which come in no order. */
  lefts?: QuizPiece[];
  rights?: QuizPiece[];
  /** ORDER: as they are shown, which is never the right order. */
  items?: QuizPiece[];
  /** BLANKS: one for each ___ in the prompt. */
  blanks?: Array<{ id: string }>;
  /** FILE: what it takes, how many, and how big each may be. */
  kinds?: QuizFileKind[];
  max_files?: number;
  max_mb?: number;
}

/**
 * An answer that is not a choice: what was typed (TEXT, NUMBER, LONG), the items in their order (ORDER), or
 * by id what each left was given (MATCH) and each blank was filled with (BLANKS).
 */
export type QuizResponse = string | string[] | Record<string, string>;

/** What a learner answered to one question. */
export interface LearnQuizAnswer {
  selected_option_ids: string[];
  response?: QuizResponse | null;
  /** FILE: what was uploaded. Added and removed one by one, never sent with the answers. */
  files?: QuizFile[];
}

/** A paper that is being written: its questions as they were when it was opened, and what is kept so far. */
export interface LearnQuizAttempt {
  id: string;
  started_at: string;
  /** When it is handed in as it stands; null when it has no time. */
  expires_at: string | null;
  /** The same, counted by the server: a device's own clock may be wrong. */
  seconds_left: number | null;
  questions: LearnQuizQuestion[];
  /** By question id. */
  answers: Record<string, LearnQuizAnswer>;
}

export interface LearnQuizPayload {
  quiz: {
    id: string;
    kind: QuizKind;
    title: string | null;
    pass_mark: number;
    question_count: number;
    /** How long a paper stays open once started. */
    duration_minutes: number | null;
    opens_at: string | null;
    closes_at: string | null;
    /** The trainer wants the questions shown one at a time. */
    one_by_one: boolean;
    /** What keeps them from starting now, tries aside: a paper not marked yet, its dates, or the wait since their last one. */
    blocked: "GRADING" | "NOT_OPEN" | "CLOSED" | "WAIT" | null;
    /** When the wait ends. */
    retry_at: string | null;
    /** Seconds until it opens or the wait ends. */
    starts_in: number | null;
    max_attempts: number | null;
    attempts_used: number;
    /** Null when there is no limit. */
    attempts_left: number | null;
    passed: boolean;
    best_score: number | null;
    /** Whether the server would open a paper now (or go on with the open one). */
    can_start: boolean;
    /** Whether the trainer lets them see the right answers by now. */
    can_review: boolean;
  };
  /** The paper this learner has open, on whichever device they opened it. */
  attempt: LearnQuizAttempt | null;
  /** The papers they handed in, newest first, and whether each has something to open now. */
  attempts: Array<QuizAttemptLine & { can_review: boolean }>;
}

/** One handed-in attempt in a list, for the learner and for the trainer. */
export interface QuizAttemptLine {
  id: string;
  /** Null while its trainer has still to mark it. */
  score: number | null;
  passed: boolean;
  /** Null for a paper that marks itself. */
  grading: "PENDING" | "DONE" | null;
  submitted_at: string | null;
  /** Its time handed it in. */
  timed_out: boolean;
  /** False for one from before papers were kept: it has a score and nothing to open. */
  has_paper: boolean;
}

/** One part of an answer that is not a choice, as it was given and marked. */
export interface QuizPart {
  /** The left side of a pair; null where the part has no name of its own. */
  label: string | null;
  given: string | null;
  /** Everything that would have been right. */
  right: string[];
  correct: boolean;
}

/** One question of a handed-in paper, as it was asked, answered and marked. */
export interface QuizPaperQuestion {
  id: string;
  prompt: string;
  type: LearnQuestionType;
  points: number;
  /** Null, and `is_correct` with it, while a person has still to mark it. */
  points_earned: number | null;
  is_correct: boolean | null;
  /** LONG: what was written. FILE: what was handed in. */
  text: string | null;
  files: QuizFile[];
  /** What the trainer wrote about it. */
  comment: string | null;
  explanation: string | null;
  media: QuizMedia | null;
  /** Empty for a question answered by picking. */
  parts: QuizPart[];
  /** NUMBER: how far from the right number is still right. */
  tolerance: number | null;
  options: Array<{
    id: string;
    text: string;
    media: QuizMedia | null;
    correct: boolean;
    chosen: boolean;
  }>;
}

/** Was anything at all answered to it? */
export const wasAnswered = (q: QuizPaperQuestion): boolean =>
  q.options.some((o) => o.chosen) ||
  q.parts.some((p) => p.given !== null) ||
  q.text !== null ||
  q.files.length > 0;

/** Is it one only a person can mark? */
export const isHandMarked = (q: { type: LearnQuestionType }): boolean =>
  q.type === "LONG" || q.type === "FILE";

/** A handed-in paper with its right answers. */
export interface QuizPaper extends QuizAttemptLine {
  started_at: string;
  pass_mark: number | null;
  /** The learner may not see the right answers: only what the trainer marked is here. */
  answers_hidden: boolean;
  questions: QuizPaperQuestion[];
}

export interface LearnQuizResult {
  attempt_id: string;
  /** Null while the trainer has still to mark it (`grading` is PENDING). */
  score: number | null;
  passed: boolean;
  grading: QuizAttemptLine["grading"];
  /** Its time ended: what had been kept was marked. */
  timed_out: boolean;
  retry_at: string | null;
  attempts_used: number;
  attempts_left: number | null;
  max_attempts: number | null;
  can_start: boolean;
  can_review: boolean;
  certificate: { serial: string } | null;
}

/**
 * One certificate ready to draw: the server has settled its words in both languages, its colour and
 * its pictures. The pictures are links, and become data URIs before anything is drawn
 * (components/certificates/print-images.ts).
 */
export interface CertificatePrint {
  /** A number of the design catalogue (components/certificates/certificate-designs.tsx). */
  design: number;
  content: CertificateContent;
  logo_url: string | null;
  signature_urls: [string | null, string | null];
}

/** What identifies one certificate: all of it is printed on the paper. */
export interface CertificateFacts {
  serial: string;
  learner_name: string;
  course_title: string;
  /** The day in the trainer's academy, `YYYY-MM-DD`. */
  issued_on: string;
}

export interface LearnCertificate extends CertificatePrint, CertificateFacts {
  /** The public page that checks it. Null on a site with no address of its own yet. */
  verify_url: string | null;
}

/** What anyone holding a certificate is told about it. */
export interface CertificateCheck extends CertificateFacts {
  status: "VALID" | "REVOKED";
}

/** What finishing a course gives here: the certificate already earned, or what it takes. */
export interface LearnCertificateTerms {
  /** The certificate that stands. The trainer may have given it before the last lesson. */
  serial: string | null;
  /** The trainer took it back: it is not shown, and finishing the course gives no other. */
  revoked?: boolean;
  /** False: the trainer gives none for this course. */
  offered: boolean;
  /** The quiz average it takes and the learner's own, in percent. Null when none is asked for. */
  min_quiz_average: number | null;
  quiz_average: number | null;
}

export function learnQuiz(academy: string, lessonId: string): Promise<LearnQuizPayload> {
  return learnFetch(academy, `/lessons/${lessonId}/quiz`);
}

/** Opens a paper, or goes on with the one that is open. */
export function learnStartQuiz(
  academy: string,
  lessonId: string,
): Promise<{ attempt: LearnQuizAttempt }> {
  return learnFetch(academy, `/lessons/${lessonId}/quiz/start`, { method: "POST" });
}

export type LearnQuizAnswerInput = { question_id: string } & LearnQuizAnswer;

/** Keeps what has been answered so far. */
export function learnSaveQuizAnswers(
  academy: string,
  lessonId: string,
  attemptId: string,
  answers: LearnQuizAnswerInput[],
): Promise<{ ok: boolean }> {
  return learnFetch(academy, `/lessons/${lessonId}/quiz/answers`, {
    method: "PUT",
    body: JSON.stringify({ attempt_id: attemptId, answers }),
  });
}

export function learnSubmitQuiz(
  academy: string,
  lessonId: string,
  attemptId: string,
  answers: LearnQuizAnswerInput[],
): Promise<LearnQuizResult> {
  return learnFetch(academy, `/lessons/${lessonId}/quiz/submit`, {
    method: "POST",
    body: JSON.stringify({ attempt_id: attemptId, answers }),
  });
}

/** One file more for an answer of the open paper. Multipart, so it goes through `learnUpload`. */
export function learnAddQuizFile(
  academy: string,
  lessonId: string,
  attemptId: string,
  questionId: string,
  file: File,
): Promise<{ file: QuizFile }> {
  const form = new FormData();
  form.append("attempt_id", attemptId);
  form.append("question_id", questionId);
  form.append("file", file);
  return learnUpload(academy, `/lessons/${lessonId}/quiz/files`, form);
}

export function learnRemoveQuizFile(
  academy: string,
  lessonId: string,
  fileId: string,
): Promise<{ ok: boolean }> {
  return learnFetch(academy, `/lessons/${lessonId}/quiz/files/${fileId}`, { method: "DELETE" });
}

/** One of their own files, as an object URL the caller lets go of (lib/use-file-url.ts). */
export async function learnQuizFileUrl(
  academy: string,
  lessonId: string,
  fileId: string,
): Promise<string> {
  const token = getLearnToken(academy);
  const res = await fetch(`${apiBase()}/api/learn/lessons/${lessonId}/quiz/files/${fileId}`, {
    headers: { Accept: "*/*", "X-Academy": academy, ...(token && { Authorization: `Bearer ${token}` }) },
    credentials: "same-origin",
  });
  if (!res.ok) throw new LearnApiError(res.status, `File fetch failed (${res.status})`, null);
  return URL.createObjectURL(await res.blob());
}

/** One of their own handed-in papers, with the right answers. */
export function learnQuizPaper(
  academy: string,
  lessonId: string,
  attemptId: string,
): Promise<{ attempt: QuizPaper }> {
  return learnFetch(academy, `/lessons/${lessonId}/quiz/attempts/${attemptId}`);
}

export function learnCertificate(academy: string, slug: string): Promise<LearnCertificate> {
  return learnFetch(academy, `/courses/${slug}/certificate`);
}

/** Public: checks a certificate by the number printed on it. */
export function learnCheckCertificate(academy: string, serial: string): Promise<CertificateCheck> {
  return learnFetch(academy, `/certificates/${encodeURIComponent(serial)}`);
}

// ── checkout & orders (docs/lms/10) ──────────────────────────────────────────

export type LearnPaymentMethodType = "INSTAPAY" | "VODAFONE_CASH" | "BANK_TRANSFER" | "OTHER";

/**
 * One of the client's receiving accounts, as the checkout screen renders it. Account numbers only
 * ever travel on signed-in requests — the public catalogue never carries them.
 */
export interface LearnPaymentMethod {
  id: string;
  type: LearnPaymentMethodType;
  label: string | null;
  account_name: string | null;
  account_number: string | null;
  bank_name: string | null;
  instructions: string | null;
}

export type LearnOrderStatus =
  | "AWAITING_PAYMENT"
  | "UNDER_REVIEW"
  | "PAID"
  | "REJECTED"
  | "CANCELLED"
  | "REFUNDED";

export interface LearnOrder {
  id: string;
  order_number: string;
  status: LearnOrderStatus;
  /** What is due, after the coupon if there was one. */
  price_minor: number;
  /** What the coupon took off: `list_price_minor` − `discount_minor` = `price_minor`. */
  list_price_minor?: number;
  discount_minor?: number;
  coupon_code?: string | null;
  currency: string;
  channel: "MANUAL" | "GATEWAY";
  payment_method_id: string | null;
  payment_method_type: LearnPaymentMethodType | null;
  /** Shown to the learner verbatim when the client refuses a receipt — never paraphrased. */
  rejection_reason: string | null;
  refund_reason?: string | null;
  submitted_at: string | null;
  confirmed_at: string | null;
  created_at: string | null;
  /**
   * What was bought (docs/lms/11). The `course_*` keys below are filled from whichever catalogue the
   * order points at, so they stay correct for a book; `item_type` is what decides where the "open
   * it" link goes — the player for a course, the download page for a book.
   */
  item_type?: "COURSE" | "PRODUCT";
  item_title?: string | null;
  item_slug?: string | null;
  course_title?: string | null;
  course_slug?: string | null;
  course_cover?: string | null;
}

/** Another of the learner's orders, by number — enough to link to it. */
export interface LearnOrderPointer {
  order_number: string;
  status: LearnOrderStatus;
}

/**
 * The order a refused receipt points to: the API answers `order_replaced` / `item_already_paid`
 * with the number of the order to go to instead.
 */
export function learnReplacingOrder(e: unknown): LearnOrderPointer | null {
  const code = learnErrorCode(e);
  if (code !== "order_replaced" && code !== "item_already_paid") return null;
  const number = (e as LearnApiError).body as { order_number?: unknown } | null | undefined;
  if (typeof number?.order_number !== "string" || number.order_number === "") return null;
  return {
    order_number: number.order_number,
    status: code === "item_already_paid" ? "PAID" : "AWAITING_PAYMENT",
  };
}

export interface LearnOrderReceipt {
  id: string;
  method_type: LearnPaymentMethodType;
  sender_name: string | null;
  sender_reference: string | null;
  amount_minor: number | null;
  paid_at: string | null;
  note: string | null;
  review_status: "PENDING" | "APPROVED" | "REJECTED";
  rejection_reason: string | null;
  created_at: string | null;
}

export interface LearnCheckout {
  /** True when the learner already owns the course — the screen sends them to the player instead. */
  already_enrolled: boolean;
  course: {
    id: string;
    title: string;
    slug: string;
    subtitle: string | null;
    cover_image_path: string | null;
    price_minor: number;
    compare_at_minor?: number | null;
  };
  /** A coupon works on this course today: only then is there a box to type one in. */
  takes_coupon?: boolean;
  currency?: string;
  payment_methods?: LearnPaymentMethod[];
  /**
   * The order they already started, if any — checkout is resumable, never duplicated. A REJECTED
   * order counts: it is waiting for a corrected receipt, and "buy" leads back to it.
   */
  open_order?: LearnOrder | null;
  buyer?: { full_name: string; email: string; phone: string | null };
}

export function learnCheckout(academy: string, slug: string): Promise<LearnCheckout> {
  return learnFetch(academy, `/checkout/${slug}`);
}

export function learnPlaceOrder(
  academy: string,
  slug: string,
  input: { payment_method_id?: string | null; accept_terms: true; coupon_code?: string },
): Promise<{ ok: boolean; order: LearnOrder }> {
  return learnFetch(academy, `/courses/${slug}/orders`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** What a coupon does to one course's price, for this learner, right now. */
export interface LearnCouponQuote {
  /** As the trainer wrote it. */
  code: string;
  list_price_minor: number;
  discount_minor: number;
  /** 0 when the coupon covers the whole price: there is nothing to pay. */
  total_minor: number;
}

/** Asks only: the coupon is taken when the order is placed. */
export function learnCouponQuote(
  academy: string,
  slug: string,
  couponCode: string,
): Promise<{ coupon: LearnCouponQuote }> {
  return learnFetch(academy, `/checkout/${slug}/coupon`, {
    method: "POST",
    body: JSON.stringify({ coupon_code: couponCode }),
  });
}

export function learnOrders(academy: string): Promise<{ orders: LearnOrder[] }> {
  return learnFetch(academy, "/orders");
}

export function learnOrder(
  academy: string,
  number: string,
): Promise<{
  order: LearnOrder;
  course: LearnCheckout["course"] | null;
  /** The same row as `course`, plus which catalogue it came from. */
  item?: (LearnCheckout["course"] & { item_type: "COURSE" | "PRODUCT" }) | null;
  /**
   * Whether the item is open for this learner right now, whatever the order's status says: a paid
   * order whose access the office took away is false, a refund that kept access is true. Optional
   * because during a rolling deploy the web can be a version ahead of the API.
   */
  has_access?: boolean;
  receipts: LearnOrderReceipt[];
  payment_methods: LearnPaymentMethod[];
  /**
   * The order to use instead of this one, when another order for the same item has overtaken it:
   * a PAID one (nothing is left to pay) or a newer open one. Null for an order that stands alone.
   */
  continue_with?: LearnOrderPointer | null;
}> {
  return learnFetch(academy, `/orders/${number}`);
}

export function learnChooseMethod(
  academy: string,
  number: string,
  paymentMethodId: string,
): Promise<{ ok: boolean; order: LearnOrder }> {
  return learnFetch(academy, `/orders/${number}/method`, {
    method: "POST",
    body: JSON.stringify({ payment_method_id: paymentMethodId }),
  });
}

/** Upload the transfer proof. Multipart, so it goes through `learnUpload`, not `learnFetch`. */
export function learnUploadReceipt(
  academy: string,
  number: string,
  input: {
    receipt: File;
    payment_method_id?: string | null;
    sender_name?: string;
    sender_reference?: string;
    amount_minor?: number | null;
    paid_at?: string;
    note?: string;
  },
): Promise<{ ok: boolean; order: LearnOrder }> {
  const form = new FormData();
  form.append("receipt", input.receipt);
  if (input.payment_method_id) form.append("payment_method_id", input.payment_method_id);
  if (input.sender_name) form.append("sender_name", input.sender_name);
  if (input.sender_reference) form.append("sender_reference", input.sender_reference);
  if (input.amount_minor != null) form.append("amount_minor", String(input.amount_minor));
  if (input.paid_at) form.append("paid_at", input.paid_at);
  if (input.note) form.append("note", input.note);

  return learnUpload(academy, `/orders/${number}/receipt`, form);
}

export function learnCancelOrder(academy: string, number: string): Promise<{ ok: boolean }> {
  return learnFetch(academy, `/orders/${number}/cancel`, { method: "POST" });
}

// ── the blog (docs/lms/12) ───────────────────────────────────────────────────
// Public and read-only. The pages fetch it on the SERVER (lib/learn-server.ts) so every article has
// a real title, description and OG image; these browser twins exist for client-side paging.

export interface LearnPostCard {
  id: string;
  title: string;
  slug: string;
  cover_image_path: string | null;
  /** The author's summary, else the opening of the body. */
  summary: string | null;
  author_name: string | null;
  reading_minutes: number;
  published_at: string | null;
  updated_at: string | null;
}

export interface LearnPostPage {
  posts: LearnPostCard[];
  meta: { page: number; per_page: number; total: number; last_page: number };
}

export interface LearnPostDetail {
  /** `content_html` is sanitized by the API and safe to render as-is. */
  post: LearnPostCard & { content_html: string };
  more: LearnPostCard[];
}

export function learnPosts(academy: string, page = 1): Promise<LearnPostPage> {
  return learnFetch(academy, `/posts?page=${page}`);
}

export function learnPost(academy: string, slug: string): Promise<LearnPostDetail> {
  return learnFetch(academy, `/posts/${slug}`);
}

// ── the bookshop (docs/lms/11) ───────────────────────────────────────────────
// Books and PDFs sold alongside the courses. The catalogue and the sales page are PUBLIC — and so
// is the free sample, deliberately: asking someone to register before they can read a sample
// chapter is the friction that loses the sale. Paid files are only ever reachable through
// `learnProductAccess`, which needs a signed-in learner holding an ACTIVE entitlement.

export interface LearnProductCard {
  id: string;
  title: string;
  slug: string;
  cover_image_path: string | null;
  file_count: number | null;
  /** How many free samples this book offers — 0 hides the "read a sample" affordance. */
  preview_count: number | null;
  owner_count: number | null;
  price_minor: number;
  /** The price before the discount, shown crossed out. Null when there is none to show. */
  compare_at_minor?: number | null;
  currency: string;
  is_free: boolean;
  checkout_enabled: boolean;
  /** The honest Buy-button predicate: priced + checkout on + a live receiving account. */
  sells_online: boolean;
  /**
   * Someone who does not own it can take it now (claim it free, or buy it). False on a lapsed site.
   * Absent from an older API build — then go by `is_free` / `sells_online`.
   */
  available?: boolean;
  published_at: string | null;
  updated_at: string | null;
}

/**
 * One file in the bundle. `url` is null for every paid file on the public sales page — the visitor
 * can see WHAT they would get (the title, the format, the page count) but reach only the sample.
 */
export interface LearnProductFile {
  id: string;
  title: string;
  format: string | null;
  size_bytes: number | null;
  is_preview: boolean;
  url: string | null;
}

export interface LearnProductDetail {
  product: LearnProductCard & {
    description: string | null;
    /** The cover at an address that does not expire, for the card a shared link shows. */
    share_image_url?: string | null;
    owner_count: number;
  };
  files: LearnProductFile[];
}

export function learnProducts(
  academy: string,
): Promise<{ products: LearnProductCard[] }> {
  return learnFetch(academy, "/products");
}

export function learnProduct(
  academy: string,
  slug: string,
): Promise<LearnProductDetail> {
  return learnFetch(academy, `/products/${slug}`);
}

/** A signed URL for one free sample. Public — no token required. */
export function learnProductPreview(
  academy: string,
  slug: string,
  fileId: string,
): Promise<{ id: string; title: string; format: string | null; url: string | null }> {
  return learnFetch(academy, `/products/${slug}/preview/${fileId}`);
}

/**
 * The owner's download links. Answers `owned: false` rather than 403 for someone who has not bought
 * it — the sales page calls this to choose between "Download" and "Buy", and an error there would
 * make the normal case look broken.
 */
export function learnProductAccess(
  academy: string,
  slug: string,
): Promise<{ owned: boolean; files: LearnProductFile[] }> {
  return learnFetch(academy, `/products/${slug}/access`);
}

/** Everything this learner owns. */
export function learnLibrary(academy: string): Promise<{
  products: (LearnProductCard & {
    granted_at: string | null;
    download_count: number;
  })[];
}> {
  return learnFetch(academy, "/library");
}

/** Take a FREE book: one click, no order, no code. Idempotent. */
export function learnClaimProduct(
  academy: string,
  slug: string,
): Promise<{ ok: boolean; slug: string }> {
  return learnFetch(academy, `/products/${slug}/claim`, { method: "POST" });
}

export function learnBookCheckout(
  academy: string,
  slug: string,
): Promise<Omit<LearnCheckout, "already_enrolled" | "course"> & {
  already_owned: boolean;
  product: LearnCheckout["course"] & { item_type: "PRODUCT" };
}> {
  return learnFetch(academy, `/checkout/book/${slug}`);
}

export function learnPlaceBookOrder(
  academy: string,
  slug: string,
  input: { payment_method_id?: string | null; accept_terms: true },
): Promise<{ ok: boolean; order: LearnOrder }> {
  return learnFetch(academy, `/products/${slug}/orders`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

// ── learner notifications (docs/lms/10 §5) ───────────────────────────────────

export interface LearnNotification {
  id: string;
  type:
    | "RECEIPT_RECEIVED"
    | "ORDER_APPROVED"
    | "ORDER_REJECTED"
    | "ORDER_REFUNDED"
    | (string & {});
  title: string;
  body: string | null;
  data: {
    order_number?: string;
    course_title?: string;
    course_slug?: string;
    reason?: string | null;
  };
  read_at: string | null;
  created_at: string | null;
}

export function learnNotifications(
  academy: string,
): Promise<{ notifications: LearnNotification[]; unread: number }> {
  return learnFetch(academy, "/notifications");
}

/**
 * Fired on `window` once the learner's notices have been marked read (the "My orders" page does it),
 * so the count in the header clears without waiting for a reload.
 */
export const LEARN_NOTIFICATIONS_READ_EVENT = "learn:notifications-read";

export function learnMarkNotificationsRead(academy: string): Promise<{ ok: boolean }> {
  return learnFetch(academy, "/notifications/read", { method: "POST" });
}

// ── password reset (docs/lms/10 §2) ──────────────────────────────────────────

/**
 * Always resolves for a well-formed address, whether or not it belongs to a learner: the API answers
 * 202 either way so a public course site cannot be used to test who its customers are.
 */
export function learnForgotPassword(
  academy: string,
  email: string,
): Promise<{ ok: boolean; channel?: "EMAIL" | "WHATSAPP" }> {
  return learnFetch(academy, "/auth/forgot-password", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

export function learnResetPassword(
  academy: string,
  input: { token: string; password: string; password_confirmation: string },
): Promise<{ ok: boolean }> {
  return learnFetch(academy, "/auth/reset-password", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

// ── booking forms (docs/lms/13) ──────────────────────────────────────────────
// Public and anonymous — a sign-up wall in front of "call me back" loses the lead. A signed-in
// learner's token rides along anyway (learnFetch adds it) so staff can see who asked.

export interface LearnBookingForm {
  slug: string;
  title: string;
  description: string | null;
  submit_label: string | null;
  success_message: string | null;
  ask_email: boolean;
  ask_course: boolean;
  ask_date: boolean;
  ask_message: boolean;
  choice_label: string | null;
  /** Non-empty ⇒ the visitor must pick one. */
  choices: string[];
}

export interface LearnBookingInput {
  full_name: string;
  phone: string;
  email?: string | null;
  course_id?: string | null;
  choice?: string | null;
  /** "YYYY-MM-DD" / "HH:MM", the visitor's wall-clock wish. */
  preferred_date?: string | null;
  preferred_time?: string | null;
  message?: string | null;
  /** The honeypot — always sent empty by a real browser. */
  website?: string;
}

export function learnBookingForm(
  academy: string,
  slug: string,
): Promise<{ form: LearnBookingForm; courses: { id: string; title: string; slug: string }[] }> {
  return learnFetch(academy, `/bookings/${encodeURIComponent(slug)}`);
}

export function learnSubmitBooking(
  academy: string,
  slug: string,
  input: LearnBookingInput,
): Promise<{ ok: boolean }> {
  return learnFetch(academy, `/bookings/${encodeURIComponent(slug)}`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}
