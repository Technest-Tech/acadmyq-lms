import type {
  HealthResponse,
  InvoiceGrouping,
  ReportFieldType,
  SessionStatus,
} from "@academiq/contracts";
// The LMS public site's content shape is defined once, next to the client that reads it on the site
// itself (docs/lms/09); the staff editor here writes exactly the same document.
import { apiBase } from "@/lib/api-base";
import type {
  LearnQuestionType,
  LearnSiteContent,
  QuizAttemptLine,
  QuizFileKind,
  QuizKind,
  QuizMedia,
  QuizPaper,
} from "@/lib/learn-api";

/**
 * Typed HTTP client for the Laravel JSON API.
 *
 * Auth strategy is decided in Sprint 0 and pinned via NEXT_PUBLIC_AUTH_MODE so
 * the contract does not change in Sprint 2:
 *  - "cookie" (default): Sanctum SPA cookie auth — requires a shared registrable
 *    parent domain (app.academiq.com + api.academiq.com). Sends credentials and,
 *    for writes, primes + echoes the XSRF-TOKEN (Sprint 2 §2, §11).
 *  - "token": Sanctum bearer-token fallback when a shared parent domain is not
 *    available — attaches an Authorization header.
 *
 * No business logic lives here; this is a transport wrapper only.
 */
// Resolved per call, not once: with a port-only NEXT_PUBLIC_API_URL the origin follows the page
// host, which is what lets a client subdomain talk to a same-site API (see lib/api-base).
const AUTH_MODE: "cookie" | "token" =
  process.env.NEXT_PUBLIC_AUTH_MODE === "token" ? "token" : "cookie";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/** Fired on `window` when an API call answers 401 — the AuthProvider drops the session on it. */
export const SESSION_EXPIRED_EVENT = "academiq:session-expired";

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly body?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** Sprint 2 replaces this with the real Sanctum token source (token mode only). */
function getAuthToken(): string | null {
  if (typeof window === "undefined") return null;
  return window.localStorage.getItem("auth_token");
}

function readCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]!) : null;
}

/**
 * Sanctum SPA writes must carry the XSRF-TOKEN cookie back as an X-XSRF-TOKEN
 * header. Prime the cookie (GET /sanctum/csrf-cookie) if it isn't present, or
 * when `force` is set — used to recover from a stale token (419) by fetching a
 * fresh one bound to the current session.
 */
async function ensureCsrfCookie(force = false): Promise<void> {
  if (AUTH_MODE !== "cookie") return;
  if (!force && readCookie("XSRF-TOKEN")) return;
  await fetch(`${apiBase()}/sanctum/csrf-cookie`, { credentials: "include" });
}

export async function apiFetch<T>(
  path: string,
  init: RequestInit = {},
): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const isCookieWrite = AUTH_MODE === "cookie" && MUTATING.has(method);

  async function send(forceCsrf = false): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set("Accept", "application/json");
    // FormData sets its own multipart Content-Type (with the boundary) — overriding it here would
    // make the body unparseable server-side, so JSON is the default for everything else only.
    if (init.body !== undefined && !(init.body instanceof FormData)) {
      headers.set("Content-Type", "application/json");
    }

    if (AUTH_MODE === "token") {
      const token = getAuthToken();
      if (token) headers.set("Authorization", `Bearer ${token}`);
    } else if (isCookieWrite) {
      await ensureCsrfCookie(forceCsrf);
      const xsrf = readCookie("XSRF-TOKEN");
      if (xsrf) headers.set("X-XSRF-TOKEN", xsrf);
    }

    return fetch(`${apiBase()}${path}`, {
      ...init,
      method,
      headers,
      // Cookie mode needs credentials for the Sanctum session cookie + CSRF.
      credentials: AUTH_MODE === "cookie" ? "include" : "same-origin",
    });
  }

  let response = await send();

  // 419 = CSRF token mismatch. A token can go stale (e.g. the session was reset
  // server-side); re-prime the cookie and retry the write once before failing.
  if (response.status === 419 && isCookieWrite) {
    response = await send(true);
  }

  // 401 on anything but the sign-in itself means the session is gone (it idles out after
  // SESSION_LIFETIME). /auth/me is read once per shell mount, so without this the panel keeps
  // rendering and every widget fails on its own with "Unauthenticated." — tell the AuthProvider.
  if (
    response.status === 401 &&
    path !== "/api/auth/login" &&
    typeof window !== "undefined"
  ) {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }

  if (!response.ok) {
    let body: unknown;
    try {
      body = await response.json();
    } catch {
      body = undefined;
    }
    const message =
      (body as { message?: string } | undefined)?.message ??
      `Request to ${path} failed`;
    throw new ApiError(response.status, message, body);
  }

  if (response.status === 204) return undefined as T;
  const text = await response.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

export function getHealth(): Promise<HealthResponse> {
  return apiFetch<HealthResponse>("/api/health");
}

// ── Auth surface (Sprint 2 §8) ───────────────────────────────────────────────

/** The platform's built-in roles. */
export type SystemRole =
  | "SUPER_ADMIN"
  | "ACADEMY_OWNER"
  | "MANAGER"
  | "SUPERVISOR"
  | "ACCOUNTANT"
  | "CUSTOMER_SERVICE"
  | "TEACHER"
  | "STAFF";

/**
 * A role code as the API reports it: a system role, or an academy-built custom role (an opaque
 * `CR_…` token — its human name travels separately, see `Session.roleName`). The `string & {}`
 * keeps the literal suggestions while admitting custom codes.
 */
export type AppRole = SystemRole | (string & {});

export interface SessionUser {
  id: string;
  fullName: string;
  email: string;
}

export interface Session {
  user: SessionUser;
  role: AppRole;
  /** A custom role's display name; null for system roles (whose labels the web owns). */
  roleName?: string | null;
  academyId: string | null;
  permissions: string[];
  locale: "ar" | "en";
  /**
   * The academy's resolved plan capabilities, delivered with the session so the shell can gate the
   * nav without a second round-trip. `null` = no academy scope (a platform Super Admin has no plan)
   * — distinct from `[]`, an academy whose plan grants nothing. For limits/usage/add-ons, the
   * fuller `getEntitlements()` payload is still the source.
   */
  capabilities: string[] | null;
  /**
   * WHO the panel belongs to — the academy's name and logo, for the shell's own chrome. Ships with
   * the session for the same reason `capabilities` does: the sidebar paints before anything else.
   * `null` for a platform Super Admin, who has no academy — the chrome then keeps the platform's
   * own identity.
   */
  academy: SessionAcademy | null;
  /** The server's time when it answered, to catch a device clock set by hand. */
  serverTime?: string;
}

export interface SessionAcademy {
  name: string;
  /** The brand name when the client set one, else the academy name. Never empty. */
  displayName: string;
  logoUrl: string | null;
  /** The defaults every new-person form opens on: ISO-2 country (dial code follows) and currency. */
  country?: string | null;
  defaultCurrency?: string;
  /** The academy's clock: every lesson time is shown and typed on it (lib/academy-clock). */
  timezone?: string;
  /**
   * The academy's public address (custom domain → `<handle>.<root>` → platform). Links we hand to
   * payers are built on it — see `useInvoiceUrl`.
   */
  publicOrigin?: string;
  /**
   * Which kind of school this is (the API's App\Support\AcademyProfile): the one-to-one Quran
   * academy the system grew up with, or a learning centre (English courses, curriculum centres)
   * that teaches groups. The shell shapes its sidebar, dashboard and wording on it; every
   * behaviour still keys on the feature switch that owns it (`centre`, `accounting`, `groups`).
   * Absent on an older session ⇒ QURAN.
   */
  profile?: AcademyKind;
  /** What the classification is called (lib/levels.ts `levelWord`); absent on an older session ⇒ LEVEL. */
  levelLabel?: "LEVEL" | "GRADE" | "YEAR";
  /** Does it keep a levels list (a centre always; anyone else once switched on in Settings)? Read through `useLevelsOn`. */
  levelsEnabled?: boolean;
  /** Does it teach online (the setting, else worked out); read through `useOnlineLessons`. */
  onlineLessons?: boolean;
  /** Settings → Controls: a teacher writes the lesson report before recording attendance (API-enforced). */
  teacherReportRequired?: boolean;
  /**
   * Settings → سياسة الحصص: what an absence or a cancellation costs the student and pays the
   * teacher, or null while the academy has no policy; read through `useLessonPolicy`.
   */
  lessonPolicy?: LessonPolicyRules | null;
}

/** The outcomes an academy's lesson policy answers for (API: App\Domain\LessonPolicy). */
export type LessonPolicyOutcome =
  | "ABSENT_UNEXCUSED"
  | "ABSENT_EXCUSED"
  | "CANCELLED_BY_STUDENT"
  | "CANCELLED_BY_TEACHER";

/** One row of the policy: is the lesson counted on the student, and how much of it the teacher is paid. */
export interface LessonPolicyRule {
  student: boolean;
  teacher: 0 | 25 | 50 | 100;
}

export type LessonPolicyRules = Record<LessonPolicyOutcome, LessonPolicyRule>;

export type AcademyKind = "QURAN" | "CENTRE";

export interface LoginResult {
  role: AppRole;
  academyId: string | null;
}

/**
 * POST /api/auth/login — email/password → established Sanctum session.
 *
 * `subdomain` is the client handle the sign-in came through (`<handle>.<root>`). Sent only from a
 * client's own door, where the API binds the attempt to that client's people; the platform login
 * omits it.
 */
export function login(
  email: string,
  password: string,
  subdomain?: string | null,
): Promise<LoginResult> {
  return apiFetch<LoginResult>("/api/auth/login", {
    method: "POST",
    body: JSON.stringify(
      subdomain ? { email, password, subdomain } : { email, password },
    ),
  });
}

/** POST /api/auth/logout — invalidate the session. */
export function logout(): Promise<{ ok: boolean }> {
  return apiFetch<{ ok: boolean }>("/api/auth/logout", { method: "POST" });
}

/** GET /api/auth/me — the resolved identity, role, academy, permissions, locale. */
export function getMe(): Promise<Session> {
  return apiFetch<Session>("/api/auth/me");
}

/** PATCH /api/auth/locale — persist the user's language; returns layout direction. */
export function setLocale(
  locale: "ar" | "en",
): Promise<{ locale: "ar" | "en"; dir: "rtl" | "ltr" }> {
  return apiFetch("/api/auth/locale", {
    method: "PATCH",
    body: JSON.stringify({ locale }),
  });
}

/**
 * POST /api/auth/forgot-password — email a reset link. Always resolves (202), whatever the email:
 * the form must never confirm whether an address has an account.
 */
export function forgotPassword(email: string): Promise<{ ok: boolean }> {
  return apiFetch("/api/auth/forgot-password", {
    method: "POST",
    body: JSON.stringify({ email }),
  });
}

/** POST /api/auth/reset-password — consume a reset link's token and set a new password. */
export function resetPassword(input: {
  email: string;
  token: string;
  password: string;
}): Promise<{ ok: boolean }> {
  return apiFetch("/api/auth/reset-password", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** POST /api/auth/password — the signed-in user changes their own password. */
export function changePassword(input: {
  current_password: string;
  password: string;
}): Promise<{ ok: boolean }> {
  return apiFetch("/api/auth/password", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** POST /api/admin/academies/exit — Super Admin returns to the platform view. */
export function exitAcademy(): Promise<{ ok: boolean }> {
  return apiFetch("/api/admin/academies/exit", { method: "POST" });
}

/** POST /api/admin/academies/{id}/enter — Super Admin enters an academy's context. */
export function enterAcademy(
  academyId: string,
): Promise<{ enteredAcademyId: string }> {
  return apiFetch(`/api/admin/academies/${academyId}/enter`, {
    method: "POST",
  });
}

// ── Academy management surface (Sprint 3 §7) ─────────────────────────────────

export interface AcademyType {
  id: string;
  code: string;
  name: string;
  description: string | null;
  reportFieldTemplate: ReportFieldTemplateItem[];
}

export interface ReportFieldTemplateItem {
  key: string;
  label_ar: string;
  label_en: string;
  field_type: ReportFieldType;
  options: string[] | null;
  is_required: boolean;
}

/** A persisted, per-academy report-field definition. */
export interface ReportField {
  id: string;
  academy_id: string;
  key: string;
  label_ar: string;
  label_en: string;
  field_type: ReportFieldType;
  options: string[] | null;
  sort_order: number;
  is_required: boolean;
  is_active: boolean;
  /** The heading the field sits under on a structured lesson report ("التقييم"). */
  section?: string | null;
  /** A NUMBER with a max is a score "out of" it (9 / 10). */
  max_value?: number | null;
}

export interface Plan {
  id: string;
  code: string;
  name: string;
  price_minor: number;
  currency: string;
  /** The sellable module this plan belongs to (R1, plans.module). */
  module?: ModuleCode;
  is_active: boolean;
}

/** The wizard payload for creating a client + seeding fields + first owner. */
export interface CreateAcademyInput {
  name: string;
  academy_type_id: string;
  /** Which of the four client types this is (05 §2); defaults to MANAGEMENT server-side. */
  client_type?: ClientType;
  /** Extra modules to provision beyond the type's own, each at its own price. */
  modules?: {
    module: ModuleCode;
    price_minor?: number;
    billing_interval?: "MONTHLY" | "YEARLY";
  }[];
  default_currency: string;
  timezone: string;
  invoice_grouping?: InvoiceGrouping;
  billing_day?: number;
  status?: "ACTIVE" | "TRIAL";
  brand_display_name?: string | null;
  brand_logo_url?: string | null;
  subdomain?: string | null;
  /** The first owner's login credentials, set directly at creation. */
  email: string;
  password: string;
  /** Who to call: the owner's name and phone (the name otherwise defaults from the email). */
  owner_name?: string | null;
  owner_phone?: string | null;
  /** A trial's own length; without it the platform default applies. */
  trial_days?: number;
  /** Opt-in management features on from day one (e.g. `modern_look`). */
  enable_features?: string[];
}

export function getAcademyTypes(): Promise<{ academyTypes: AcademyType[] }> {
  return apiFetch("/api/admin/academy-types");
}

export function getAcademy(
  id: string,
): Promise<{ academy: Record<string, unknown> }> {
  return apiFetch(`/api/admin/academies/${id}`);
}

export function createAcademy(
  input: CreateAcademyInput,
): Promise<{ academyId: string; ownerId: string; reportFields: number }> {
  return apiFetch("/api/admin/academies", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateAcademy(
  id: string,
  patch: Partial<CreateAcademyInput>,
): Promise<{ ok: boolean; changed: string[]; warning: string | null }> {
  return apiFetch(`/api/admin/academies/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

/**
 * POST /api/admin/academies/{id}/logo — upload the client's logo (≤ 2 MB png/jpg/webp). The API
 * stores the file and writes `brand_logo_url`, the one column their sign-in page, their subdomain
 * and their learner site all read, so the new logo shows up everywhere without a second save.
 */
export function uploadAcademyLogo(
  id: string,
  file: File,
): Promise<{ ok: boolean; brand_logo_url: string }> {
  const body = new FormData();
  body.append("logo", file);
  return apiFetch(`/api/admin/academies/${id}/logo`, { method: "POST", body });
}

/** DELETE /api/admin/academies/{id}/logo — clear it; the surfaces fall back to the client's name. */
export function deleteAcademyLogo(
  id: string,
): Promise<{ ok: boolean; brand_logo_url: null }> {
  return apiFetch(`/api/admin/academies/${id}/logo`, { method: "DELETE" });
}

export function suspendAcademy(
  id: string,
  reason?: string,
): Promise<{ ok: boolean; status: string }> {
  return apiFetch(`/api/admin/academies/${id}/suspend`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

export function reactivateAcademy(
  id: string,
): Promise<{ ok: boolean; status: string }> {
  return apiFetch(`/api/admin/academies/${id}/reactivate`, { method: "POST" });
}

// ── Platform↔Academy subscription billing (Super Admin) ──────────────────────

/** The academy's SaaS subscription lifecycle + snapshot total cost. */
export interface AcademySubscription {
  id: string;
  academy_id: string;
  plan_id: string | null;
  status: "ACTIVE" | "PAUSED" | "ENDED";
  is_trial: boolean;
  trial_start: string | null;
  trial_end: string | null;
  activated_at: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  billing_interval: "MONTHLY" | "YEARLY";
  base_price_minor: number;
  addons_price_minor: number;
  total_cost_minor: number;
  currency: string;
}

export interface SubscriptionAddOnLine {
  code: string;
  name: string;
  price_minor: number;
  currency: string;
}

export interface AcademySubscriptionView {
  subscription: AcademySubscription;
  plan: {
    code: string;
    name: string;
    price_minor: number;
    currency: string;
  } | null;
  addOns: SubscriptionAddOnLine[];
}

export function getAcademySubscription(
  academyId: string,
): Promise<AcademySubscriptionView> {
  return apiFetch(`/api/admin/academies/${academyId}/subscription`);
}

export function updateAcademySubscription(
  academyId: string,
  patch: {
    billing_interval?: "MONTHLY" | "YEARLY";
    activated_at?: string | null;
    current_period_start?: string | null;
    current_period_end?: string | null;
  },
): Promise<{ subscription: AcademySubscription }> {
  return apiFetch(`/api/admin/academies/${academyId}/subscription`, {
    method: "PUT",
    body: JSON.stringify(patch),
  });
}

export function extendAcademyTrial(
  academyId: string,
  days: number,
): Promise<{ subscription: AcademySubscription }> {
  return apiFetch(
    `/api/admin/academies/${academyId}/subscription/trial/extend`,
    { method: "POST", body: JSON.stringify({ days }) },
  );
}

export function activateAcademySubscription(
  academyId: string,
): Promise<{ subscription: AcademySubscription }> {
  return apiFetch(`/api/admin/academies/${academyId}/subscription/activate`, {
    method: "POST",
  });
}

/** The caller's OWN academy subscription (owner dashboard widget). */
export function getMySubscription(): Promise<{
  subscription: AcademySubscription | null;
  /** What the academy owes the platform (owner only): due now, next date, its pay link. */
  account?: {
    pay_token: string | null;
    dues: Array<{
      id: string;
      title: string;
      due_on: string;
      remaining_minor: number;
      currency: string;
      overdue: boolean;
    }>;
    due_now: Array<{ currency: string; amount_minor: number }>;
    next_due_on: string | null;
    overdue: boolean;
    pending_proof: boolean;
  } | null;
}> {
  return apiFetch("/api/my-subscription");
}

// ── Client-first Super Admin surface (docs/superadmin-modules/05-MODULES-NOT-PACKAGES) ──────
// A client is one of four TYPES and holds the MODULES that type allows, each with its own price,
// trial clock and lifecycle. A module grants every feature it owns; the client profile is where a
// single feature gets switched off. These endpoints are THE one writer for all of it.

export type ClientType = "MANAGEMENT" | "VIDEO" | "WHATSAPP" | "LMS";

export const CLIENT_TYPES: readonly ClientType[] = [
  "MANAGEMENT",
  "VIDEO",
  "WHATSAPP",
  "LMS",
];

export type ModuleCode = "MANAGEMENT" | "VIDEO" | "WHATSAPP" | "LMS";

export const MODULE_CODES: readonly ModuleCode[] = [
  "MANAGEMENT",
  "VIDEO",
  "WHATSAPP",
  "LMS",
];

/** Which modules each client type may hold — mirrors FeatureCatalog::CLIENT_TYPE_MODULES. */
export const CLIENT_TYPE_MODULES: Record<ClientType, ModuleCode[]> = {
  MANAGEMENT: ["MANAGEMENT", "VIDEO", "WHATSAPP"],
  VIDEO: ["VIDEO"],
  WHATSAPP: ["WHATSAPP"],
  LMS: ["LMS", "WHATSAPP"],
};

/** One module's live subscription as returned by the client endpoints. */
export interface ModuleSubscription {
  id: string;
  module: ModuleCode;
  status: "ACTIVE" | "PAUSED" | "ENDED";
  is_trial: boolean;
  trial_start: string | null;
  trial_end: string | null;
  activated_at: string | null;
  current_period_start: string | null;
  current_period_end: string | null;
  billing_interval: "MONTHLY" | "YEARLY";
  base_price_minor: number;
  addons_price_minor: number;
  total_cost_minor: number;
  currency: string;
  overrides: Record<string, unknown> | string | null;
  plan_id: string | null;
  plan_code?: string | null;
  plan_name?: string | null;
}

/** The per-module chip summary each directory row carries. */
export interface ClientModuleChip {
  module: ModuleCode;
  status: "ACTIVE" | "PAUSED";
  is_trial: boolean;
  trial_end: string | null;
  plan_id: string | null;
  plan_code: string | null;
  plan_name: string | null;
  billing_interval: "MONTHLY" | "YEARLY";
  current_period_end: string | null;
  total_cost_minor: number;
  currency: string;
  /** This client's switches and caps on the module; read through `decodeOverrides`. */
  overrides?: ModuleSubscription["overrides"];
}

export interface ClientDirectoryEntry {
  id: string;
  name: string;
  client_type: ClientType;
  status: "ACTIVE" | "TRIAL" | "SUSPENDED";
  suspended_reason: string | null;
  default_currency: string;
  timezone: string;
  subdomain: string | null;
  created_at: string;
  owner_email: string | null;
  owner_name: string | null;
  owner_phone: string | null;
  student_count: number;
  teacher_count: number;
  /** What kind of school a MANAGEMENT client is: a Quran academy, or a learning centre. */
  profile?: "QURAN" | "CENTRE";
  /** Is the client using the system? The last sign-in, this month's recorded lessons. */
  last_login_at: string | null;
  lessons_this_month: number;
  modules: ClientModuleChip[];
  /** Its account in the book — agreement, next due, what is late. Null before an agreement. */
  account?: AccountSummary | null;
  /** Only on a deleted client (the `listDeletedClients` rows): when, by whom, where it stood. */
  deleted_at?: string;
  deleted_by_name?: string | null;
  status_before_delete?: "ACTIVE" | "TRIAL" | "SUSPENDED" | null;
}

/**
 * What a client's modules can switch: every capability the module owns (key → label) and the caps
 * a Super Admin may set. The profile renders its toggles straight off this, so it can never offer a
 * key the server would reject.
 */
export interface ClientFeatureCatalog {
  clientType: ClientType;
  allowedModules: ModuleCode[];
  modules: Partial<
    Record<
      ModuleCode,
      {
        capabilities: Record<string, string>;
        limits: Record<string, string>;
        /** Features that are OFF until switched on (opt-in), stored as `overrides.enabled`. */
        opt_in?: string[];
      }
    >
  >;
}

export interface ClientDetail {
  client: {
    id: string;
    name: string;
    client_type: ClientType;
    status: "ACTIVE" | "TRIAL" | "SUSPENDED";
    suspended_at: string | null;
    suspended_reason: string | null;
    plan_id: string | null;
    default_currency: string;
    timezone: string;
    invoice_grouping: string;
    billing_day: number;
    brand_display_name: string | null;
    brand_logo_url: string | null;
    subdomain: string | null;
    created_at: string;
    /** Set while the client is deleted (it can be restored): closed, and in no list. */
    deleted_at?: string | null;
    deleted_by_name?: string | null;
  };
  /** QURAN or CENTRE — what kind of school it is. */
  profile?: "QURAN" | "CENTRE";
  /** Who owns it and how big it is — the header/overview facts, same sources as the directory. */
  summary: {
    owner: (AcademyOwner & { phone?: string | null }) | null;
    student_count: number;
    teacher_count: number;
    usage?: {
      last_login_at: string | null;
      lessons_this_month: number;
    };
  };
  /** Its account in the book (null before an agreement, or without platform.manage). */
  account?: AccountSummary | null;
  catalog: ClientFeatureCatalog;
  modules: ModuleSubscription[];
  addOns: {
    code: string;
    name: string;
    feature_key: string;
    price_minor: number;
    currency: string;
  }[];
}

/** Every client that is not deleted; `deleted_count` says how many are. */
export function listClients(): Promise<{ clients: ClientDirectoryEntry[]; deleted_count?: number }> {
  return apiFetch("/api/admin/clients");
}

/** The deleted clients, the most recently deleted first. */
export function listDeletedClients(): Promise<{ clients: ClientDirectoryEntry[] }> {
  return apiFetch("/api/admin/clients?deleted=1");
}

/**
 * Delete a client in a way that can be undone (academy.delete): it leaves the lists and nobody at
 * the client signs in, and every row stays until `restoreClient`.
 */
export function trashClient(id: string, reason?: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/clients/${id}/trash`, {
    method: "POST",
    ...(reason ? { body: JSON.stringify({ reason }) } : {}),
  });
}

/** One thing the platform did to a client's account. */
export interface ClientActivityRow {
  id: string;
  action: string;
  /** Null for something the system did by itself. */
  actor: string | null;
  module: ModuleCode | null;
  reason: string | null;
  created_at: string;
}

/** What the platform did to this client's account, newest first. */
export function getClientActivity(id: string, limit = 50): Promise<{ rows: ClientActivityRow[] }> {
  return apiFetch(`/api/admin/clients/${id}/activity?limit=${limit}`);
}

/** Bring a deleted client back, on the status it had. */
export function restoreClient(id: string): Promise<{ ok: boolean; status: string }> {
  return apiFetch(`/api/admin/clients/${id}/restore`, { method: "POST" });
}

export function getClient(id: string): Promise<ClientDetail> {
  return apiFetch(`/api/admin/clients/${id}`);
}

/**
 * Permanently wipe a client and ALL of its data (academy.delete). No undo — the API refuses unless
 * `confirmName` matches the client's name exactly.
 */
export function deleteClient(
  id: string,
  confirmName: string,
): Promise<{ ok: boolean; deleted: Record<string, number> }> {
  return apiFetch(`/api/admin/clients/${id}`, {
    method: "DELETE",
    body: JSON.stringify({ confirm_name: confirmName }),
  });
}

/** What moving a client onto the other type does to its switches (PUT /admin/clients/{id}/profile). */
export interface ClientProfileChange {
  from: "QURAN" | "CENTRE";
  to: "QURAN" | "CENTRE";
  turned_on: string[];
  turned_off: string[];
  /** Live money the move would strand: active hour packages, or open centre subscriptions. */
  blocker: { code: "open_packages" | "open_subscriptions"; count: number } | null;
  has_management: boolean;
}

/** Change a client's type (Quran academy ↔ centre) with its preset; `dryRun` only previews it. */
export function updateClientProfile(
  id: string,
  profile: "QURAN" | "CENTRE",
  dryRun = false,
): Promise<ClientProfileChange> {
  return apiFetch(`/api/admin/clients/${id}/profile`, {
    method: "PUT",
    body: JSON.stringify({ profile, dry_run: dryRun }),
  });
}

/**
 * Provision a WHATSAPP-ONLY external client (R4, M-CLI-2): a lightweight client with NO owner
 * login — connected by QR from its client page and served over the external API.
 */
export function createWhatsappOnlyClient(input: {
  name: string;
  mode: "trial" | "active";
  trial_days?: number;
  price_minor?: number;
  billing_interval?: "MONTHLY" | "YEARLY";
}): Promise<{ clientId: string }> {
  return apiFetch("/api/admin/clients", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Enable a module at this client's own price, on a trial or an immediately-active paid period. */
export function enableClientModule(
  clientId: string,
  module: ModuleCode,
  input: {
    mode: "trial" | "active";
    trial_days?: number;
    price_minor?: number;
    currency?: string;
    billing_interval?: "MONTHLY" | "YEARLY";
  },
): Promise<{ subscription: ModuleSubscription }> {
  return apiFetch(
    `/api/admin/clients/${clientId}/modules/${module.toLowerCase()}/subscription`,
    { method: "POST", body: JSON.stringify(input) },
  );
}

export function updateClientModule(
  clientId: string,
  module: ModuleCode,
  patch: {
    price_minor?: number;
    currency?: string;
    billing_interval?: "MONTHLY" | "YEARLY";
    activated_at?: string | null;
    current_period_start?: string | null;
    current_period_end?: string | null;
  },
): Promise<{ subscription: ModuleSubscription }> {
  return apiFetch(
    `/api/admin/clients/${clientId}/modules/${module.toLowerCase()}/subscription`,
    { method: "PUT", body: JSON.stringify(patch) },
  );
}

/**
 * The per-client feature switches (05 §4): `disabled` lists the module features this ONE client
 * does not get; `limits` is its optional cap map (omit a key ⇒ unlimited). Sending `disabled: []`
 * restores the module's full feature set.
 */
export function updateClientModuleFeatures(
  clientId: string,
  module: ModuleCode,
  input: { disabled?: string[]; enabled?: string[]; limits?: Record<string, number> | null },
): Promise<{ subscription: ModuleSubscription }> {
  return apiFetch(
    `/api/admin/clients/${clientId}/modules/${module.toLowerCase()}/features`,
    { method: "PUT", body: JSON.stringify(input) },
  );
}

export function extendClientModuleTrial(
  clientId: string,
  module: ModuleCode,
  days: number,
): Promise<{ subscription: ModuleSubscription }> {
  return apiFetch(
    `/api/admin/clients/${clientId}/modules/${module.toLowerCase()}/subscription/trial`,
    { method: "POST", body: JSON.stringify({ days }) },
  );
}

export function activateClientModule(
  clientId: string,
  module: ModuleCode,
): Promise<{ subscription: ModuleSubscription }> {
  return apiFetch(
    `/api/admin/clients/${clientId}/modules/${module.toLowerCase()}/subscription/activate`,
    { method: "POST" },
  );
}

/** One recorded renewal of a paid module (module_subscription_renewals). */
export interface ModuleRenewal {
  id: string;
  reference: string;
  billing_interval: "MONTHLY" | "YEARLY";
  previous_period_end: string | null;
  period_start: string;
  period_end: string;
  renewed_by: string | null;
  created_at: string;
}

/**
 * The client paid for one more period. `reference` is made ONCE per confirmed click (or names the
 * payment): sent again it extends nothing and answers with the same renewal (`replayed: true`).
 */
export function renewClientModule(
  clientId: string,
  module: ModuleCode,
  reference: string,
): Promise<{ subscription: ModuleSubscription; renewal: ModuleRenewal; replayed: boolean }> {
  return apiFetch(
    `/api/admin/clients/${clientId}/modules/${module.toLowerCase()}/subscription/renew`,
    { method: "POST", body: JSON.stringify({ reference }) },
  );
}

export function pauseClientModule(
  clientId: string,
  module: ModuleCode,
): Promise<{ subscription: ModuleSubscription }> {
  return apiFetch(
    `/api/admin/clients/${clientId}/modules/${module.toLowerCase()}/subscription/pause`,
    { method: "POST" },
  );
}

export function endClientModule(
  clientId: string,
  module: ModuleCode,
): Promise<{ ok: boolean }> {
  return apiFetch(
    `/api/admin/clients/${clientId}/modules/${module.toLowerCase()}/subscription/end`,
    { method: "POST" },
  );
}

// ── Per-academy WhatsApp automation (Super Admin) ────────────────────────────

/** Who a private lesson reminder goes to. */
export type LessonReminderRecipients = "BOTH" | "TEACHERS" | "STUDENTS";

export interface AcademyAutomation {
  type1_billing_enabled: boolean;
  type2_lessons_enabled: boolean;
  type2_recipients: LessonReminderRecipients;
  type1_config: Record<string, unknown>;
  type2_config: Record<string, unknown>;
  wasender_session_status: string | null;
  has_token: boolean;
  token_tail: string | null;
}

export interface AutomationLogRow {
  id: string;
  automation_type: string;
  transport: "WASENDER" | "DEEPLINK";
  recipient_kind: string;
  recipient_phone: string | null;
  status: "QUEUED" | "SENT" | "FAILED" | "SKIPPED";
  error: string | null;
  ref_type: string | null;
  created_at: string;
}

export function getAcademyAutomation(
  academyId: string,
): Promise<{ automation: AcademyAutomation }> {
  return apiFetch(`/api/admin/academies/${academyId}/automation`);
}

export function updateAcademyAutomation(
  academyId: string,
  patch: {
    type1_billing_enabled?: boolean;
    type2_lessons_enabled?: boolean;
    type2_recipients?: LessonReminderRecipients;
    type1_config?: Record<string, unknown>;
    type2_config?: Record<string, unknown>;
  },
): Promise<{ automation: AcademyAutomation }> {
  return apiFetch(`/api/admin/academies/${academyId}/automation`, {
    method: "PUT",
    body: JSON.stringify(patch),
  });
}

export function setWasenderToken(
  academyId: string,
  token: string,
): Promise<{ automation: AcademyAutomation }> {
  return apiFetch(`/api/admin/academies/${academyId}/automation/token`, {
    method: "POST",
    body: JSON.stringify({ token }),
  });
}

export function clearWasenderToken(
  academyId: string,
): Promise<{ automation: AcademyAutomation }> {
  return apiFetch(`/api/admin/academies/${academyId}/automation/token`, {
    method: "DELETE",
  });
}

export function testWasender(
  academyId: string,
): Promise<{ status: string | null; ok: boolean }> {
  return apiFetch(`/api/admin/academies/${academyId}/automation/test`, {
    method: "POST",
  });
}

export function getAutomationLog(
  academyId: string,
): Promise<{ log: AutomationLogRow[] }> {
  return apiFetch(`/api/admin/academies/${academyId}/automation/log`);
}

// ── Self-hosted WhatsApp gateway: session lifecycle (Super Admin) ─────────────

export interface WhatsAppQrResult {
  state: string;
  qr: string | null;
  session_id?: string;
}

/** Start a gateway session for the academy; returns the first pairing QR (data URL). */
export function whatsappConnect(academyId: string): Promise<WhatsAppQrResult> {
  return apiFetch(`/api/admin/academies/${academyId}/whatsapp/connect`, {
    method: "POST",
  });
}

/** Poll the current pairing QR + state while the user scans. */
export function whatsappQr(academyId: string): Promise<WhatsAppQrResult> {
  return apiFetch(`/api/admin/academies/${academyId}/whatsapp/qr`);
}

export interface WhatsAppStatus {
  state: string;
  phoneJid?: string | null;
  lastConnectedAt?: string | null;
  lastSeenAt?: string | null;
  queueDepth?: number;
  reconnectAttempts?: number;
}

/** Live session status from the gateway. */
export function whatsappStatus(academyId: string): Promise<WhatsAppStatus> {
  return apiFetch(`/api/admin/academies/${academyId}/whatsapp/status`);
}

/** Logout + remove the academy's gateway session and clear the stored token. */
export function whatsappLogout(academyId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/academies/${academyId}/whatsapp/logout`, {
    method: "POST",
  });
}

/** Send an ad-hoc test message through the academy's session (or a wa.me deep link if offline). */
export function whatsappSendTest(
  academyId: string,
  to: string,
  text: string,
): Promise<{
  ok: boolean;
  transport: string;
  error: string | null;
  deeplink: string;
}> {
  return apiFetch(`/api/admin/academies/${academyId}/whatsapp/send-test`, {
    method: "POST",
    body: JSON.stringify({ to, text }),
  });
}

/** Check whether a number is registered on WhatsApp (null = no active session to check with). */
export function whatsappCheckNumber(
  academyId: string,
  to: string,
): Promise<{ exists: boolean | null }> {
  return apiFetch(`/api/admin/academies/${academyId}/whatsapp/check`, {
    method: "POST",
    body: JSON.stringify({ to }),
  });
}

// ── External WhatsApp API: per-academy API keys + public connect link (Super Admin) ──

export interface WhatsAppApiKey {
  id: string;
  name: string;
  key_prefix: string;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

/** The academy's API keys (never the secret — only prefix + metadata). */
export function getApiKeys(
  academyId: string,
): Promise<{ keys: WhatsAppApiKey[] }> {
  return apiFetch(`/api/admin/academies/${academyId}/api-keys`);
}

/** Mint a new API key. The `key` (plaintext) is returned ONCE here and never again. */
export function createApiKey(
  academyId: string,
  name: string,
): Promise<{ id: string; name: string; key_prefix: string; key: string }> {
  return apiFetch(`/api/admin/academies/${academyId}/api-keys`, {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

/** Revoke a key (irreversible). */
export function revokeApiKey(
  academyId: string,
  keyId: string,
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/academies/${academyId}/api-keys/${keyId}`, {
    method: "DELETE",
  });
}

/** Mint a fresh, expiring public QR-connect link. Returns a relative path (prepend the app origin). */
export function createConnectLink(
  academyId: string,
): Promise<{ path: string; expires_at: string }> {
  return apiFetch(`/api/admin/academies/${academyId}/connect-link`, {
    method: "POST",
  });
}

// ── WhatsApp group alerts (Super Admin) ─────────────────────────────────────────────────────────
// A client's staff groups ("Supervision", "Accounting") and the alerts each receives. Delivery is
// tracked per alert: PENDING → QUEUED (gateway took it) → SENT (WhatsApp took it) → DELIVERED.

export type WhatsAppGroupEvent =
  | "SESSION_STARTED"
  | "SESSION_NOT_MARKED"
  // A group lesson's sheet not saved this long after it ENDS (docs/groups); only with `groups`.
  | "GROUP_LESSON_NOT_MARKED"
  | "REPORT_OVERDUE"
  | "TRIAL_STARTED"
  | "TRIAL_NOT_MARKED"
  | "PACKAGE_LOW"
  | "PACKAGE_ENDED"
  | "PAYMENT_RECEIVED"
  | "PAYMENT_OVERDUE";

export type WhatsAppGroupAlertStatus =
  | "PENDING"
  | "SENDING"
  | "QUEUED"
  | "SENT"
  | "DELIVERED"
  | "FAILED"
  | "SKIPPED"
  | "EXPIRED";

export interface WhatsAppGroupSettings {
  not_marked_after_minutes: number;
  report_overdue_hours: number;
  payment_reminder_days: number;
}

export interface WhatsAppGroupAlert {
  id: string;
  group_id: string;
  event_type: WhatsAppGroupEvent | "TEST";
  status: WhatsAppGroupAlertStatus;
  attempts: number;
  error: string | null;
  payload: Record<string, unknown>;
  due_at: string | null;
  queued_at: string | null;
  sent_at: string | null;
  delivered_at: string | null;
  read_at: string | null;
  created_at: string | null;
}

export interface WhatsAppGroup {
  id: string;
  jid: string;
  name: string;
  label: string | null;
  language: "ar" | "en";
  events: WhatsAppGroupEvent[];
  settings: WhatsAppGroupSettings;
  is_active: boolean;
  created_at: string | null;
  /** Alert counts by status over the last 24 hours. */
  last_24h: Partial<Record<WhatsAppGroupAlertStatus, number>>;
  recent: WhatsAppGroupAlert[];
}

export interface WhatsAppGroupCatalog {
  categories: Record<"SUPERVISION" | "ACCOUNTING", WhatsAppGroupEvent[]>;
  default_settings: WhatsAppGroupSettings;
  setting_bounds: Record<keyof WhatsAppGroupSettings, [number, number]>;
  max_attempts: number;
}

export interface AvailableWhatsAppGroup {
  id: string;
  subject: string;
  size: number;
  announce: boolean;
  is_admin: boolean;
  /** False for an admins-only group the number is not an admin of — it would swallow our posts. */
  can_send: boolean;
  linked: boolean;
}

export interface WhatsAppGroupInput {
  label?: string | null;
  language?: "ar" | "en";
  events?: WhatsAppGroupEvent[];
  settings?: Partial<WhatsAppGroupSettings>;
  is_active?: boolean;
}

export function getWhatsAppGroups(
  academyId: string,
): Promise<{ groups: WhatsAppGroup[]; catalog: WhatsAppGroupCatalog }> {
  return apiFetch(`/api/admin/academies/${academyId}/whatsapp/groups`);
}

export function getAvailableWhatsAppGroups(
  academyId: string,
): Promise<{ groups: AvailableWhatsAppGroup[] }> {
  return apiFetch(
    `/api/admin/academies/${academyId}/whatsapp/groups/available`,
  );
}

export function linkWhatsAppGroup(
  academyId: string,
  body: WhatsAppGroupInput & { jid: string },
): Promise<{ group: WhatsAppGroup }> {
  return apiFetch(`/api/admin/academies/${academyId}/whatsapp/groups`, {
    method: "POST",
    body: JSON.stringify(body),
  });
}

export function updateWhatsAppGroup(
  academyId: string,
  groupId: string,
  body: WhatsAppGroupInput,
): Promise<{ group: WhatsAppGroup }> {
  return apiFetch(
    `/api/admin/academies/${academyId}/whatsapp/groups/${groupId}`,
    {
      method: "PUT",
      body: JSON.stringify(body),
    },
  );
}

export function unlinkWhatsAppGroup(
  academyId: string,
  groupId: string,
): Promise<{ ok: boolean }> {
  return apiFetch(
    `/api/admin/academies/${academyId}/whatsapp/groups/${groupId}`,
    {
      method: "DELETE",
    },
  );
}

export function testWhatsAppGroup(
  academyId: string,
  groupId: string,
): Promise<{
  ok: boolean;
  error: string | null;
  alert: WhatsAppGroupAlert | null;
}> {
  return apiFetch(
    `/api/admin/academies/${academyId}/whatsapp/groups/${groupId}/test`,
    {
      method: "POST",
    },
  );
}

export function getWhatsAppGroupAlerts(
  academyId: string,
  groupId: string,
  limit = 30,
): Promise<{ alerts: WhatsAppGroupAlert[] }> {
  return apiFetch(
    `/api/admin/academies/${academyId}/whatsapp/groups/${groupId}/alerts?limit=${limit}`,
  );
}

// ── Public QR-connect flow (no login; token-in-path). Uses apiFetch so the XSRF token is primed
// like every other public POST in the app (a raw fetch 419s under Sanctum's stateful CSRF guard).

export interface WhatsAppConnectState {
  state: string;
  qr?: string | null;
}

/** Start a gateway session for a shared connect token and return the first QR. */
export function waConnectStart(token: string): Promise<WhatsAppConnectState> {
  return apiFetch(`/api/wa/connect/${token}/start`, { method: "POST" });
}

/** Poll the current pairing QR + state. */
export function waConnectQr(token: string): Promise<WhatsAppConnectState> {
  return apiFetch(`/api/wa/connect/${token}/qr`);
}

/** Poll the connection status. */
export function waConnectStatus(token: string): Promise<{ state: string }> {
  return apiFetch(`/api/wa/connect/${token}/status`);
}

// ── Cross-academy Super Admin overviews (sidebar pages) ──────────────────────

export interface AutomationOverviewRow {
  academy_id: string;
  academy_name: string;
  academy_status: string;
  type1_billing_enabled: boolean;
  type2_lessons_enabled: boolean;
  has_token: boolean;
  wasender_session_status: string | null;
  sent_count: number;
  failed_count: number;
  skipped_count: number;
  api_key_count: number;
  /** Gateway messages of the last 7 days whose receipts were recorded (the last half hour left out). */
  tracked_count: number;
  /** How many of those reached a phone. */
  delivered_count: number;
}

export function getAutomationOverview(): Promise<{
  academies: AutomationOverviewRow[];
}> {
  return apiFetch("/api/admin/automation");
}

export interface WhatsAppActivityRow {
  id: string;
  academy_id: string;
  academy_name: string;
  automation_type: string;
  transport: string;
  recipient_kind: string;
  recipient_phone: string | null;
  status: "QUEUED" | "SENT" | "FAILED" | "SKIPPED";
  error: string | null;
  created_at: string;
}

/** Cross-academy recent WhatsApp send feed (Super Admin Activity tab). */
export function getWhatsappActivity(
  limit = 50,
): Promise<{ activity: WhatsAppActivityRow[] }> {
  return apiFetch(`/api/admin/automation/activity?limit=${limit}`);
}

export interface GatewaySessionCounts {
  total: number;
  connected: number;
  connecting: number;
  qr: number;
  disconnected: number;
  logged_out: number;
}

export interface GatewayHealth {
  ok: boolean;
  up: boolean;
  uptime?: number;
  sessions?: GatewaySessionCounts;
}

export interface GatewaySettings {
  minIntervalMs: number;
  maxIntervalMs: number;
  dailyCap: number;
  warmupDays: number;
  warmupDailyCap: number;
  warmupMinIntervalMs: number;
  warmupMaxIntervalMs: number;
}

/** Gateway liveness + per-state session counts (System tab). */
export function getGatewayHealth(): Promise<GatewayHealth> {
  return apiFetch("/api/admin/automation/gateway/health");
}

/** Current live send-pacing (rate-limit) settings. */
export function getGatewaySettings(): Promise<{
  ok: boolean;
  settings?: GatewaySettings;
}> {
  return apiFetch("/api/admin/automation/gateway/settings");
}

/** Update the rate-limit knobs — applies live to every session on the gateway. */
export function updateGatewaySettings(
  patch: Partial<GatewaySettings>,
): Promise<{ ok: boolean; settings?: GatewaySettings }> {
  return apiFetch("/api/admin/automation/gateway/settings", {
    method: "PUT",
    body: JSON.stringify(patch),
  });
}

// ── Super Admin video oversight — Tier 1 (read-only) ─────────────────────
// Cross-tenant usage, the monitor/recording compliance feed, and live service health for the
// self-hosted video platform. Backed by the audited SECURITY DEFINER readers; platform.manage-gated.

/** Effective per-client video state, derived from its VIDEO module subscription (05 §7). */
export type VideoAccessStatus =
  | "ENABLED" // holds the module, paid
  | "TRIAL" // holds the module, inside its trial window
  | "PAUSED" // module paused — the classroom is off until it resumes
  | "EXPIRED" // a trial that has lapsed
  | "DISABLED" // the ops force-off switch
  | "NONE"; // does not hold the module

export type VideoAccessOverride = "ENABLED" | "DISABLED" | null;

export interface VideoUsageRow {
  academy_id: string;
  academy_name: string;
  currency: string | null;
  client_type?: ClientType;
  /** Legacy package columns — always null since 05-MODULES-NOT-PACKAGES; dropped with the tables. */
  plan_name?: string | null;
  plan_code?: string | null;
  video_plan_name?: string | null;
  video_access: VideoAccessOverride;
  video_trial_ends_at: string | null;
  video_status: VideoAccessStatus;
  video_enabled: boolean;
  active_rooms: number;
  live_rooms: number;
  max_rooms: number | null;
  recordings_count: number;
  storage_bytes: number;
  recording_seconds: number;
  active_recordings: number;
  participant_sessions: number;
}

export interface VideoUsageTotals {
  academies: number;
  enabled: number;
  trial: number;
  active_rooms: number;
  recordings_count: number;
  storage_bytes: number;
  recording_seconds: number;
  active_recordings: number;
}

/** Per-academy video usage (active rooms vs plan cap, recordings, storage) + platform totals. */
export function getVideoUsage(): Promise<{
  academies: VideoUsageRow[];
  totals: VideoUsageTotals;
}> {
  return apiFetch("/api/admin/video/usage");
}

export interface VideoAcademyRoom {
  id: string;
  name: string;
  status: VideoRoomStatus;
  created_at: string;
  deleted_at: string | null;
  recordings_count: number;
  storage_bytes: number;
  active_recordings: number;
  participant_sessions: number;
  last_activity: string | null;
}

export interface VideoAcademyDetail {
  academy: {
    id: string;
    name: string;
    currency: string | null;
    subdomain: string | null;
    created_at: string;
    plan_id: string | null;
    plan_name: string | null;
    plan_code: string | null;
    video_plan_id: string | null;
    video_plan_name: string | null;
    video_access: VideoAccessOverride;
    video_trial_ends_at: string | null;
    base_entitled: boolean;
    video_status: VideoAccessStatus;
    /** Effective video limits/flags (per-academy override wins, then the tier, then the plan). */
    video_limits: Record<string, number>;
    /** Raw per-academy meet-option override (null ⇒ inherit from plan/tier). */
    video_overrides: VideoMeetOptions | null;
  };
  subscription: {
    status: string;
    is_trial: boolean;
    trial_start: string | null;
    trial_end: string | null;
    current_period_start: string | null;
    current_period_end: string | null;
    currency: string | null;
    plan_name: string | null;
  } | null;
  stats: {
    active_rooms: number;
    total_rooms: number;
    recordings_count: number;
    storage_bytes: number;
    recording_seconds: number;
    active_recordings: number;
    participant_sessions: number;
  };
  rooms: VideoAcademyRoom[];
}

/** The per-academy video oversight detail (status, subscription, usage, rooms). */
export function getVideoAcademy(id: string): Promise<VideoAcademyDetail> {
  return apiFetch(`/api/admin/video/academies/${id}`);
}

export interface VideoAdminRoomLog {
  room: {
    id: string;
    academy_id: string;
    name: string;
    status: VideoRoomStatus;
    created_at: string;
  };
  sessions: RoomLogSession[];
  events: RoomLogEvent[];
}

/** A room's cross-tenant access log (who joined / when / how long + audited actions). */
export function getVideoAcademyRoomLog(
  academyId: string,
  roomId: string,
): Promise<VideoAdminRoomLog> {
  return apiFetch(
    `/api/admin/video/academies/${academyId}/rooms/${roomId}/logs`,
  );
}

export interface VideoTierPlan {
  id: string;
  code: string;
  name: string;
  grants_video: boolean;
  options: Record<string, number>;
  video_capable: boolean;
}

/** Video-capable plans usable as a per-academy video tier (drives the academy's video options). */
export function getVideoPlans(): Promise<{ plans: VideoTierPlan[] }> {
  return apiFetch("/api/admin/video/plans");
}

export type VideoAccessAction =
  | "enable"
  | "trial"
  | "extend_trial"
  | "disable"
  | "follow_plan"
  | "set_tier";

/** Per-academy "meet options" — the video limits/flags a Super Admin can vary per academy. */
export interface VideoMeetOptions {
  maxRooms?: number | null;
  maxRoomParticipants?: number | null;
  recordingRetentionDays?: number | null;
  recordingAllowed?: 0 | 1 | boolean | null;
  monitorAllowed?: 0 | 1 | boolean | null;
}

export interface VideoAccessPayload {
  action: VideoAccessAction;
  trial_days?: number | null;
  video_plan_id?: string | null;
  /** Free-form per-academy override; present ⇒ replace (empty clears), absent ⇒ leave untouched. */
  overrides?: VideoMeetOptions | null;
}

/** Set an academy's video access override (activate / deactivate / trial / tier). Super Admin, audited. */
export function setVideoAccess(
  id: string,
  payload: VideoAccessPayload,
): Promise<{ ok: boolean; academy: VideoAcademyDetail["academy"] | null }> {
  return apiFetch(`/api/admin/video/academies/${id}/access`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export interface VideoComplianceRow {
  id: string;
  academy_id: string | null;
  academy_name: string | null;
  actor_user_id: string | null;
  actor_name: string | null;
  actor_role: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  after: Record<string, unknown> | null;
  created_at: string;
}

/** Platform-wide monitor & recording compliance feed (the sensitive video.* audit actions). */
export function getVideoCompliance(
  limit = 100,
): Promise<{ rows: VideoComplianceRow[]; total: number; limit: number }> {
  return apiFetch(`/api/admin/video/compliance?limit=${limit}`);
}

export interface VideoHealth {
  livekit: { ok: boolean; rooms?: number; error: string | null };
  egress: { ok: boolean; active?: number; error: string | null };
  storage: {
    ok: boolean;
    configured: boolean;
    bucket?: string;
    status?: number;
    error: string | null;
  };
  capacity: {
    active_recordings: number | null;
    soft_limit: number;
    level: "idle" | "busy" | "at_capacity" | "unknown";
  };
  checked_at: string;
}

/** LiveKit + Egress + object-storage reachability + concurrent-recording capacity hint. */
export function getVideoHealth(): Promise<VideoHealth> {
  return apiFetch("/api/admin/video/health");
}

// ── Super Admin LMS oversight (docs/lms) ─────────────────────────────────────

/** Effective LMS module status, derived from the client's LMS module subscription. */
export type LmsStatus = "ACTIVE" | "TRIAL" | "EXPIRED" | "PAUSED" | "NONE";

export type LmsCourseStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";

export interface LmsUsageRow {
  academy_id: string;
  academy_name: string;
  subdomain: string | null;
  created_at: string;
  plan_name: string | null;
  lms_plan_name: string | null;
  lms_status: LmsStatus;
  lms_enabled: boolean;
  trial_end: string | null;
  max_courses: number | null;
  max_learners: number | null;
  max_storage_gb: number | null;
  courses_total: number;
  courses_published: number;
  courses_draft: number;
  lessons: number;
  learners: number;
  active_learners: number;
  enrollments: number;
  active_enrollments: number;
  codes: number;
  active_codes: number;
  redeemed_codes: number;
  storage_bytes: number;
  /** The cap the upload path enforces, and where the client stands against it. */
  storage_limit_bytes?: number | null;
  storage_percent?: number | null;
  storage_state?: "ok" | "near" | "full";
  storage_over_bytes?: number;
  media_processing: number;
  media_failed: number;
  certificates: number;
  last_activity: string | null;
  /** The trial or paid period (App\Support\SubscriptionStanding); `ended` = paid, ran out unrenewed. */
  period_state?: SubscriptionState | null;
  period_ends_at?: string | null;
  period_ended_at?: string | null;
  billing_interval?: "MONTHLY" | "YEARLY" | null;
}

/** Where a client stands on its course-platform subscription (App\Support\SubscriptionStanding). */
export type SubscriptionState = "trial" | "trial_ended" | "active" | "ended" | "paused";

export interface SubscriptionStanding {
  state: SubscriptionState;
  /** End of the trial, or of the paid period (null when no period was ever set). */
  ends_at: string | null;
  days_left: number | null;
  /** When a trial or a paid period ran out. */
  since: string | null;
  interval: "MONTHLY" | "YEARLY" | null;
  /** From the configured days before the end, and while it stays ended. */
  warn: boolean;
}

export interface LmsUsageTotals {
  academies: number;
  active: number;
  trial: number;
  courses: number;
  published_courses: number;
  lessons: number;
  learners: number;
  enrollments: number;
  redeemed_codes: number;
  storage_bytes: number;
  /** How many listed clients are close to their storage cap, and how many are at or over it. */
  storage_near?: number;
  storage_full?: number;
  /** How many listed clients' paid period ran out without a renewal. */
  period_ended?: number;
  certificates: number;
}

/**
 * Media storage against the plan's cap, as the upload path counts it (App\Support\LmsMedia::usage).
 * `near` from `near_percent` of the cap; `full` at the cap, when every new upload is refused.
 * `over_bytes` is how far past the cap — a finished video can weigh more than the file uploaded.
 */
export interface LmsStorageUsage {
  used_bytes: number;
  limit_bytes: number | null;
  percent?: number | null;
  state?: "ok" | "near" | "full";
  over_bytes?: number;
  near_percent?: number;
}

/** The LMS client roster (catalogue, learners, enrolment, storage) + platform totals. */
export function getLmsUsage(): Promise<{
  academies: LmsUsageRow[];
  totals: LmsUsageTotals;
}> {
  return apiFetch("/api/admin/lms/usage");
}

/** What a course platform is joined to. `payments`: no keys, keys switched off, or the mode in force. */
export interface LmsLinks {
  academy_id: string;
  host: string | null;
  host_status: "PENDING_DNS" | "VERIFIED" | "ISSUING" | "LIVE" | "FAILED" | null;
  payments: "NONE" | "OFF" | "TEST" | "LIVE";
}

/** Each course platform's own address and payment gateway. A read of its own: few views ask for it. */
export function getLmsLinks(): Promise<{ links: LmsLinks[] }> {
  return apiFetch("/api/admin/lms/links");
}

/** The per-academy LMS capacity caps a Super Admin can override (null ⇒ inherit the plan). */
export interface LmsLimits {
  maxCourses?: number | null;
  maxLearners?: number | null;
  maxStorageGb?: number | null;
}

export interface LmsAcademyCourse {
  id: string;
  title: string;
  slug: string;
  status: LmsCourseStatus;
  created_at: string;
  published_at: string | null;
  lessons: number;
  learners: number;
}

export interface LmsAcademyLearner {
  id: string;
  full_name: string;
  email: string;
  status: "ACTIVE" | "BLOCKED";
  created_at: string;
  last_login_at: string | null;
  enrollments: number;
}

export interface LmsAcademyDetail {
  academy: {
    id: string;
    name: string;
    subdomain: string | null;
    created_at: string;
    currency: string | null;
    plan_name: string | null;
    lms_plan_name: string | null;
    lms_status: LmsStatus;
    lms_enabled: boolean;
    trial_start: string | null;
    trial_end: string | null;
    /** Effective caps (the per-academy override wins over the LMS plan's limits). */
    lms_limits: LmsLimits;
    /** Raw per-academy override (null ⇒ inheriting the plan's caps). */
    lms_overrides: LmsLimits | null;
    /** Caps that belong to the client's running trial and go when it is activated (null ⇒ none). */
    lms_trial_limits?: LmsLimits | null;
    /** When the office stopped new sales on the client's course site; null while it sells. */
    sales_paused_at?: string | null;
  };
  subscription: {
    status: string;
    is_trial: boolean;
    trial_start: string | null;
    trial_end: string | null;
    current_period_start: string | null;
    current_period_end: string | null;
    total_cost_minor: number;
    currency: string | null;
    plan_name: string | null;
  } | null;
  stats: {
    courses_total: number;
    courses_published: number;
    courses_draft: number;
    lessons: number;
    learners: number;
    active_learners: number;
    enrollments: number;
    active_enrollments: number;
    codes: number;
    active_codes: number;
    redeemed_codes: number;
    storage_bytes: number;
    media_processing: number;
    media_failed: number;
    certificates: number;
    quiz_attempts: number;
    completed_lessons: number;
  };
  /** Counted storage against the enforced cap; `stats.storage_bytes` is the same counted figure. */
  storage?: LmsStorageUsage;
  /**
   * The period the client paid for, the subscription row that governs the course platform (`module`
   * — what the renew button names; an old client's is MANAGEMENT) and its latest renewals.
   */
  period?: {
    module: ModuleCode;
    standing: SubscriptionStanding;
    activated_at: string | null;
    current_period_start: string | null;
    current_period_end: string | null;
    renewals: ModuleRenewal[];
  } | null;
  courses: LmsAcademyCourse[];
  learners: LmsAcademyLearner[];
  recent_enrollments: {
    id: string;
    learner_name: string;
    course_title: string;
    enrolled_at: string;
  }[];
  site: {
    subdomain: string | null;
    url: string | null;
    root_domain: string | null;
    /** False ⇒ subdomain routing is not configured and `url` is an in-app path, not an origin. */
    configured: boolean;
  };
}

/** One client's LMS detail: subscription state, effective caps, courses, learners, activity. */
export function getLmsAcademy(id: string): Promise<LmsAcademyDetail> {
  return apiFetch(`/api/admin/lms/academies/${id}`);
}

export interface LmsActivityRow {
  id: string;
  academy_id: string | null;
  academy_name: string | null;
  actor_user_id: string | null;
  actor_name: string | null;
  actor_role: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  created_at: string;
}

/** The LMS activity feed (course/lesson/learner/code/enrolment/quiz/media actions). */
export function getLmsActivity(
  limit = 100,
  academy?: string,
): Promise<{ rows: LmsActivityRow[]; total: number; limit: number }> {
  const q = new URLSearchParams({ limit: String(limit) });
  if (academy) q.set("academy", academy);
  return apiFetch(`/api/admin/lms/activity?${q.toString()}`);
}

/** Replace this client's LMS capacity caps; an empty map clears the override. Audited. */
export function setLmsLimits(
  id: string,
  limits: LmsLimits,
  /** Kept in the client's activity log. */
  reason?: string,
): Promise<{ ok: boolean } & LmsAcademyDetail> {
  return apiFetch(`/api/admin/lms/academies/${id}/limits`, {
    method: "POST",
    body: JSON.stringify({ limits, ...(reason ? { reason } : {}) }),
  });
}

/** Stop (or resume) new sales on the client's course site; learners keep what they own. Audited. */
export function setLmsSales(id: string, paused: boolean, reason: string): Promise<{ ok: boolean } & LmsAcademyDetail> {
  return apiFetch(`/api/admin/lms/academies/${id}/sales`, {
    method: "POST",
    body: JSON.stringify({ paused, reason }),
  });
}

/** Set (or detach, with null) the client's public course-site subdomain. Audited. */
export function setLmsSubdomain(
  id: string,
  subdomain: string | null,
): Promise<{ ok: boolean } & LmsAcademyDetail> {
  return apiFetch(`/api/admin/lms/academies/${id}/subdomain`, {
    method: "PUT",
    body: JSON.stringify({ subdomain }),
  });
}

/** Platform moderation of a client's course (publish / unpublish / archive). Audited. */
export function setLmsCourseStatus(
  academyId: string,
  courseId: string,
  status: LmsCourseStatus,
  reason?: string,
): Promise<{ ok: boolean; status: LmsCourseStatus }> {
  return apiFetch(
    `/api/admin/lms/academies/${academyId}/courses/${courseId}/status`,
    {
      method: "POST",
      body: JSON.stringify({ status, reason: reason ?? null }),
    },
  );
}

/** Block or unblock one of the client's learners. Audited. */
export function setLmsLearnerStatus(
  academyId: string,
  learnerId: string,
  status: "ACTIVE" | "BLOCKED",
  reason?: string,
): Promise<{ ok: boolean; status: "ACTIVE" | "BLOCKED" }> {
  return apiFetch(
    `/api/admin/lms/academies/${academyId}/learners/${learnerId}/status`,
    {
      method: "POST",
      body: JSON.stringify({ status, reason: reason ?? null }),
    },
  );
}

/**
 * Fetch any private file the API streams (a receipt's transfer proof, …) as an object URL — works in
 * cookie and token modes, where a plain link would only carry the cookie.
 */
export async function fetchPrivateFileUrl(path: string): Promise<string> {
  const headers = new Headers({ Accept: "*/*" });
  if (AUTH_MODE === "token") {
    const token = getAuthToken();
    if (token) headers.set("Authorization", `Bearer ${token}`);
  }
  const res = await fetch(`${apiBase()}${path}`, {
    headers,
    credentials: AUTH_MODE === "cookie" ? "include" : "same-origin",
  });
  if (!res.ok) throw new ApiError(res.status, "File fetch failed");
  return URL.createObjectURL(await res.blob());
}


export function listReportFields(
  academyId: string,
): Promise<{ reportFields: ReportField[] }> {
  return apiFetch(`/api/academies/${academyId}/report-fields`);
}

export interface ReportFieldInput {
  key?: string;
  label_ar?: string;
  label_en?: string;
  field_type?: ReportFieldType;
  options?: string[] | null;
  sort_order?: number;
  is_required?: boolean;
  is_active?: boolean;
  section?: string | null;
  max_value?: number | null;
}

export function addReportField(
  academyId: string,
  input: ReportFieldInput,
): Promise<{ reportFieldId: string }> {
  return apiFetch(`/api/academies/${academyId}/report-fields`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateReportField(
  academyId: string,
  fieldId: string,
  patch: ReportFieldInput,
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/academies/${academyId}/report-fields/${fieldId}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteReportField(
  academyId: string,
  fieldId: string,
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/academies/${academyId}/report-fields/${fieldId}`, {
    method: "DELETE",
  });
}

/** @deprecated Packages are gone (05-MODULES-NOT-PACKAGES). Legacy catalog read; not used by the panel. */
export function listPlans(): Promise<{ plans: Plan[]; addOns: unknown[] }> {
  return apiFetch("/api/admin/plans");
}

// ── People: the server-driven DataTable contract (Sprint 4 §6.2) ─────────────

/** A page of a server-driven list: the rows plus the total for pagination. */
export interface ListResult<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** The query a DataTable sends; serialised to ?search=&filter[k]=&sort=&page=&pageSize=. */
export interface DataTableQuery {
  search?: string;
  sort?: string;
  page?: number;
  pageSize?: number;
  filter?: Record<string, string>;
}

/** Serialise a DataTableQuery to a query string (omitting empties). */
export function toQueryString(q: DataTableQuery): string {
  const params = new URLSearchParams();
  if (q.search) params.set("search", q.search);
  if (q.sort) params.set("sort", q.sort);
  if (q.page) params.set("page", String(q.page));
  if (q.pageSize) params.set("pageSize", String(q.pageSize));
  for (const [k, v] of Object.entries(q.filter ?? {})) {
    if (v !== "" && v != null) params.set(`filter[${k}]`, v);
  }
  const s = params.toString();
  return s ? `?${s}` : "";
}

// ── Guardians (Sprint 4 §8) ──────────────────────────────────────────────────

export interface GuardianRow {
  id: string;
  full_name: string;
  whatsapp_phone: string;
  /** An optional second number — contact only; messages go to `whatsapp_phone`. */
  secondary_phone?: string | null;
  country: string | null;
  currency: string;
  notes: string | null;
  deleted_at: string | null;
  /** Set while the family is paused (docs/groups/01-ACCOUNTING.md): timetables off, no group months. */
  suspended_at?: string | null;
  created_at: string;
  /**
   * How many ACTIVE students this parent sponsors. Present on the LIST only (the parents page
   * is family-shaped and sorts/filters on it); `getGuardian` returns the bare record, so the
   * detail counts its own `children` array instead.
   */
  children_count?: number;
  /**
   * The family's active students — id, name and lifecycle status only, enough for one card on
   * the parents page to name its children. LIST only, for the same reason as `children_count`.
   */
  children?: Array<{ id: string; full_name: string; status: string | null }>;
  /** The login that added this row (from the audit trail); null for imports and old rows. */
  added_by_user_id?: string | null;
  added_by_name?: string | null;
}

/**
 * One child on the family file. Carries what the parents page shows without opening the student:
 * their teacher and billing terms as well as their name. The money keys are present and `null`
 * for a role that may not price — that is "not your business", not "no subscription".
 */
export interface GuardianChild {
  id: string;
  full_name: string;
  whatsapp_phone: string | null;
  secondary_phone?: string | null;
  country: string | null;
  status: string | null;
  is_self_guardian: boolean;
  notes: string | null;
  deleted_at: string | null;
  created_at: string;
  teacher_id: string | null;
  /** Every teacher's name, joined. */
  teacher_name: string | null;
  teachers?: StudentTeacherSummary[];
  subscription_id: string | null;
  plan_label: string | null;
  sessions_per_month: number | null;
  price_minor: number | null;
  price_currency: string | null;
  price_basis: string | null;
  start_date: string | null;
}

export interface GuardianInput {
  full_name?: string;
  whatsapp_phone?: string;
  secondary_phone?: string | null;
  country?: string | null;
  currency?: string | null;
  notes?: string | null;
}

export function listGuardians(
  q: DataTableQuery = {},
): Promise<ListResult<GuardianRow>> {
  return apiFetch(`/api/guardians${toQueryString(q)}`);
}

/**
 * What a family's bills still hold for a child who moved to another family (`invoice.read` only;
 * empty otherwise). `movable` is false when it all sits on closed bills shared with siblings.
 */
export interface MovedAwayCharges {
  student_id: string;
  student_name: string;
  guardian_id: string;
  guardian_name: string | null;
  movable: boolean;
  amounts: { currency: string; amount_minor: number }[];
}

/** What followed a child to their new family when they moved. */
export interface CarriedCharges {
  lines: number;
  invoices: number;
  /** The child's lines left on closed bills shared with siblings (they cannot be split). */
  stuck: number;
  amounts: { currency: string; amount_minor: number }[];
}

export function getGuardian(
  id: string,
): Promise<{ guardian: GuardianRow; children: GuardianChild[]; moved_away?: MovedAwayCharges[] }> {
  return apiFetch(`/api/guardians/${id}`);
}

export function createGuardian(
  input: GuardianInput,
): Promise<{ guardianId: string }> {
  return apiFetch("/api/guardians", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateGuardian(
  id: string,
  patch: GuardianInput,
): Promise<{ ok: boolean; changed: string[] }> {
  return apiFetch(`/api/guardians/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

/**
 * Remove a parent (soft-delete, restorable). With active children it needs `withChildren`: each
 * child is removed exactly as deleting a student does, and the parent with them.
 */
/** What deleting this family or student would let go: a centre's unpaid charges, per currency. */
export interface RemovalDues {
  dues: { currency: string; amount_minor: number }[];
}

export function getGuardianRemovalDues(id: string): Promise<RemovalDues> {
  return apiFetch(`/api/guardians/${id}/removal-dues`);
}

export function getStudentRemovalDues(id: string): Promise<RemovalDues> {
  return apiFetch(`/api/students/${id}/removal-dues`);
}

export function deleteGuardian(
  id: string,
  withChildren: boolean,
  extra: { reason?: string | null; to_crm?: boolean } = {},
): Promise<{ ok: boolean; removed_children: number; lead_id?: string | null }> {
  return apiFetch(`/api/guardians/${id}`, {
    method: "DELETE",
    body: JSON.stringify({ with_children: withChildren, ...extra }),
  });
}

export function deactivateGuardian(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/guardians/${id}/deactivate`, { method: "POST" });
}

/** The way back from a deactivated parent — their children are restored separately. */
export function reactivateGuardian(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/guardians/${id}/reactivate`, { method: "POST" });
}

/** A charge the family still owes for lessons it has not had yet — what suspending can let go. */
export interface AdvanceDue {
  id: string;
  student_id: string;
  student_name: string;
  description: string;
  /** GROUP = a group month or course; PACKAGE = a running private subscription's bill (letting it go ends it). */
  kind: "GROUP" | "PACKAGE";
  date: string | null;
  remaining_minor: number;
  currency: string;
}

/** The dues raised ahead for the suspend dialog; empty without the accounts or for a role that cannot see money. */
export function getGuardianAdvanceDues(id: string): Promise<{ dues: AdvanceDue[]; can_cancel: boolean }> {
  return apiFetch(`/api/guardians/${id}/advance-dues`);
}

/**
 * Pause the whole family for a while (timetables off, off the groups' sheets, no group months);
 * nothing is deactivated. `cancelLineIds` lets go of the ticked dues raised ahead.
 */
export function suspendGuardian(
  id: string,
  cancelLineIds: string[] = [],
): Promise<{ ok: boolean; paused_schedules?: number; cancelled?: { currency: string; amount_minor: number }[] }> {
  return apiFetch(`/api/guardians/${id}/suspend`, { method: "POST", body: JSON.stringify(cancelLineIds.length > 0 ? { cancel_line_ids: cancelLineIds } : {}) });
}

export function resumeGuardian(id: string): Promise<{ ok: boolean; resumed_schedules?: number }> {
  return apiFetch(`/api/guardians/${id}/resume`, { method: "POST" });
}

// ── Teachers (Sprint 4 §8) ───────────────────────────────────────────────────

export interface AvailabilityWindow {
  weekday: number;
  start_local: string;
  end_local: string;
}

/**
 * Where a teacher's pay is sent. INSTAPAY carries an address (`name@instapay`) or a share link;
 * WALLET carries a mobile-wallet number. The handle is free text because the two shapes are not
 * interchangeable — see the 2026_09_09 teacher_payout_destination migration.
 */
export type PayoutMethod = "INSTAPAY" | "WALLET";

/**
 * How a teacher is paid:
 *  • HOURLY      — `session_rate_minor` per teaching hour, for every student.
 *  • PER_STUDENT — each student's own hourly rate (`student_rates`); a student without one falls
 *                  back to `session_rate_minor`.
 *  • FIXED       — `fixed_salary_minor` a month; lessons still show on the statement at 0.
 * Every hourly rate is pro-rated by lesson length and snapshotted when the lesson is marked.
 */
export type TeacherPayType = "HOURLY" | "PER_STUDENT" | "FIXED";
export const TEACHER_PAY_TYPES: readonly TeacherPayType[] = ["HOURLY", "PER_STUDENT", "FIXED"];

export interface TeacherRow {
  id: string;
  user_id: string | null;
  full_name: string;
  phone: string | null;
  specialization: string | null;
  /**
   * Hourly rate — for PER_STUDENT, the default for students without a rate of their own.
   * The four pay fields are null for a caller without `teacher.set_pay` (a supervisor): the API
   * redacts them rather than leaving them out, so "no rate" and "not yours to see" never blur.
   */
  session_rate_minor: number | null;
  pay_type: TeacherPayType | null;
  /** The monthly salary when `pay_type` is FIXED; 0 otherwise. */
  fixed_salary_minor: number | null;
  /** A fixed price for a 40-minute lesson (`lesson40_price` academies); null = two thirds of the hour. */
  lesson40_minor?: number | null;
  currency: string | null;
  timezone: string | null;
  availability: AvailabilityWindow[];
  /** Always both set or both null — the API refuses a half-filled pair. */
  payout_method: PayoutMethod | null;
  payout_handle: string | null;
  /** The teacher's own room (Zoom, Meet, Teams…) — what their Enter button opens. */
  meeting_url?: string | null;
  /** Their second room (Meet beside Zoom, say): the Enter button offers both. */
  meeting_url_2?: string | null;
  /** The first instant this teacher had a link: punctuality is measured from here on. */
  join_tracking_since?: string | null;
  is_active: boolean;
  deleted_at: string | null;
  created_at: string;
  /** The login that added this row (from the audit trail); null for imports and old rows. */
  added_by_user_id?: string | null;
  added_by_name?: string | null;
  /** The levels this teacher takes, in the academy's order (none = not said). */
  levels?: TeacherLevel[];
}

/** A level a teacher takes — one of the academy's levels list. */
export interface TeacherLevel {
  id: string;
  name: string;
  /** Switched off in Settings: still shown on the teacher, no longer offered. */
  is_active: boolean;
}

export interface TeacherStudent {
  id: string;
  full_name: string;
  started_at: string;
  /** This teacher's hourly rate for this student; null = the teacher's default rate. */
  rate_minor: number | null;
}

/** A per-student rate on file (GET /api/teachers/{id} → student_rates). */
export interface TeacherStudentRate {
  student_id: string;
  full_name: string;
  rate_minor: number;
  /** Currently assigned to this teacher (a rate outlives a reassignment). */
  is_current: boolean;
}

/** The teacher's optional sign-in login (GET /api/teachers/{id}). */
export interface TeacherLogin {
  has_login: boolean;
  email: string | null;
  is_active: boolean | null;
}

export interface TeacherInput {
  full_name?: string;
  phone?: string | null;
  specialization?: string | null;
  session_rate_minor?: number;
  pay_type?: TeacherPayType;
  fixed_salary_minor?: number;
  /** A fixed price for a 40-minute lesson; null clears it. Sent only where `lesson40_price` is on. */
  lesson40_minor?: number | null;
  /** The WHOLE set of per-student rates — a student left out goes back to the default rate. */
  student_rates?: { student_id: string; rate_minor: number }[];
  currency?: string | null;
  timezone?: string | null;
  availability?: AvailabilityWindow[];
  payout_method?: PayoutMethod | null;
  payout_handle?: string | null;
  meeting_url?: string | null;
  meeting_url_2?: string | null;
  /** The WHOLE set of levels this teacher takes; [] clears it. */
  level_ids?: string[];
  create_login?: boolean;
  email?: string | null;
  password?: string | null;
}

export function listTeachers(
  q: DataTableQuery = {},
): Promise<ListResult<TeacherRow>> {
  return apiFetch(`/api/teachers${toQueryString(q)}`);
}

/** One of the academy's team logins — an owner, supervisor or staff member (never a teacher). */
export interface TeamActor {
  id: string;
  name: string;
  /** System role code, or a custom role's code (then `role_name` is its display name). */
  role: string;
  role_name: string | null;
  is_active: boolean;
}

/** GET /api/team/actors — who can appear in a list's "Done by" column and filter. */
export function listTeamActors(): Promise<{ actors: TeamActor[] }> {
  return apiFetch("/api/team/actors");
}

/** What a supervisor answers for and can hand over to another (supervisor_assignments). */
export type HandoverType = "student" | "teacher" | "guardian";
export type HandoverCounts = Record<HandoverType, number>;

/**
 * Someone who answers for students / teachers / parents, on the team or not: `gone` = no longer on
 * the team (role removed, account deleted), `inactive` = switched off, `nobody` = records no team
 * login added (user_id null, hand over from "none").
 */
export interface HandoverOwner {
  user_id: string | null;
  name: string | null;
  role: string | null;
  state: "active" | "inactive" | "gone" | "nobody";
  counts: HandoverCounts;
}

/** Everyone who still has people, the gone ones first (GET /api/team/handover, staff.update). */
export function listHandoverOwners(): Promise<{ owners: HandoverOwner[] }> {
  return apiFetch("/api/team/handover");
}

/** How many live students / teachers / parents this login answers for (added, or handed to them). */
export function getHandoverCounts(userId: string): Promise<{ counts: HandoverCounts }> {
  return apiFetch(`/api/team/actors/${userId}/handover`);
}

/** Give what this login answers for to another member of the team; answers how many moved. */
export function handOverSupervision(
  userId: string,
  toUserId: string,
  types: HandoverType[],
): Promise<{ moved: HandoverCounts }> {
  return apiFetch(`/api/team/actors/${userId}/handover`, {
    method: "POST",
    body: JSON.stringify({ to_user_id: toUserId, types }),
  });
}

export function getTeacher(id: string): Promise<{
  teacher: TeacherRow;
  students: TeacherStudent[];
  student_rates: TeacherStudentRate[];
  /** Taught by this teacher, on their statements, but neither assigned now nor holding a rate. */
  past_students?: { id: string; full_name: string }[];
  login: TeacherLogin;
}> {
  return apiFetch(`/api/teachers/${id}`);
}

/**
 * PATCH /api/teachers/{id}/login — set or change a teacher's sign-in login (email + password).
 * Creates the login when the teacher has none yet (both fields required), otherwise updates the
 * given field(s). Owner-only server-side.
 */
export function updateTeacherLogin(
  id: string,
  input: { email?: string; password?: string },
): Promise<{ ok: boolean; created: boolean; changed: string[] }> {
  return apiFetch(`/api/teachers/${id}/login`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function createTeacher(
  input: TeacherInput,
): Promise<{ teacherId: string; userId: string | null }> {
  return apiFetch("/api/teachers", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateTeacher(
  id: string,
  patch: TeacherInput,
): Promise<{ ok: boolean; changed: string[] }> {
  return apiFetch(`/api/teachers/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deactivateTeacher(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/teachers/${id}/deactivate`, { method: "POST" });
}

/** Permanently delete a teacher. Blocked (422) by the API if they carry any academy history. */
export function deleteTeacher(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/teachers/${id}`, { method: "DELETE" });
}

/** Back from the archive, sign-in included (`roster_archive`). */
export function reactivateTeacher(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/teachers/${id}/reactivate`, { method: "POST" });
}

// ── Staff departments (platform catalog) ─────────────────────────────────────

export interface StaffDepartment {
  id: string;
  name: string;
  is_active: boolean;
  sort_order: number;
}

export function listStaffDepartments(): Promise<{
  departments: StaffDepartment[];
}> {
  return apiFetch("/api/staff-departments");
}

export function createStaffDepartment(input: {
  name: string;
  sort_order?: number;
}): Promise<{ departmentId: string }> {
  return apiFetch("/api/admin/staff-departments", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateStaffDepartment(
  id: string,
  patch: { name?: string; sort_order?: number; is_active?: boolean },
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/staff-departments/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteStaffDepartment(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/staff-departments/${id}`, { method: "DELETE" });
}

// ── Staff ────────────────────────────────────────────────────────────────────

export interface StaffRow {
  id: string;
  user_id: string | null;
  /** The role the employee's login carries (list rows only); null without a login. */
  login_role?: string | null;
  full_name: string;
  department: string;
  phone: string | null;
  /** Null for a caller without `staff.set_salary` — the API redacts the pay, amount and currency. */
  salary_minor: number | null;
  currency: string | null;
  notes: string | null;
  /** Where the salary is sent; null for a caller without `staff.set_salary`, like the salary. */
  payout_method?: PayoutMethod | null;
  payout_handle?: string | null;
  is_active: boolean;
  deleted_at: string | null;
  created_at: string;
}

export interface StaffInput {
  full_name?: string;
  department?: string;
  phone?: string | null;
  salary_minor?: number;
  currency?: string | null;
  notes?: string | null;
  create_login?: boolean;
  email?: string | null;
  password?: string | null;
  /** Login role code: a shared built-in (STAFF … MANAGER) or a custom academy role code. Create-only. */
  role?: string | null;
  payout_method?: PayoutMethod | null;
  payout_handle?: string | null;
}

export function listStaff(
  q: DataTableQuery = {},
): Promise<ListResult<StaffRow>> {
  return apiFetch(`/api/staff${toQueryString(q)}`);
}

/** One employee on the salaries page: the month's salary, where it is sent, and the tick. */
export interface StaffSalaryRow {
  id: string;
  full_name: string;
  login_role: string | null;
  salary_minor: number;
  currency: string | null;
  payout_method: PayoutMethod | null;
  payout_handle: string | null;
  /** Ticked as transferred for this month; null while not. */
  transferred_at: string | null;
  /** What the salary was when ticked — a raise since reads as a difference. */
  transferred_minor: number | null;
  transferred_by_name: string | null;
  /** The month's rewards and deductions on this employee; net = salary + rewards − deductions. */
  rewards_minor: number;
  deductions_minor: number;
  net_minor: number;
  adjustments: StaffSalaryAdjustment[];
}

export interface StaffSalaryAdjustment {
  id: string;
  type: "REWARD" | "DEDUCTION";
  amount_minor: number;
  reason: string;
  created_at: string;
  created_by_name: string | null;
}

/** POST /api/staff-salaries/{id}/adjustments — a reward or a deduction on an employee's month. */
export function addStaffSalaryAdjustment(
  id: string,
  input: { year: number; month: number; type: "REWARD" | "DEDUCTION"; amount_minor: number; reason: string },
): Promise<{ ok: boolean; id: string }> {
  return apiFetch(`/api/staff-salaries/${id}/adjustments`, { method: "POST", body: JSON.stringify(input) });
}

export function removeStaffSalaryAdjustment(adjustmentId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/staff-salaries/adjustments/${adjustmentId}`, { method: "DELETE" });
}

export function listStaffSalaries(year: number, month: number): Promise<{ year: number; month: number; rows: StaffSalaryRow[] }> {
  return apiFetch(`/api/staff-salaries?year=${year}&month=${month}`);
}

export function setStaffSalaryTransferred(
  id: string,
  input: { year: number; month: number; transferred: boolean },
): Promise<{ ok: boolean; transferred: boolean }> {
  return apiFetch(`/api/staff-salaries/${id}/transfer`, { method: "PATCH", body: JSON.stringify(input) });
}

/** The employee's sign-in login as the detail page shows it. */
export interface StaffLogin {
  has_login: boolean;
  email: string | null;
  is_active: boolean | null;
  role: string | null;
}

export function getStaff(
  id: string,
): Promise<{ staff: StaffRow; login: StaffLogin }> {
  return apiFetch(`/api/staff/${id}`);
}

/**
 * PATCH /api/staff/{id}/login — create the employee's login (email + password required) or change
 * its email / password / role / enabled state. Credentials and state need user.invite server-side,
 * a role change needs role.assign and is clamped to what the caller holds.
 */
export function updateStaffLogin(
  id: string,
  input: {
    email?: string;
    password?: string;
    role?: string;
    is_active?: boolean;
  },
): Promise<{ ok: boolean; created: boolean; changed: string[] }> {
  return apiFetch(`/api/staff/${id}/login`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function createStaff(
  input: StaffInput,
): Promise<{ staffId: string; userId: string | null }> {
  return apiFetch("/api/staff", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateStaff(
  id: string,
  patch: StaffInput,
): Promise<{ ok: boolean; changed: string[] }> {
  return apiFetch(`/api/staff/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deactivateStaff(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/staff/${id}/deactivate`, { method: "POST" });
}

export function reactivateStaff(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/staff/${id}/reactivate`, { method: "POST" });
}

/** Deleted for good: off the archive too, the salaries paid kept (`roster_archive`). */
export function removeStaff(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/staff/${id}`, { method: "DELETE" });
}

// ── Academy roles (custom RBAC) ──────────────────────────────────────────────
// The platform owns the permission catalog; an academy composes its OWN named roles from the
// subset of capabilities it holds and assigns them to staff. Listing is free (to assign STAFF);
// creating/editing roles is plan-gated behind the `custom_roles` capability (402 on a miss).

export interface AcademyRoleSummary {
  /** Present only for custom roles (system roles are addressed by `code`). */
  id?: string;
  /** Stable code stored on the user (system code, or a generated CR_… token). */
  code: string;
  name: string;
  description?: string | null;
  isActive?: boolean;
  /** True for the built-in system roles (OWNER, MANAGER, SUPERVISOR…). */
  system: boolean;
  permissions: string[];
  assignedCount: number;
  /** A shared built-in role this academy may edit for itself (supervisor, accountant, …). */
  editable?: boolean;
  /** This academy has edited the built-in role away from how it ships. */
  tuned?: boolean;
}

/** A starting point for a new custom role — a named set of boxes already ticked. */
export interface AcademyRolePreset {
  /** Stable handle (`manager`, `supervisor`, `accountant`, `customer_service`); the UI keys its copy off it. */
  key: string;
  /** The system role this preset mirrors, when it mirrors one. */
  role?: string;
  permissions: string[];
}

export interface AcademyRolesResponse {
  system: AcademyRoleSummary[];
  custom: AcademyRoleSummary[];
  /** The capability codes the current user is allowed to grant to a custom role. */
  grantable: string[];
  /** Those grantable codes that move or reveal money — marked in the builder. */
  financial?: string[];
  /** Those grantable codes that open a statistics / performance page. */
  statistics?: string[];
  /** The builder's sections (None / View / Manage rows), already narrowed to `grantable`. */
  areas?: AcademyRoleArea[];
  presets?: AcademyRolePreset[];
}

/** One row of the role builder: what an owner thinks in, mapped onto capability codes. */
export interface AcademyRoleArea {
  key: string;
  kind: "operations" | "financial" | "statistics";
  /** Codes "View" grants. Empty when the section has only an on/off (Manage) level. */
  view: string[];
  /** Codes "Manage" adds on top of `view`. Empty for a read-only section. */
  manage: string[];
}

export interface AcademyRoleInput {
  name?: string;
  description?: string | null;
  permissions?: string[];
  is_active?: boolean;
}

export function listAcademyRoles(): Promise<AcademyRolesResponse> {
  return apiFetch("/api/roles");
}

export function createAcademyRole(input: {
  name: string;
  description?: string | null;
  permissions: string[];
}): Promise<{ roleId: string; code: string }> {
  return apiFetch("/api/roles", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateAcademyRole(
  id: string,
  patch: AcademyRoleInput,
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/roles/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteAcademyRole(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/roles/${id}`, { method: "DELETE" });
}

/** Edit a shared built-in role for this academy only: `permissions` is its whole set here. */
export function tuneSystemRole(
  code: string,
  permissions: string[],
): Promise<{ ok: boolean; added: string[]; removed: string[] }> {
  return apiFetch(`/api/roles/system/${code}`, {
    method: "PUT",
    body: JSON.stringify({ permissions }),
  });
}

/** Put a built-in role back exactly as the platform ships it. */
export function resetSystemRole(code: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/roles/system/${code}`, { method: "DELETE" });
}

// ── Specializations (Settings) ───────────────────────────────────────────────

export interface Specialization {
  id: string;
  name: string;
  is_active: boolean;
  sort_order: number;
}

export function listSpecializations(): Promise<{
  specializations: Specialization[];
}> {
  return apiFetch("/api/specializations");
}

export function createSpecialization(
  name: string,
): Promise<{ specializationId: string }> {
  return apiFetch("/api/specializations", {
    method: "POST",
    body: JSON.stringify({ name }),
  });
}

export function updateSpecialization(
  id: string,
  patch: { name?: string; is_active?: boolean; sort_order?: number },
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/specializations/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteSpecialization(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/specializations/${id}`, { method: "DELETE" });
}

// ── Certificate templates (Certificates) ─────────────────────────────────────

/** Editable wording/branding of one certificate template (the design is client-side). */
export interface CertificateContent {
  academyNameEn: string;
  academyNameAr: string;
  titleEn: string;
  titleAr: string;
  presentationEn: string;
  presentationAr: string;
  bodyEn: string;
  bodyAr: string;
  signatoryNameEn: string;
  signatoryNameAr: string;
  signatoryTitleEn: string;
  signatoryTitleAr: string;
  accentColor: string;
  /** An optional second signature (e.g. the class teacher beside the director). */
  signatory2NameEn?: string;
  signatory2NameAr?: string;
  signatory2TitleEn?: string;
  signatory2TitleAr?: string;
  /** Print the academy logo on the certificate. Absent = on. */
  showLogo?: boolean;
}

export interface CertificateTemplate {
  /** A design number from the client's catalogue (`certificate-designs.tsx`). */
  templateNumber: number;
  content: CertificateContent;
  /** The design's own starting wording — what "restore default wording" puts back. */
  defaults: CertificateContent;
  /** The academy has saved this design at least once. */
  customized: boolean;
  updatedAt: string | null;
}

export function listCertificateTemplates(): Promise<{
  templates: CertificateTemplate[];
}> {
  return apiFetch("/api/certificate-templates");
}

export function saveCertificateTemplate(
  templateNumber: number,
  content: Partial<CertificateContent>,
): Promise<{ ok: boolean; content: CertificateContent }> {
  return apiFetch(`/api/certificate-templates/${templateNumber}`, {
    method: "PUT",
    body: JSON.stringify(content),
  });
}

// ── Report card template (the shareable session/trial report image) ──────────

/**
 * The academy's own voice on the report card — the wording that repeats on EVERY card, saved once
 * and poured into all of them. The per-session facts come from the session report; the design
 * lives in `report-card-design.tsx`.
 *
 * Every text field may contain `{academy}`, `{student}` and `{teacher}`, substituted at render
 * time by `fillPlaceholders`.
 */
export interface ReportCardContent {
  headlineAr: string;
  headlineEn: string;
  introAr: string;
  introEn: string;
  championMessageAr: string;
  championMessageEn: string;
  duaAr: string;
  duaEn: string;
  taglineAr: string;
  taglineEn: string;
  accentColor: string;
  /** Which visual register the card speaks in. "joyful" (default) adds the illustration layer —
   *  lanterns, a mushaf, a medal, a balloon, a skyline. "classic" drops it for adult students. */
  cardStyle: "joyful" | "classic";
}

export function getReportCardTemplate(): Promise<{
  content: ReportCardContent;
}> {
  return apiFetch("/api/report-card-template");
}

export function saveReportCardTemplate(
  content: Partial<ReportCardContent>,
): Promise<{ ok: boolean; content: ReportCardContent }> {
  return apiFetch("/api/report-card-template", {
    method: "PUT",
    body: JSON.stringify(content),
  });
}

// ── Lesson report (Settings → Lesson report, the `lesson_report` capability) ──

export interface LessonReportSettings {
  /** Every report field, inactive ones too (so they can be brought back). */
  fields: ReportField[];
  /** The academy's WhatsApp message, with {placeholders}. */
  message: string;
  /** The lesson facts every message can use: academy, teacher, student, day, date, … */
  facts: string[];
  presets: Record<string, { name_ar: string; name_en: string }>;
}

export function getLessonReport(): Promise<LessonReportSettings> {
  return apiFetch("/api/lesson-report");
}

export function saveLessonReportMessage(message: string): Promise<{ ok: boolean }> {
  return apiFetch("/api/lesson-report/message", {
    method: "PUT",
    body: JSON.stringify({ message }),
  });
}

export function previewLessonReport(message: string): Promise<{ text: string }> {
  return apiFetch("/api/lesson-report/preview", {
    method: "POST",
    body: JSON.stringify({ message }),
  });
}

export function applyLessonReportPreset(preset: string): Promise<LessonReportSettings> {
  return apiFetch(`/api/lesson-report/presets/${preset}`, { method: "POST" });
}

// ── Payment Settings (Settings → Payment) ────────────────────────────────────

export type PaymentMethodKey = "WALLET" | "INSTAPAY" | "BANK_TRANSFER" | "PAYPAL" | "OTHER" | "XPAY";

/** Mobile-wallet numbers (Vodafone Cash, Etisalat Cash, …) — up to three. */
export interface WalletConfig {
  numbers: string[];
  holder: string;
  note: string;
}

/** An InstaPay address (name@instapay or a number) and/or a payment link (ipn.eg/S/…). */
export interface InstapayConfig {
  address: string;
  link: string;
  holder: string;
  note: string;
}

export interface BankTransferConfig {
  account_number: string;
  account_holder: string;
  bank_name: string;
  iban: string;
  swift?: string;
  note?: string;
}

export interface PaypalConfig {
  email: string;
  /** Normalised by the API to https://paypal.me/… */
  paypal_me?: string;
  note?: string;
  /** API keys for the automatic checkout (the secret is write-only, never returned). */
  client_id?: string;
  mode: "sandbox" | "live";
}

/** Anything else (Western Union, Wise, …): a title the payer sees and free-text details. */
export interface OtherPaymentConfig {
  title: string;
  details: string;
}

/**
 * What an academy is allowed to know about its own XPay channel. The merchant keys are
 * Super-Admin-provisioned and live in a separate, encrypted table, so nothing secret is
 * reachable from an academy-facing endpoint — only the publishable key and which mode it runs in.
 */
export interface XpayPublicConfig {
  publishable_key: string;
  mode: "test" | "live";
}

export interface PaymentSetting {
  method: PaymentMethodKey;
  is_active: boolean;
  config:
    | WalletConfig
    | InstapayConfig
    | BankTransferConfig
    | PaypalConfig
    | OtherPaymentConfig
    | XpayPublicConfig
    | Record<string, never>;
  /**
   * XPAY only: whether Academiq has provisioned merchant keys for this academy. The academy owns
   * the on/off switch but not the keys, so this is what separates "you can turn card payment on"
   * from "there is nothing to turn on yet" — without revealing anything about the keys themselves.
   */
  configured?: boolean;
  /** PAYPAL only: an API secret is stored (it is never sent back). */
  has_client_secret?: boolean;
}

// ── Academy profile (Settings → General) ─────────────────────────────────────

export interface AcademyProfile {
  id: string;
  name: string;
  timezone: string;
  default_currency: string;
  /** ISO-2, or null when never set. */
  country?: string | null;
  invoice_grouping: string;
  billing_day: number;
  /** What the classification is called; null has always read as LEVEL. */
  level_label?: "LEVEL" | "GRADE" | "YEAR";
  /** What the academy said about online lessons; null = automatic. */
  online_lessons?: boolean | null;
}

export function getAcademyProfile(): Promise<{ academy: AcademyProfile }> {
  return apiFetch("/api/academy");
}

export function updateAcademyProfile(patch: {
  name: string;
  timezone?: string;
  country?: string | null;
  default_currency?: string;
  online_lessons?: boolean | null;
}): Promise<{ ok: boolean }> {
  return apiFetch("/api/academy", {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

// ── Academy controls (Settings → Controls) ───────────────────────────────────

/** Per-academy feature switches. Enforced server-side by trimming the affected role's capabilities. */
export interface AcademyControls {
  /** Teachers see their lessons but cannot add, mark, report on, reschedule or request changes. */
  teacher_lessons_read_only: boolean;
  /** Teachers see the Reschedule action on their lessons (on by default). */
  teacher_can_reschedule: boolean;
  /** Teachers see the "Add class" button for a one-off lesson (on by default). */
  teacher_can_add_lessons: boolean;
  /** Teachers must write the lesson report before they can record a lesson as attended (off by default). */
  teacher_report_required: boolean;
}

export function getAcademyControls(): Promise<{ settings: AcademyControls }> {
  return apiFetch("/api/academy/settings");
}

export function updateAcademyControls(settings: AcademyControls): Promise<{ settings: AcademyControls }> {
  return apiFetch("/api/academy/settings", {
    method: "PUT",
    body: JSON.stringify(settings),
  });
}

// ── Export data + Admins (Settings → Account & data) ─────────────────────────

/** A bilingual label as the API sends it; the web picks the side for the current locale. */
export interface BilingualLabel {
  en: string;
  ar: string;
}

/** One sheet on offer in the export picker. */
export interface ExportDataset {
  key: string;
  title: BilingualLabel;
  count: number;
}

/** How a column's cells read: money arrives in major units, `enum` cells carry a code. */
export type ExportColumnType = "text" | "number" | "money" | "date" | "bool" | "enum";

export interface ExportColumn {
  key: string;
  label: BilingualLabel;
  type: ExportColumnType;
  width: number;
  /** For `enum` columns: coded value → its label. */
  labels?: Record<string, BilingualLabel>;
}

/** One sheet, rows positional in `columns` order. */
export interface ExportSheet {
  key: string;
  title: BilingualLabel;
  columns: ExportColumn[];
  rows: Array<Array<string | number | boolean | null>>;
}

export function getExportDatasets(): Promise<{ datasets: ExportDataset[] }> {
  return apiFetch("/api/academy/export");
}

export function getExportSheet(key: string): Promise<ExportSheet> {
  return apiFetch(`/api/academy/export/${encodeURIComponent(key)}`);
}

/** A full-access login of this academy (ACADEMY_OWNER). */
export interface AcademyAdmin {
  id: string;
  fullName: string;
  email: string;
  isActive: boolean;
  lastLoginAt: string | null;
  createdAt: string | null;
  isYou: boolean;
}

export function listAcademyAdmins(): Promise<{ admins: AcademyAdmin[] }> {
  return apiFetch("/api/academy/admins");
}

export function createAcademyAdmin(body: { full_name: string; email: string; password: string }): Promise<{ id: string }> {
  return apiFetch("/api/academy/admins", { method: "POST", body: JSON.stringify(body) });
}

export function updateAcademyAdmin(id: string, body: { password?: string; is_active?: boolean }): Promise<{ ok: true }> {
  return apiFetch(`/api/academy/admins/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(body) });
}

// ── WhatsApp number (Settings → WhatsApp) ────────────────────────────────────

/**
 * The academy's own WhatsApp pairing. `state` is the gateway's: connected | qr | connecting |
 * disconnected | logged_out, or `unknown` when the service could not be reached. `qr` is set only
 * while a pairing code is showing.
 */
export interface AcademyWhatsApp {
  state: string;
  qr: string | null;
  phone: string | null;
  last_connected_at: string | null;
}

export function getAcademyWhatsApp(): Promise<AcademyWhatsApp> {
  return apiFetch("/api/academy/whatsapp");
}

/** Start pairing. Safe to repeat: a live connection comes back as it is, never replaced. */
export function connectAcademyWhatsApp(): Promise<AcademyWhatsApp> {
  return apiFetch("/api/academy/whatsapp/connect", { method: "POST" });
}

export function logoutAcademyWhatsApp(): Promise<AcademyWhatsApp> {
  return apiFetch("/api/academy/whatsapp/logout", { method: "POST" });
}

// ── Booked calls and Acadmyq's own WhatsApp number (Super Admin → demo requests) ─────────────────

export interface PlatformWhatsApp extends AcademyWhatsApp {
  /** Where the office hears about bookings, E.164. */
  notify_phone: string | null;
}

export function getPlatformWhatsApp(): Promise<PlatformWhatsApp> {
  return apiFetch("/api/admin/platform-whatsapp");
}

export function connectPlatformWhatsApp(): Promise<PlatformWhatsApp> {
  return apiFetch("/api/admin/platform-whatsapp/connect", { method: "POST" });
}

export function logoutPlatformWhatsApp(): Promise<PlatformWhatsApp> {
  return apiFetch("/api/admin/platform-whatsapp/logout", { method: "POST" });
}

export function setPlatformNotifyPhone(phone: string): Promise<{ notify_phone: string | null }> {
  return apiFetch("/api/admin/platform-whatsapp/notify", {
    method: "PUT",
    body: JSON.stringify({ phone }),
  });
}

export function testPlatformWhatsApp(): Promise<{ sent: boolean }> {
  return apiFetch("/api/admin/platform-whatsapp/test", { method: "POST" });
}

export interface DemoBooking {
  id: string;
  /** Unix seconds. */
  at: number;
  way: "CALL" | "MEETING";
  phone: string;
  meeting_url: string | null;
  name: string;
  product: string;
  message: string | null;
  /** The visitor's latest WhatsApp message and how it went; null when none was due. */
  message_kind: "BOOKED" | "MOVED" | "LINK" | "DAY_BEFORE" | "HOUR_BEFORE" | null;
  message_status: "PENDING" | "SENDING" | "SENT" | "FAILED" | "EXPIRED" | null;
  message_delivered: boolean | null;
}

export function listDemoBookings(): Promise<{ bookings: DemoBooking[] }> {
  return apiFetch("/api/admin/demo-bookings");
}

/** A demo agreed with someone by phone or WhatsApp. `consent`: they agreed to be written to about it. */
export function createDemoBooking(booking: {
  name: string;
  phone: string;
  product: DemoRequestProduct;
  way: DemoBooking["way"];
  /** One of the open times, in Unix seconds. */
  at: number;
  note: string | null;
  consent: boolean;
}): Promise<{ bookings: DemoBooking[] }> {
  return apiFetch("/api/admin/demo-bookings", { method: "POST", body: JSON.stringify(booking) });
}

export interface DemoSlot {
  /** Unix seconds. */
  at: number;
  booked: boolean;
}

export function listDemoSlots(): Promise<{ slots: DemoSlot[] }> {
  return apiFetch("/api/admin/demo-slots");
}

/** Open a half hour for demos, or withdraw one nobody has booked. */
export function changeDemoSlot(at: number, remove: boolean): Promise<{ slots: DemoSlot[] }> {
  return apiFetch("/api/admin/demo-slots", { method: "POST", body: JSON.stringify({ at, remove }) });
}

export function moveDemoBooking(id: string, at: number): Promise<{ bookings: DemoBooking[] }> {
  return apiFetch(`/api/admin/demo-bookings/${id}/move`, {
    method: "POST",
    body: JSON.stringify({ at }),
  });
}

export function cancelDemoBooking(id: string): Promise<{ bookings: DemoBooking[] }> {
  return apiFetch(`/api/admin/demo-bookings/${id}/cancel`, { method: "POST" });
}

export function setDemoBookingLink(
  id: string,
  url: string | null,
): Promise<{ bookings: DemoBooking[] }> {
  return apiFetch(`/api/admin/demo-bookings/${id}/link`, {
    method: "PUT",
    body: JSON.stringify({ url }),
  });
}

// ── Payment Settings (Settings → Payment) ────────────────────────────────────

export function listPaymentSettings(): Promise<{
  payment_settings: PaymentSetting[];
}> {
  return apiFetch("/api/payment-settings");
}

export function savePaymentSetting(
  method: PaymentMethodKey,
  payload: { is_active: boolean; config?: object },
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/payment-settings/${method}`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

// ── XPay provisioning (Super Admin → client → Payments) ──────────────────────

export type XpayMode = "test" | "live";

/**
 * One environment's stored credentials as the panel sees them. Note what is NOT here: the secret key
 * and the webhook signing secret. They are write-only by design — the API stores them encrypted and
 * only ever returns the last four characters so an admin can tell which key is loaded.
 */
export interface XpayModeState {
  configured: boolean;
  publishable_key: string | null;
  secret_last4: string | null;
  webhook_last4: string | null;
  has_webhook_secret: boolean;
  updated_at: string | null;
}

/**
 * A client holds both key sets at once; `mode` says which one every payment path resolves. Going
 * live is a one-field flip, and dropping back to test to reproduce a problem loses nothing.
 */
export interface XpaySettings {
  is_active: boolean;
  configured: boolean;
  mode: XpayMode;
  modes: Record<XpayMode, XpayModeState>;
  /** Paste this into the client's XPay dashboard → Developers → Webhooks. */
  webhook_url: string;
}

export interface XpayKeyInput {
  publishable_key?: string;
  secret_key?: string;
  webhook_secret?: string;
}

export function getClientXpay(
  clientId: string,
): Promise<{ xpay: XpaySettings }> {
  return apiFetch(`/api/admin/clients/${clientId}/payments/xpay`);
}

/** Blank `secret_key` / `webhook_secret` keep whatever is already stored for that environment. */
export function saveClientXpay(
  clientId: string,
  payload: {
    is_active: boolean;
    mode: XpayMode;
    test?: XpayKeyInput;
    live?: XpayKeyInput;
  },
): Promise<{ xpay: XpaySettings }> {
  return apiFetch(`/api/admin/clients/${clientId}/payments/xpay`, {
    method: "PUT",
    body: JSON.stringify(payload),
  });
}

/** Omit `mode` to check whichever environment is currently in force. */
export function testClientXpay(
  clientId: string,
  mode?: XpayMode,
): Promise<{
  ok: boolean;
  status: number | null;
  message: string;
  mode: XpayMode;
}> {
  return apiFetch(`/api/admin/clients/${clientId}/payments/xpay/test`, {
    method: "POST",
    body: JSON.stringify(mode ? { mode } : {}),
  });
}

// ── Client custom domains (docs/custom-domains) ───────────────────────────────

/** Which product a domain serves — the per-domain answer to "what owns `/` on this host". */
export type ClientDomainKind = "MANAGEMENT" | "LMS";

/**
 * The lifecycle of an address, and the only thing the panel really has to get across:
 *
 *   PENDING_DNS → the record is not pointing at us yet (or is behind someone else's proxy)
 *   VERIFIED    → DNS is right; waiting for a certificate
 *   ISSUING     → certbot is running
 *   LIVE        → the client's address works
 *   FAILED      → issuance failed; `last_error` says why
 */
export type ClientDomainStatus =
  | "PENDING_DNS"
  | "VERIFIED"
  | "ISSUING"
  | "LIVE"
  | "FAILED";

export interface ClientDomain {
  id: string;
  host: string;
  kind: ClientDomainKind;
  status: ClientDomainStatus;
  is_primary: boolean;
  /** Why it is not moving forward — shown verbatim, because it is what to read out on the phone. */
  last_error: string | null;
  last_checked_at: string | null;
  verified_at: string | null;
  issued_at: string | null;
  url: string;
}

export interface ClientDomains {
  /** `CUSTOM_DOMAINS_ENABLED` on the API. Off ⇒ the card explains itself and writes are refused. */
  enabled: boolean;
  /** The DNS records to dictate to the client. */
  instructions: { origin_ip: string; cname_target: string | null };
  /** The platform handle these addresses resolve TO — a custom domain never replaces it. */
  subdomain: string | null;
  domains: ClientDomain[];
}

export function getClientDomains(clientId: string): Promise<ClientDomains> {
  return apiFetch(`/api/admin/clients/${clientId}/domains`);
}

export function addClientDomain(
  clientId: string,
  payload: { host: string; kind: ClientDomainKind },
): Promise<ClientDomains> {
  return apiFetch(`/api/admin/clients/${clientId}/domains`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

/** Re-run the DNS check now instead of waiting for the ten-minute sweep. */
export function verifyClientDomain(
  clientId: string,
  domainId: string,
): Promise<ClientDomains> {
  return apiFetch(`/api/admin/clients/${clientId}/domains/${domainId}/verify`, {
    method: "POST",
  });
}

/** Make this the address links are BUILT from (emails, WhatsApp, payment returns). */
export function setClientDomainPrimary(
  clientId: string,
  domainId: string,
): Promise<ClientDomains> {
  return apiFetch(
    `/api/admin/clients/${clientId}/domains/${domainId}/primary`,
    {
      method: "POST",
    },
  );
}

export function removeClientDomain(
  clientId: string,
  domainId: string,
): Promise<ClientDomains> {
  return apiFetch(`/api/admin/clients/${clientId}/domains/${domainId}`, {
    method: "DELETE",
  });
}

// ── Teacher reports (internal performance notes ABOUT a teacher) ──────────────

export type TeacherReportKind = "NOTE" | "INCIDENT" | "PRAISE";

export interface TeacherReport {
  id: string;
  kind: TeacherReportKind;
  body: string;
  author_user_id: string | null;
  author_name: string | null;
  created_at: string;
}

export function listTeacherReports(
  teacherId: string,
): Promise<{ reports: TeacherReport[] }> {
  return apiFetch(`/api/teachers/${teacherId}/reports`);
}

export function createTeacherReport(
  teacherId: string,
  input: { kind: TeacherReportKind; body: string },
): Promise<{ reportId: string }> {
  return apiFetch(`/api/teachers/${teacherId}/reports`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function deleteTeacherReport(
  teacherId: string,
  reportId: string,
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/teachers/${teacherId}/reports/${reportId}`, {
    method: "DELETE",
  });
}

// ── Students, subscriptions & teacher assignment (Sprint 4 §8) ───────────────

export interface StudentRow {
  id: string;
  full_name: string;
  whatsapp_phone: string | null;
  /** An optional second number — contact only; messages go to `whatsapp_phone`. */
  secondary_phone?: string | null;
  country: string | null;
  status: string | null;
  is_self_guardian: boolean;
  guardian_id: string;
  guardian_name: string | null;
  /** The parent's WhatsApp — the number to reach a child who has none of their own. */
  guardian_phone?: string | null;
  /** Set while the family is suspended — the child is paused with it. */
  family_suspended_at?: string | null;
  /** A centre's level / grade (levels-api); null for a student — or an academy — without one. */
  level_id?: string | null;
  level_name?: string | null;
  subscription_id: string | null;
  price_minor: number | null;
  price_currency: string | null;
  price_basis: string | null;
  plan_label: string | null;
  sessions_per_month: number | null;
  /** Length of one lesson; when set, `sessions_per_month` counts lessons (else hours). */
  lesson_minutes?: number | null;
  start_date: string | null;
  subscription_status: string | null;
  /** The first of the student's teachers (oldest link); null when they have none. */
  teacher_id: string | null;
  /** Every teacher's name, joined — for places that print one line. */
  teacher_name: string | null;
  /** All of the student's current teachers, each with the course they teach. */
  teachers?: StudentTeacherSummary[];
  deleted_at: string | null;
  /** A stopped student's return date (YYYY-MM-DD): they come back by themselves that day. */
  resume_on?: string | null;
  created_at: string;
  /** The login that added this row (from the audit trail); null for imports and old rows. */
  added_by_user_id?: string | null;
  added_by_name?: string | null;
}

/** One of a student's teachers as list rows carry it. */
export interface StudentTeacherSummary {
  teacher_id: string;
  teacher_name: string | null;
  course: string | null;
}

/** One of a student's current teachers (GET /api/students/{id} → teachers). */
export interface StudentTeacherLink extends StudentTeacherSummary {
  started_at: string;
}

/** A teacher to link on create / PUT /students/{id}/teachers. Blank course = none. */
export interface StudentTeacherInput {
  teacher_id: string;
  course?: string | null;
}

export interface SubscriptionInput {
  plan_label: string;
  sessions_per_month?: number | null;
  /** Length of one lesson — with it, `sessions_per_month` is the number of lessons a month. */
  lesson_minutes?: number | null;
  price_minor: number;
  currency?: string | null;
  /**
   * PER_PACKAGE switches the student onto the hour-block billing mode (docs/lesson-packages):
   * the monthly invoice stops running for them and `price_minor` becomes the DEFAULT hourly
   * rate used to pre-fill their next package. The two clocks are mutually exclusive.
   * FREE: lessons are recorded and paid to the teacher, but no invoice is ever opened.
   */
  price_basis?: "PER_SESSION" | "PER_MONTH" | "PER_HOUR" | "PER_PACKAGE" | "FREE";
  start_date: string;
  /**
   * Also re-price the sessions already billed onto this student's OPEN invoices at the new
   * rate — the correction path for a price that was entered wrong. Off by default so a genuine
   * mid-term rate change never retroactively re-bills lessons taught at the old rate. Closed and
   * paid invoices are never touched.
   */
  reprice_open?: boolean;
  /**
   * A package student's new hourly rate also re-prices their UNPAID packages and those bills (the
   * rate form asks "the old due packages too, or new ones only?"). Off = new packages only.
   */
  reprice_packages?: boolean;
}

/** What a reprice would recalculate (GET /api/students/{id}/subscription/reprice-preview). */
export interface RepricePreview {
  sessions: number;
  invoices: number;
  /** A package student's unpaid blocks a new hourly rate could re-price (package.manage only). */
  packages?: RepriceablePackage[];
  /** Unpaid blocks that cannot move — money already paid on the bill, or a bill shared with another. */
  packages_blocked?: Array<RepriceablePackage & { reason: "PARTLY_PAID" | "SHARED_BILL" }>;
}

export interface RepriceablePackage {
  id: string;
  sequence_no: number;
  label: string;
  status: string;
  minutes_total: number;
  price_minor: number;
  hourly_rate_minor: number;
  currency: string;
}

export interface StudentInput {
  full_name?: string;
  whatsapp_phone?: string | null;
  secondary_phone?: string | null;
  country?: string | null;
  status?: string | null;
  notes?: string | null;
  is_self_guardian?: boolean;
  guardian_id?: string | null;
  /** A centre's level / grade — one of the academy's active levels (levels-api). */
  level_id?: string | null;
  /**
   * Create only, instead of `guardian_id`: no parent on file yet, so they are created in the same
   * save. Needs `guardian.create`.
   */
  new_guardian?: {
    full_name: string;
    whatsapp_phone: string;
    secondary_phone?: string | null;
    country?: string | null;
    currency?: string | null;
  };
  currency?: string | null;
  teacher_id?: string | null;
  /** Create only: every teacher the student starts with, one per course. */
  teachers?: StudentTeacherInput[];
  /**
   * The monthly terms — or, for a learning centre, the private subscription to sell in the same save
   * (`SellTerms`, docs/centre-profile/01 "API contract": SellInput without the student). The server
   * tells the two apart by the `centre` switch.
   */
  subscription?: SubscriptionInput | import("@/lib/subscriptions-api").SellTerms;
  /**
   * Put the new student straight onto a lesson package instead of monthly billing — the other
   * clock, chosen at creation. The server opens the package in the same request (which also
   * creates their PER_PACKAGE subscription), so they are on /packages the moment they exist.
   * Mutually exclusive with `subscription`; needs `package.manage` and the invoicing entitlement.
   */
  package?: {
    label: string;
    hours: number;
    price_minor: number;
    currency?: string;
    bill_timing?: PackageBillTiming;
    starts_on?: string;
    expires_on?: string | null;
    /** "First package already paid": the package's bill is marked paid, never listed as due. */
    paid_first?: boolean;
    /** The hand-made bill raised for it before the student was added: it becomes the package's. */
    paid_invoice_id?: string;
    /** How the money came in, when a payment has to be recorded. */
    paid_method?: "CASH" | "BANK_TRANSFER" | "OTHER";
  };
}

export interface StudentDetail {
  student: Record<string, unknown> & {
    id: string;
    full_name: string;
    guardian_id: string;
    is_self_guardian: boolean;
    status: string | null;
  };
  guardian: GuardianRow | null;
  subscription:
    | (Record<string, unknown> & {
        id: string;
        price_minor: number;
        currency: string;
        price_basis: string;
        plan_label: string;
        sessions_per_month: number | null;
        lesson_minutes?: number | null;
        start_date: string;
      })
    | null;
  /** Every current teacher, oldest first. A student may have several — one per course. */
  teachers: StudentTeacherLink[];
  /** The first of `teachers` (kept for callers that want one default). */
  currentTeacher: StudentTeacherLink | null;
  /** TRIAL_BOOKED students only: true once the trial session has been recorded (attended/
   *  cancelled/…), so the profile can advance its setup call-to-action to "activate". */
  trialResolved?: boolean;
}

export interface TeacherAssignmentHistoryItem {
  id: string;
  teacher_id: string;
  teacher_name: string | null;
  course?: string | null;
  started_at: string;
  ended_at: string | null;
}

export function listStudents(
  q: DataTableQuery = {},
): Promise<ListResult<StudentRow>> {
  return apiFetch(`/api/students${toQueryString(q)}`);
}

export function getStudent(id: string): Promise<StudentDetail> {
  return apiFetch(`/api/students/${id}`);
}

export function createStudent(input: StudentInput): Promise<{
  studentId: string;
  guardianId: string;
  /** Set when `package` was sent: the package the save opened. */
  packageId?: string | null;
  packageInvoiceId?: string | null;
  /** A centre: set when `subscription` carried a block to sell — the subscription the save opened. */
  subscriptionId?: string | null;
}> {
  return apiFetch("/api/students", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateStudent(
  id: string,
  patch: StudentInput,
): Promise<{ ok: boolean; changed: string[]; charges?: CarriedCharges }> {
  return apiFetch(`/api/students/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

/** Send after a child what another family's bills still hold for them. */
export function carryStudentCharges(
  id: string,
  fromGuardianId?: string,
): Promise<{ charges: CarriedCharges }> {
  return apiFetch(`/api/students/${id}/carry-charges`, {
    method: "POST",
    body: JSON.stringify({ from_guardian_id: fromGuardianId ?? null }),
  });
}

/**
 * Stop a student. With `resumeOn` (YYYY-MM-DD, after today) they come back by themselves on that
 * day; without it they stay stopped until reactivated. Either way coming back restores the
 * subscription, teacher and timetable the stop ended.
 */
export function deactivateStudent(
  id: string,
  reason?: "GRADUATED" | "WITHDRAWN",
  resumeOn?: string | null,
): Promise<{ ok: boolean }> {
  const body = { ...(reason ? { reason } : {}), ...(resumeOn ? { resume_on: resumeOn } : {}) };
  return apiFetch(`/api/students/${id}/deactivate`, {
    method: "POST",
    body: Object.keys(body).length > 0 ? JSON.stringify(body) : undefined,
  });
}

export function reactivateStudent(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/students/${id}/reactivate`, { method: "POST" });
}

/**
 * DELETE /api/students/{id} — "remove from the system". A recoverable soft-delete: the record
 * and its history are retained server-side and can be restored (reactivate). Returns a message
 * confirming the removal is reversible.
 */
export function deleteStudent(
  id: string,
): Promise<{ ok: boolean; recoverable: boolean; message: string }> {
  return apiFetch(`/api/students/${id}`, { method: "DELETE" });
}

export function setSubscription(
  studentId: string,
  input: SubscriptionInput,
): Promise<{
  subscriptionId: string;
  repriced: RepricePreview;
  repriced_packages?: Array<{ id: string; sequence_no: number; before_minor: number; after_minor: number }>;
}> {
  return apiFetch(`/api/students/${studentId}/subscription`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

/** How many billed sessions on how many OPEN invoices a reprice would recalculate. */
export function getRepricePreview(studentId: string): Promise<RepricePreview> {
  return apiFetch(`/api/students/${studentId}/subscription/reprice-preview`);
}

/** The student's running month (academy time): lessons against the quota, the bill, the family's debt. */
export interface StudentMonth {
  /** "YYYY-MM". */
  month: string;
  lessons: {
    /** Billable to the student — the same matrix the invoice uses. */
    taught: number;
    taught_minutes: number;
    cancelled: number;
    upcoming: number;
    /** Past, and nobody marked them yet. */
    unmarked: number;
  };
  next_lesson_at: string | null;
  /** This month's lesson bill — maybe the family's (`shared`). Null when nothing was billed, or money is hidden. */
  bill: {
    id: string;
    status: string;
    state: "PAID" | "PARTIAL" | "UNPAID";
    currency: string;
    total_minor: number;
    own_minor: number;
    paid_minor: number;
    due_minor: number;
    shared: boolean;
    url: string;
  } | null;
  /** Every unpaid bill of the family, per currency; empty when nothing is due or money is hidden. */
  family_due: { currency: string; due_minor: number }[];
}

export function getStudentMonth(studentId: string): Promise<StudentMonth> {
  return apiFetch(`/api/students/${studentId}/subscription/month`);
}

export function changeSubscriptionPrice(
  studentId: string,
  input: {
    price_minor: number;
    currency?: string;
    price_basis?: "PER_SESSION" | "PER_MONTH" | "PER_HOUR" | "PER_PACKAGE";
    reprice_open?: boolean;
  },
): Promise<{ ok: boolean; repriced: RepricePreview }> {
  return apiFetch(`/api/students/${studentId}/subscription/price`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

/**
 * Replace one of the student's teachers from a date. The newcomer takes over the leaving
 * teacher's course and timetable. `replaces_teacher_id` is required once the student has more
 * than one teacher.
 */
export function reassignTeacher(
  studentId: string,
  input: {
    teacher_id: string;
    replaces_teacher_id?: string;
    effective_date?: string;
  },
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/students/${studentId}/teacher`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/**
 * The student's whole set of teachers. Teachers left out are removed — their link closes and
 * their timetable with this student ends (future unmarked lessons go; history stays).
 */
export function setStudentTeachers(
  studentId: string,
  input: { teachers: StudentTeacherInput[]; effective_date?: string },
): Promise<{
  ok: boolean;
  added: string[];
  removed: string[];
  timetables_ended: number;
  lessons_removed: number;
}> {
  return apiFetch(`/api/students/${studentId}/teachers`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function getTeacherHistory(
  studentId: string,
): Promise<{ history: TeacherAssignmentHistoryItem[] }> {
  return apiFetch(`/api/students/${studentId}/teacher-history`);
}

// ── Scheduling & sessions (Sprint 5 §8) ──────────────────────────────────────

/** A per-weekday slot of a recurring schedule (local wall-clock + duration). */
export interface ScheduleSlot {
  id?: string;
  weekday: number; // 0=Sun … 6=Sat
  start_time_local: string; // "17:00" or "17:00:00"
  duration_minutes: number;
  /** The subject its lessons are for, when the teacher teaches this student two. */
  course?: string | null;
  /**
   * The same slot read on the ACADEMY's clock today (reads only). Equal to its own day and time
   * unless the timetable is tied to a student's country.
   */
  academy_weekday?: number;
  academy_time?: string;
}

export interface Schedule {
  id: string;
  student_id: string;
  teacher_id: string;
  timezone: string;
  /** Local `Y-m-d` the timetable starts producing lessons. */
  start_date: string | null;
  is_active: boolean;
  version: number;
}

export interface ScheduleInput {
  timezone?: string;
  teacher_id?: string | null;
  /**
   * Local `Y-m-d` the timetable starts producing lessons. May be in the past — that is how a
   * student enrolled on the 1st and entered on the 20th gets the three weeks already taught.
   * Omitted, the server falls back to the student's subscription start date, then to today.
   */
  start_date?: string;
  slots: ScheduleSlot[];
}

/** Counts returned by every generation run (idempotent: re-running yields 0/0). */
export interface GenerateCounts {
  created: number;
  removed: number;
}

/** A soft, non-blocking guidance warning surfaced on create/reschedule (§3.7). */
export interface SchedulingWarning {
  type: "conflict" | "availability";
  message: string;
  detail?: unknown;
}

/** One materialised occurrence as the calendar feed returns it (UTC instant). */
export interface CalendarSession {
  id: string;
  student_id: string;
  teacher_id: string;
  schedule_id: string | null;
  scheduled_at_utc: string;
  duration_minutes: number;
  status: SessionStatus;
  status_reason: string | null;
  original_session_id: string | null;
  /** The family pays for it — on a cancelled lesson, that it was charged to the student anyway. */
  billed?: boolean;
  student_name: string | null;
  teacher_name: string | null;
  /**
   * Set ONLY on a trial folded into the feed so the calendar views can paint it at its hour
   * (see `CalendarTrial`). Its presence is what marks the event as not-a-session: no attendance,
   * no reschedule-by-drag, no cancel — those belong to lessons and, for a trial, to the Trials
   * page. A real session never carries it.
   */
  trial?: CalendarTrial;
  /**
   * Set ONLY on a group-class lesson folded into the feed (docs/groups). Like a trial it is not a
   * session: one block for the whole class, never dragged, and its sheet lives on the group page.
   */
  group?: CalendarGroupLesson;
  /**
   * Set ONLY on a timetable hour of an academy that types its lessons by hand (`manual_lessons`).
   * It is information, not a lesson: there is no row behind it, so nothing is marked, moved,
   * cancelled or billed from it — the office reads the day from it and types what really happened.
   */
  plan?: CalendarPlanned;
}

/**
 * A timetable hour as the calendar feed returns it for a by-hand academy: what the weekly timetable
 * says will happen, never a lesson row. Its id is made up (`plan:<slot>:<date>`).
 */
export interface CalendarPlanned {
  id: string;
  schedule_id: string;
  slot_id: string;
  student_id: string;
  teacher_id: string;
  student_name: string | null;
  teacher_name: string | null;
  course: string | null;
  scheduled_at_utc: string;
  duration_minutes: number;
}

/** A group-class lesson as the calendar feed returns it — ONE event however many students sit in it. */
export interface CalendarGroupLesson {
  id: string;
  group_id: string;
  group_name: string;
  level: string | null;
  mode: "ONLINE" | "OFFLINE";
  location: string | null;
  teacher_id: string;
  teacher_name: string | null;
  scheduled_at_utc: string;
  duration_minutes: number;
  status: "SCHEDULED" | "HELD" | "CANCELLED";
  cancel_reason: string | null;
  is_extra: boolean;
  /** Students the lesson expects (members covering its date). */
  member_count: number;
}

/**
 * A booked trial as the calendar feed returns it. It is deliberately NOT a session: the person
 * may not be a student yet, so none of the session actions (attendance, reschedule, cancel)
 * apply — the calendar paints it so the hour is visibly taken, and the Trials page is where it
 * is managed. Only SCHEDULED trials travel in this feed.
 */
export interface CalendarTrial {
  id: string;
  teacher_id: string;
  student_id: string | null;
  lead_id: string | null;
  scheduled_at_utc: string;
  duration_minutes: number;
  status: "SCHEDULED";
  teacher_name: string | null;
  student_name: string | null;
  crm_lead_name: string | null;
  lead_name: string | null;
  /** Who the hour is for — student, CRM lead, or the inline prospect, in that order. */
  display_name: string | null;
}

/** One student's active weekly timetable as the roster endpoint returns it (period-independent). */
export interface TimetableSummary {
  schedule_id: string;
  student_id: string;
  student_name: string | null;
  teacher_id: string;
  teacher_name: string | null;
  /** The course this teacher teaches the student, if one was named. */
  course?: string | null;
  timezone: string;
  /** The country that clock belongs to (ISO-2), when it is a country's. */
  timezone_country?: string | null;
  /** Local `Y-m-d` the timetable starts producing lessons. */
  start_date: string | null;
  slots: ScheduleSlot[];
}

/** Every active timetable in the academy (Owner/Super-Admin: all; Teacher: own students). */
export function listTimetables(): Promise<{ timetables: TimetableSummary[]; academy_timezone?: string }> {
  return apiFetch(`/api/timetables`);
}

/** Which teacher's timetable: needed once a student has more than one teacher. */
function teacherQuery(teacherId?: string): string {
  return teacherId ? `?teacher_id=${encodeURIComponent(teacherId)}` : "";
}

export function getStudentSchedule(
  studentId: string,
  teacherId?: string,
): Promise<{
  schedule: Schedule | null;
  slots: ScheduleSlot[];
  /** The lesson length the student's price assumes, when it names one. */
  lesson_minutes?: number | null;
  /** The subjects open under this teacher. With two or more, each slot says which it is. */
  subjects?: string[];
  /** The academy's clock, and the student's own when they live in another country. */
  academy_timezone?: string;
  student_country?: string | null;
  student_timezone?: string | null;
}> {
  return apiFetch(`/api/students/${studentId}/schedule${teacherQuery(teacherId)}`);
}

export function putStudentSchedule(
  studentId: string,
  input: ScheduleInput,
): Promise<{ scheduleId: string; generated: GenerateCounts }> {
  return apiFetch(`/api/students/${studentId}/schedule`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function deleteStudentSchedule(
  studentId: string,
  teacherId?: string,
): Promise<{ ok: boolean; generated: GenerateCounts }> {
  return apiFetch(`/api/students/${studentId}/schedule${teacherQuery(teacherId)}`, {
    method: "DELETE",
  });
}

export interface CalendarQuery {
  from: string; // Y-m-d
  to: string; // Y-m-d
  teacherId?: string;
  studentId?: string;
}

export function getCalendar(q: CalendarQuery): Promise<{
  sessions: CalendarSession[];
  trials: CalendarTrial[];
  /** Absent/empty unless the academy holds the `groups` feature. */
  group_lessons?: CalendarGroupLesson[];
  /** Timetable hours, shown as information. Absent/empty unless the academy types its lessons by hand. */
  planned?: CalendarPlanned[];
  from: string;
  to: string;
}> {
  const params = new URLSearchParams({ from: q.from, to: q.to });
  if (q.teacherId) params.set("teacherId", q.teacherId);
  if (q.studentId) params.set("studentId", q.studentId);
  return apiFetch(`/api/calendar?${params.toString()}`);
}

export interface SessionInput {
  student_id: string;
  teacher_id?: string | null;
  scheduled_at_utc?: string;
  local_datetime?: string;
  timezone?: string;
  duration_minutes: number;
}

export function createSession(
  input: SessionInput,
): Promise<{ sessionId: string; warnings: SchedulingWarning[] }> {
  return apiFetch("/api/sessions", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export interface RescheduleInput {
  scheduled_at_utc?: string;
  local_datetime?: string;
  timezone?: string;
  duration_minutes?: number;
  reason?: string;
}

export function rescheduleSession(
  sessionId: string,
  input: RescheduleInput,
): Promise<{
  sessionId: string;
  originalSessionId: string;
  warnings: SchedulingWarning[];
}> {
  return apiFetch(`/api/sessions/${sessionId}/reschedule`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** How much of a cancelled/free lesson the teacher is paid: a quarter, a half or all of it. */
export type TeacherPayPercent = 25 | 50 | 100;

export function cancelSession(
  sessionId: string,
  input: {
    cancelled_by: "teacher" | "student";
    reason?: string;
    charge_student?: boolean;
    pay_teacher?: boolean;
    /** Share of the lesson the teacher is paid when pay_teacher is true (default 100). */
    teacher_pay_percent?: TeacherPayPercent;
  },
): Promise<{ ok: boolean; status: string; billed?: boolean }> {
  return apiFetch(`/api/sessions/${sessionId}/cancel`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/**
 * POST /api/sessions/{id}/cancellation-request — a teacher (who no longer cancels directly)
 * asks the owner to cancel a class; the session stays SCHEDULED until the owner decides.
 */
export function requestCancellation(
  sessionId: string,
  input: { cancelled_by: "teacher" | "student"; reason?: string },
): Promise<{ requestId: string; status: "PENDING" }> {
  return apiFetch(`/api/sessions/${sessionId}/cancellation-request`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/**
 * POST /api/sessions/{id}/free-request — a teacher asks to mark a lesson FREE. Like a cancellation
 * the session stays SCHEDULED; the owner approves it (deciding the billing) from the Notifications
 * "Classes" queue.
 */
export function requestFree(
  sessionId: string,
  input: { reason?: string } = {},
): Promise<{ requestId: string; status: "PENDING" }> {
  return apiFetch(`/api/sessions/${sessionId}/free-request`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function generateSessions(
  input: { from?: string; to?: string } = {},
): Promise<{ generated: GenerateCounts }> {
  return apiFetch("/api/admin/generate-sessions", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/*
| Attendance & custom reports (Sprint 6 §8). The attendance outcome fires the billing hook
| server-side; the report engine renders the academy's report_field_definitions and stores
| values keyed by field key. Transport only — all rules live in the API.
*/

/** The billing/payout verdict the API derives from a status via the single classify() (§4). */
export interface SessionClassification {
  billableToStudent: boolean;
  countsForTeacher: boolean;
}

/** One session with its billing-relevant fields (GET /api/sessions/{id}). */
export interface SessionDetail {
  id: string;
  student_id: string;
  teacher_id: string;
  student_name: string | null;
  teacher_name: string | null;
  academy_name: string | null;
  scheduled_at_utc: string;
  duration_minutes: number;
  /** The lesson's number for the report card's "Lesson #", counted inside the block the family
   *  is billed for — their lesson package, or failing that the calendar month in the academy's
   *  timezone. Null while the session is still scheduled or was cancelled: nothing was delivered,
   *  so it has no number yet. */
  session_number: number | null;
  /** Which block `session_number` counts within, so the card can say "3" of WHAT. Null exactly
   *  when `session_number` is. */
  session_number_scope: "PACKAGE" | "MONTH" | null;
  status: SessionStatus;
  status_reason: string | null;
  billed: boolean;
  outcome_set_at: string | null;
  /** The office recorded this outcome and the caller is a teacher: read-only for them. */
  outcome_locked?: boolean;
  /** First "Following" click on this lesson (see PendingSession). */
  followed_at?: string | null;
  followed_by_user_id?: string | null;
  followed_by_name?: string | null;
  /** How many lessons it takes off a block counted in lessons: 1, or 2 for a double lesson. */
  package_lessons?: number;
  /** Its block counts lessons, not minutes (a centre, or `packages_in_lessons`). */
  counts_in_lessons?: boolean;
  classification: SessionClassification;
  /** A teacher-raised cancellation awaiting owner approval. The session stays SCHEDULED while
   *  this is present; null once there is no PENDING request (approved, rejected, or never raised). */
  pending_cancellation: {
    id: string;
    cancel_type: "teacher" | "student";
    reason: string | null;
    requested_at: string;
  } | null;
  /** A teacher-raised request to mark this lesson FREE, awaiting owner approval. Same shape/lifecycle
   *  as pending_cancellation; the session stays SCHEDULED until the owner decides. */
  pending_free: {
    id: string;
    reason: string | null;
    requested_at: string;
  } | null;
}

export interface SessionReportData {
  values: Record<string, unknown>;
  filled_by_user_id: string | null;
  filled_at: string | null;
  whatsapp_sent_at: string | null;
  whatsapp_channel: string | null;
}

/** GET /api/sessions/{id} — session + its report + the active/inactive report-field defs. */
/** A centre block a delivered lesson can count on (the desk's pick in the attendance window). */
export interface LessonSubscriptionOption {
  id: string;
  label: string;
  course: string | null;
  sequence_no: number;
  teacher_name: string | null;
  lessons_sold: number;
  lessons_used: number;
  status: string;
  /** The block it is on, or an open one with a free seat. */
  available: boolean;
}

export interface LessonSubscriptionChoices {
  /** null = counted outside any block. */
  current: string | null;
  options: LessonSubscriptionOption[];
}

export interface SessionDetailResponse {
  session: SessionDetail;
  report: SessionReportData | null;
  reportFields: ReportField[];
  inactiveReportFields: ReportField[];
  /** A centre lesson the engine counted: where it counts and where else it could. null otherwise. */
  subscription_choices?: LessonSubscriptionChoices | null;
}

export function getSession(sessionId: string): Promise<SessionDetailResponse> {
  return apiFetch(`/api/sessions/${sessionId}`);
}

export interface SessionDurationImpact {
  session_id: string;
  duration_before: number;
  duration_after: number;
  can_change: boolean;
  blockers: Array<
    | "NOT_ATTENDED"
    | "INVOICE_LOCKED"
    | "PACKAGE_CLOSED"
    | "PACKAGE_OVERDRAFT_SETTLED"
    | "PAYOUT_FINALIZED"
  >;
  invoice: {
    invoice_id: string;
    status: string;
    currency: string;
    pricing_basis: string;
    amount_before: number;
    amount_after: number;
  } | null;
  package: {
    package_id: string;
    label: string;
    status: string;
    currency: string;
    consumed_before: number;
    consumed_after: number;
    remaining_before: number;
    remaining_after: number;
    overdrawn_after: number;
    credit_overdrawn_after: number;
    will_complete: boolean;
    /** The block ran out only because of this lesson's length, and opens again. */
    reopens: boolean;
    /** The unused automatic renewal the false ending opened, undone with its bill. */
    renewal_undone: {
      sequence_no: number;
      amount_minor: number | null;
      currency: string | null;
    } | null;
    /** The bill raised because the block ended, voided; its real ending raises it again. */
    own_bill_voided: { amount_minor: number; currency: string } | null;
    /** Why it stays finished although minutes came free. */
    stays_closed:
      | "NEXT_BLOCK_RUNNING"
      | "NEXT_BLOCK_BY_HAND"
      | "NEXT_BLOCK_PAID"
      | "OWN_BILL_PAID"
      | null;
    /** The next package's lessons that come back to this one until it is full. */
    lessons_moved_back: {
      sequence_no: number;
      lessons: number;
      remaining_after: number;
    } | null;
    /** A finished package has something to do, even when the lesson's own number is unchanged. */
    block_moves: boolean;
  } | null;
  payout: {
    payout_id: string;
    currency: string;
    finalized: boolean;
    amount_before: number;
    amount_after: number;
  } | null;
}

/** Preview the exact invoice/package/payroll effect before correcting an attended lesson. */
export function previewSessionDuration(
  sessionId: string,
  durationMinutes: number,
): Promise<SessionDurationImpact> {
  const qs = new URLSearchParams({
    duration_minutes: String(durationMinutes),
  });
  return apiFetch(`/api/sessions/${sessionId}/duration-preview?${qs}`);
}

/** Apply a confirmed duration correction as one financial transaction. */
export function updateSessionDuration(
  sessionId: string,
  durationMinutes: number,
): Promise<{ ok: boolean; impact: SessionDurationImpact }> {
  return apiFetch(`/api/sessions/${sessionId}/duration`, {
    method: "PATCH",
    body: JSON.stringify({ duration_minutes: durationMinutes }),
  });
}

/**
 * The outcomes a human records after a lesson. FREE = delivered but on the house. The former
 * ABSENT_* outcomes were retired: "charge despite no-show" is now a cancellation with a billing
 * override (charge_student / pay_teacher), set by the owner in the cancellation popup.
 */
export type AttendanceOutcome =
  | "ATTENDED"
  | "FREE"
  | "CANCELLED_BY_TEACHER"
  | "CANCELLED_BY_STUDENT"
  // Only where the academy wrote a lesson policy (Settings → سياسة الحصص); refused elsewhere.
  | "ABSENT_UNEXCUSED"
  | "ABSENT_EXCUSED";

export function markAttendance(
  sessionId: string,
  input: {
    status: AttendanceOutcome;
    reason?: string;
    override_timing?: boolean;
    /** Cancellation-only billing override (owner decision). Ignored for ATTENDED/FREE. */
    charge_student?: boolean;
    pay_teacher?: boolean;
    /** Share of the lesson the teacher is paid when pay_teacher is true (default 100). */
    teacher_pay_percent?: TeacherPayPercent;
    /** On a block counted in lessons: 2 = a double lesson, taking two off the block. */
    package_lessons?: 1 | 2;
  },
): Promise<{
  status: string;
  billed: boolean;
  classification: SessionClassification;
}> {
  return apiFetch(`/api/sessions/${sessionId}/attendance`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/**
 * Take a recorded outcome back: the lesson returns to SCHEDULED as if nobody had marked it.
 *
 * The server reverses whatever the marking moved — the invoice line (or the package minutes) and
 * the teacher's payout accrual — and refuses (422) when that money can no longer be moved: a
 * closed invoice or a finalized payout. It also refuses a lesson that was RESCHEDULED, because its
 * replacement already exists as a separate occurrence. A centre's finalized payout does not refuse:
 * `carried` says what came off the teacher's open statement instead.
 *
 * Gated by `session.revert_attendance`, which a teacher does not hold.
 */
/** PATCH /api/sessions/{id}/admin-note — the office's own note (null clears it). */
export function setSessionAdminNote(sessionId: string, adminNote: string | null): Promise<{ admin_note: string | null }> {
  return apiFetch(`/api/sessions/${sessionId}/admin-note`, { method: "PATCH", body: JSON.stringify({ admin_note: adminNote }) });
}

export function revertAttendance(sessionId: string): Promise<{
  status: string;
  billed: boolean;
  classification: SessionClassification;
  carried?: { amount_minor: number; currency: string } | null;
}> {
  return apiFetch(`/api/sessions/${sessionId}/attendance/revert`, {
    method: "POST",
  });
}

/**
 * DELETE /api/sessions/{id} — take a lesson off the books (session.delete). Its invoice line and
 * payout line are reversed and it disappears from every lesson list; a closed invoice or a
 * finalized payout refuses it, exactly as undoing its attendance would.
 */
/** `keepMoney`: take the lesson off the schedule only — its bill, package and salary stay as they are. */
export function deleteSession(sessionId: string, opts: { keepMoney?: boolean } = {}): Promise<{ ok: true }> {
  const query = opts.keepMoney ? "?keep_money=1" : "";
  return apiFetch(`/api/sessions/${sessionId}${query}`, { method: "DELETE" });
}

export function putSessionReport(
  sessionId: string,
  values: Record<string, unknown>,
): Promise<{ ok: boolean; values: Record<string, unknown> }> {
  return apiFetch(`/api/sessions/${sessionId}/report`, {
    method: "PUT",
    body: JSON.stringify({ values }),
  });
}

export interface WhatsAppMessage {
  text: string;
  phone: string;
  deeplink: string;
}

export function markWhatsappSent(sessionId: string): Promise<{
  ok: boolean;
  sentAt: string;
  channel: string;
  message: WhatsAppMessage;
}> {
  return apiFetch(`/api/sessions/${sessionId}/report/whatsapp-sent`, {
    method: "POST",
  });
}

/** One pending occurrence awaiting an outcome (GET /api/sessions/pending-attendance). */
export interface PendingSession {
  id: string;
  student_id: string;
  teacher_id: string;
  scheduled_at_utc: string;
  duration_minutes: number;
  status: SessionStatus;
  student_name: string | null;
  teacher_name: string | null;
  /** The first supervisor who pressed "Following" on this lesson, and when. Absent = nobody yet. */
  followed_at?: string | null;
  followed_by_user_id?: string | null;
  followed_by_name?: string | null;
  /** The lesson teacher's meeting link — what their Enter button opens. null = none set yet. */
  meeting_url?: string | null;
  /** The teacher's second room; the Enter button offers both when set. */
  meeting_url_2?: string | null;
  /** When the lesson's teacher first pressed Enter on it. null = not yet. */
  teacher_joined_at?: string | null;
  /** A substitute took this lesson: who they replaced, and why. null on the teacher's own lesson. */
  original_teacher_id?: string | null;
  original_teacher_name?: string | null;
  substitute_kind?: SubstituteKind | null;
}

/** Why a substitute covers a lesson: backup (احتياطي) or leave cover (تغطية إجازة). */
export type SubstituteKind = "BACKUP" | "LEAVE";

/**
 * POST /api/sessions/{id}/substitute — another teacher takes this one lesson (office only). The
 * lesson becomes theirs (their day, their pay at the kind's rate); `teacher_id: null` hands it back.
 */
export function setSessionSubstitute(
  sessionId: string,
  input: {
    teacher_id: string | null;
    kind?: SubstituteKind | null;
    /** This one lesson's own hourly price (minor units); left out = as it was, null = by the settings. Needs payout.adjust. */
    rate_minor?: number | null;
  },
): Promise<{
  session: {
    id: string;
    teacher_id: string;
    teacher_name: string | null;
    original_teacher_id: string | null;
    original_teacher_name: string | null;
    substitute_kind: SubstituteKind | null;
    substitute_rate_minor: number | null;
  };
  warnings: SchedulingWarning[];
}> {
  return apiFetch(`/api/sessions/${sessionId}/substitute`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export interface SubstituteSettings {
  /** Hourly rate per kind, minor units; null = the substitute's own rate. */
  backup_rate_minor: number | null;
  leave_rate_minor: number | null;
  /** Every Saturday 10:00, each substitute gets last week's statement on WhatsApp. */
  weekly_whatsapp: boolean;
  /** The currency the rates are in (the teachers'). */
  currency: string | null;
}

export function getSubstituteSettings(): Promise<SubstituteSettings> {
  return apiFetch("/api/substitutes/settings");
}

export function updateSubstituteSettings(input: {
  backup_rate_minor: number | null;
  leave_rate_minor: number | null;
  weekly_whatsapp: boolean;
}): Promise<SubstituteSettings> {
  return apiFetch("/api/substitutes/settings", { method: "PUT", body: JSON.stringify(input) });
}

export interface SubstituteKindTotals {
  lessons: number;
  minutes: number;
  amount_minor: number;
}

export interface SubstituteReport {
  from: string;
  to: string;
  teachers: {
    teacher_id: string;
    teacher_name: string;
    currency: string;
    backup: SubstituteKindTotals;
    leave: SubstituteKindTotals;
    /** The hourly prices each kind was paid at in the range (more than one when lessons differ). */
    rates: { backup: number[]; leave: number[] };
    /** Where their pay is sent, as on the teacher's file. */
    payout_method: PayoutMethod | null;
    payout_handle: string | null;
    /** The week's summary as the office would send it: each kind's count, price and total, and the transfer details. */
    message: string;
    total_minor: number;
    /** Of the total, what was already paid by hand and so is off the monthly salary. */
    paid_minor: number;
    /** Substitute lessons in the range still waiting to be marked. */
    pending: number;
  }[];
  lessons: {
    id: string;
    scheduled_at_utc: string;
    duration_minutes: number;
    status: SessionStatus;
    substitute_kind: SubstituteKind;
    teacher_id: string;
    teacher_name: string;
    original_teacher_name: string | null;
    student_name: string | null;
    currency: string;
    /** null while the lesson does not pay (still to mark, cancelled). */
    pay_minor: number | null;
    /** The hourly price typed for this one lesson; null = by the kind's rate or the substitute's own. */
    rate_minor: number | null;
    /** The hourly price the lesson was actually paid at; null while it does not pay. */
    hourly_minor: number | null;
    /** Paid by hand already (POST /api/substitutes/paid). */
    paid_outside: boolean;
  }[];
}

/**
 * POST /api/substitutes/rate — one substitute lesson's own hourly price (minor units); null puts it
 * back on the kind's rate or the substitute's own. A lesson already on a statement is re-priced there.
 */
export function setSubstituteLessonRate(
  sessionId: string,
  rateMinor: number | null,
): Promise<{ ok: true; rate_minor: number | null; pay_minor: number | null }> {
  return apiFetch("/api/substitutes/rate", { method: "POST", body: JSON.stringify({ session_id: sessionId, rate_minor: rateMinor }) });
}

/**
 * POST /api/substitutes/paid — these substitute lessons were paid by hand, so they come off the
 * month's salary; `paid: false` puts them back.
 */
export function markSubstituteLessonsPaid(sessionIds: string[], paid = true): Promise<{ ok: true; count: number }> {
  return apiFetch("/api/substitutes/paid", { method: "POST", body: JSON.stringify({ session_ids: sessionIds, paid }) });
}

/** GET /api/substitutes/report — the substitutes' statement over [from, to] (local dates). No range = this week. */
export function getSubstituteReport(range?: { from: string; to: string }): Promise<SubstituteReport> {
  const qs = range ? `?${new URLSearchParams(range).toString()}` : "";
  return apiFetch(`/api/substitutes/report${qs}`);
}

/** A lesson the student excused, its new time still to be agreed (GET /api/sessions/awaiting-time). */
export interface AwaitingTimeSession {
  id: string;
  student_id: string;
  teacher_id: string;
  scheduled_at_utc: string;
  duration_minutes: number;
  status_reason: string | null;
  awaiting_time_since: string;
  student_name: string | null;
  teacher_name: string | null;
}

export function listAwaitingTime(): Promise<{ sessions: AwaitingTimeSession[]; total: number }> {
  return apiFetch("/api/sessions/awaiting-time");
}

/** POST /api/sessions/{id}/postpone — stop the lesson now (no reminder); its time is picked later. */
export function postponeSession(sessionId: string, reason?: string): Promise<{ sessionId: string }> {
  return apiFetch(`/api/sessions/${sessionId}/postpone`, {
    method: "POST",
    body: JSON.stringify(reason ? { reason } : {}),
  });
}

/** POST /api/sessions/{id}/pick-time — the agreed time for a lesson waiting for one. */
export function pickSessionTime(
  sessionId: string,
  input: { local_datetime: string; timezone?: string; duration_minutes?: number },
): Promise<{ sessionId: string; originalSessionId: string; warnings: SchedulingWarning[] }> {
  return apiFetch(`/api/sessions/${sessionId}/pick-time`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** POST /api/sessions/{id}/postpone/undo — back to its own time, as if never postponed. */
export function undoPostponeSession(sessionId: string): Promise<{ sessionId: string }> {
  return apiFetch(`/api/sessions/${sessionId}/postpone/undo`, { method: "POST" });
}

/** The lesson's follow state as the follow endpoint returns it. */
export interface SessionFollowState {
  followed_at: string | null;
  followed_by_user_id: string | null;
  followed_by_name: string | null;
  follow_ups: { user_id: string; name: string | null; followed_at: string }[];
}

/**
 * POST /api/sessions/{id}/follow — "I am on this lesson". Recorded once per supervisor with its
 * instant; silences the WhatsApp not-marked reminder and feeds the Supervision page. Pressing
 * again is harmless (200 with the same state).
 */
export function followSession(
  sessionId: string,
): Promise<{ follow: SessionFollowState }> {
  return apiFetch(`/api/sessions/${sessionId}/follow`, { method: "POST" });
}

/**
 * POST /api/sessions/{id}/join — the lesson's own teacher pressed Enter. The server stamps the
 * press with its own clock (it is what the teacher's punctuality is measured by) and refuses it
 * outside the lesson's window. The browser opens the link itself, from the click, so a popup
 * blocker never eats it; `keepalive` lets the record finish even if the page is backgrounded as
 * the meeting app takes over.
 */
export function enterSession(sessionId: string): Promise<{
  url: string;
  joined_at: string;
  first_joined_at: string;
}> {
  return apiFetch(`/api/sessions/${sessionId}/join`, {
    method: "POST",
    keepalive: true,
  });
}

export function getPendingAttendance(): Promise<{
  sessions: PendingSession[];
}> {
  return apiFetch("/api/sessions/pending-attendance");
}

/** A session row for the attendance day view — carries the student's lifecycle status too. */
export interface DaySession extends PendingSession {
  student_status: string | null;
  /** Set when a teacher-raised cancellation is awaiting owner approval — the session is still
   *  SCHEDULED, so the row shows an "awaiting approval" marker. null when there's no pending request. */
  pending_cancel_type: "teacher" | "student" | null;
  /** Why the outcome was recorded (typed on a cancellation or excused absence); null when none. */
  status_reason?: string | null;
  /** The reason on a teacher's cancel request still awaiting approval. */
  pending_cancel_reason?: string | null;
  /** A cancelled/free lesson the office still pays the teacher for (null = status default). */
  teacher_override?: boolean | null;
  /** The share of it, in basis points (10000 = whole lesson); null = the whole lesson. */
  teacher_pay_share_bp?: number | null;
  /** The office's own note on the lesson — the key is present only for the office. */
  admin_note?: string | null;
  /** Who recorded the outcome (attended, absent, cancelled, free); null while still pending. */
  done_by_user_id?: string | null;
  done_by_name?: string | null;
  /** The lesson's own teacher marked it, rather than a supervisor. */
  done_by_teacher?: boolean;
}

/**
 * GET /api/sessions/day — every session inside a window [from, to), for the attendance page.
 * `from`/`to` are ISO instants (the browser computes the local bounds), and the window is not
 * limited to one day: the page also asks for a whole week or month. `truncated` comes back true
 * when the window held more lessons than the server's cap.
 */
export function getSessionsByDay(params: {
  from: string;
  to: string;
  teacher_id?: string;
  status?: string;
  trial_only?: boolean;
  /** "My lessons": only the lessons of students the caller added. */
  mine?: boolean;
}): Promise<{ sessions: DaySession[]; truncated?: boolean }> {
  const qs = new URLSearchParams({ from: params.from, to: params.to });
  if (params.teacher_id) qs.set("teacher_id", params.teacher_id);
  if (params.status) qs.set("status", params.status);
  if (params.trial_only) qs.set("trial_only", "1");
  if (params.mine) qs.set("mine", "1");
  return apiFetch(`/api/sessions/day?${qs.toString()}`);
}

/** A lesson that ended long enough ago to count as overdue (GET /api/sessions/overdue). */
export interface OverdueSession extends DaySession {
  /** True when a teacher-raised cancellation OR free request is awaiting the owner's approval —
   *  the lesson is stuck on the owner, not on the teacher's marking. */
  pending_approval: boolean;
  /** The supervisor who added the student — who answers for the lesson, since nobody marked it.
   *  null for a student no team login added (an import, a fixture). */
  added_by_user_id?: string | null;
  added_by_name?: string | null;
}

/**
 * GET /api/sessions/overdue — lessons that ENDED at least `grace_hours` ago and are still
 * SCHEDULED, i.e. nobody recorded an outcome. Not scoped to any calendar window: a lesson
 * forgotten three weeks ago is exactly the one this must surface. `count` is the true size of the
 * backlog even when the row list was capped (`truncated`).
 */
export function getOverdueSessions(params: { mine?: boolean } = {}): Promise<{
  sessions: OverdueSession[];
  count: number;
  truncated: boolean;
  grace_hours: number;
}> {
  return apiFetch(params.mine ? "/api/sessions/overdue?mine=1" : "/api/sessions/overdue");
}

/** Why a bulk delete left a lesson alone: gone already, recorded, a trial's, or refused by the books. */
export type BulkDeleteSkipReason = "not_found" | "recorded" | "trial" | "blocked";

export interface BulkDeleteResult {
  deleted: number;
  skipped: { id: string; reason: BulkDeleteSkipReason; message?: string }[];
}

/** Most lesson ids one POST /api/sessions/bulk-delete takes (SessionController::BULK_DELETE_MAX). */
export const BULK_DELETE_CHUNK = 200;

/**
 * Delete held-up lessons in bulk (الحصص المعلقة → حذف المحدد), each exactly as one delete does:
 * cancelled with no charge and no pay, then hidden. A longer list goes in chunks, one after the
 * other, and the answers are added up.
 */
export async function bulkDeleteSessions(ids: string[]): Promise<BulkDeleteResult> {
  const out: BulkDeleteResult = { deleted: 0, skipped: [] };
  for (let i = 0; i < ids.length; i += BULK_DELETE_CHUNK) {
    const res = await apiFetch<BulkDeleteResult>("/api/sessions/bulk-delete", {
      method: "POST",
      body: JSON.stringify({ session_ids: ids.slice(i, i + BULK_DELETE_CHUNK) }),
    });
    out.deleted += res.deleted;
    out.skipped.push(...res.skipped);
  }
  return out;
}

// ── Supervision statistics (GET /api/supervision/stats) ─────────────────────────────────────
// Two clocks per lesson: the first "Following" click measured from the START, and the recorded
// outcome measured from the END. "pending" = the deadline has not passed yet, so not late.

export type FollowBucket =
  | "on_time"
  | "late"
  | "pending"
  | "none"
  | "not_needed";
export type MarkBucket = "on_time" | "late" | "pending" | "none";

export interface SupervisionPerson {
  id: string;
  name: string | null;
  role: string | null;
  followed: number;
  follow_on_time: number;
  follow_late: number;
  follow_on_time_rate: number | null;
  avg_follow_delay_minutes: number | null;
  marked: number;
  mark_on_time: number;
  mark_late: number;
  mark_on_time_rate: number | null;
  avg_mark_delay_minutes: number | null;
}

export interface SupervisionSessionRow {
  id: string;
  scheduled_at_utc: string;
  local_date: string;
  duration_minutes: number;
  status: SessionStatus;
  student_name: string | null;
  teacher_name: string | null;
  needs_follow: boolean;
  follow_bucket: FollowBucket;
  followed_at: string | null;
  /** Minutes from the start to the first click — negative when it came before the start. */
  follow_delay_minutes: number | null;
  followed_by: { id: string; name: string | null } | null;
  follow_ups: {
    user_id: string;
    name: string | null;
    followed_at: string;
    delay_minutes: number;
  }[];
  mark_bucket: MarkBucket;
  outcome_set_at: string | null;
  /** Minutes from the end to the recorded outcome — negative when marked before the end. */
  mark_delay_minutes: number | null;
  marked_by: { id: string; name: string | null } | null;
}

export interface SupervisionStats {
  window: { from: string; to: string; timezone: string };
  thresholds: { follow_minutes: number; mark_minutes: number };
  totals: {
    sessions: number;
    needing_follow: number;
    followed: number;
    follow_on_time: number;
    follow_late: number;
    follow_pending: number;
    unfollowed: number;
    marked: number;
    mark_on_time: number;
    mark_late: number;
    mark_pending: number;
    unmarked: number;
    avg_follow_delay_minutes: number | null;
    avg_mark_delay_minutes: number | null;
  };
  supervisors: SupervisionPerson[];
  sessions: SupervisionSessionRow[];
  truncated: boolean;
}

export function getSupervisionStats(params: {
  from: string;
  to: string;
  follow_minutes?: number;
  mark_minutes?: number;
}): Promise<SupervisionStats> {
  const qs = new URLSearchParams({ from: params.from, to: params.to });
  if (params.follow_minutes !== undefined)
    qs.set("follow_minutes", String(params.follow_minutes));
  if (params.mark_minutes !== undefined)
    qs.set("mark_minutes", String(params.mark_minutes));
  return apiFetch(`/api/supervision/stats?${qs.toString()}`);
}

// ── Teacher punctuality (GET /api/teachers/{id}/punctuality) ───────────────────────────────
// Per lesson, the teacher's FIRST press of Enter measured from the start. "pending" = no press
// yet but the lesson is still on, so it counts neither way.

export type PunctualityBucket = "on_time" | "late" | "missed" | "pending";

export interface PunctualitySessionRow {
  id: string;
  scheduled_at_utc: string;
  local_date: string;
  duration_minutes: number;
  status: SessionStatus;
  student_name: string | null;
  bucket: PunctualityBucket;
  first_joined_at: string | null;
  /** Minutes from the start to the first press — negative when it came before the start. */
  delay_minutes: number | null;
  /** Every press, oldest first. */
  joins: string[];
}

export interface TeacherPunctuality {
  window: { from: string; to: string; timezone: string };
  late_minutes: number;
  opens_minutes_before: number;
  has_meeting_url: boolean;
  /** null = the teacher never had a link, so nothing can be measured yet. */
  tracking_since: string | null;
  totals: {
    lessons: number;
    measured: number;
    entered: number;
    on_time: number;
    late: number;
    missed: number;
    pending: number;
    on_time_rate: number | null;
    entered_rate: number | null;
    avg_delay_minutes: number | null;
    avg_late_minutes: number | null;
  };
  sessions: PunctualitySessionRow[];
  truncated: boolean;
}

export function getTeacherPunctuality(
  teacherId: string,
  params: { from: string; to: string; late_minutes?: number },
): Promise<TeacherPunctuality> {
  const qs = new URLSearchParams({ from: params.from, to: params.to });
  if (params.late_minutes !== undefined)
    qs.set("late_minutes", String(params.late_minutes));
  return apiFetch(`/api/teachers/${teacherId}/punctuality?${qs.toString()}`);
}

// ── Teacher performance (GET /api/teacher-performance) ─────────────────────────────────────
// The monthly evaluation page: four parts per teacher, each 0–100 or null when there was nothing
// to measure, and one weighted total. Quality and conduct are typed in by the supervisor; reports
// and entry are read from what the system records. On time earns a lesson in full, late half.

export type ConductKind = "ABSENCE" | "APOLOGY" | "VIOLATION";
export type PerformancePart = "quality" | "reports" | "entry" | "conduct";

export interface PerformanceCriterion {
  id: string;
  name: string;
}

export interface PerformanceSettings {
  /** Percent of the total each part carries; the four add up to 100. */
  weights: Record<PerformancePart, number>;
  /** Points a note of each kind takes off conduct. */
  points: Record<ConductKind, number>;
  /** Lesson visits a teacher should get in a month. */
  visits_target: number;
  late_minutes: number;
  report_minutes: number;
  criteria: PerformanceCriterion[];
  rules: string[];
}

export interface PerformanceAbilities {
  /** Record, edit and delete notes and lesson visits. */
  manage: boolean;
  /** Change the weights, points and lists. */
  settings: boolean;
}

export interface PerformanceScores {
  total: number | null;
  quality: { score: number | null; visits: number; target: number };
  reports: {
    score: number | null;
    due: number;
    on_time: number;
    late: number;
    missing: number;
    pending: number;
    /** The share of the above that are trial lessons. */
    trial_due: number;
    trial_on_time: number;
    trial_late: number;
    trial_missing: number;
  };
  entry: {
    score: number | null;
    measured: number;
    on_time: number;
    late: number;
    missed: number;
    pending: number;
  };
  conduct: {
    score: number | null;
    points: number;
    absences: number;
    apologies: number;
    violations: number;
    /** Lessons the teacher cancelled that nobody has called an absence or an apology yet. */
    unclassified: number;
  };
  lessons: {
    total: number;
    taught: number;
    student_absent: number;
    teacher_cancelled: number;
    student_cancelled: number;
    unmarked: number;
    trials: number;
  };
}

export interface PerformanceTeacher extends PerformanceScores {
  id: string;
  name: string;
  is_active: boolean;
  /** false = no meeting link, so entry is not measured. */
  has_meeting_url: boolean;
}

export interface PerformanceSummary {
  teachers: number;
  /** Mean of the teachers' totals. */
  average: number | null;
  visits: number;
  /** Teachers who taught this month and got at least one visit, out of `visits_due`. */
  visited: number;
  visits_due: number;
  reports_missing: number;
  notes: number;
  unclassified: number;
}

export interface TeacherPerformance {
  /** YYYY-MM, a calendar month of the academy. */
  month: string;
  timezone: string;
  settings: PerformanceSettings;
  can: PerformanceAbilities;
  summary: PerformanceSummary;
  teachers: PerformanceTeacher[];
}

export type PerformanceJoinBucket = "not_tracked" | "on_time" | "late" | "missed" | "pending";
export type PerformanceReportBucket = "not_needed" | "on_time" | "late" | "missing" | "pending";

export interface PerformanceLesson {
  id: string;
  scheduled_at_utc: string;
  local_date: string;
  duration_minutes: number;
  status: SessionStatus;
  student_name: string | null;
  is_trial: boolean;
  /** A conduct note already names this lesson. */
  noted: boolean;
  join_bucket: PerformanceJoinBucket;
  first_joined_at: string | null;
  /** Minutes from the start — negative when the teacher entered early. */
  join_delay_minutes: number | null;
  presses: number;
  report_bucket: PerformanceReportBucket;
  reported_at: string | null;
  /** Minutes from the end — negative when written before the lesson ended. */
  report_delay_minutes: number | null;
}

export interface ConductNote {
  id: string;
  teacher_id: string;
  kind: ConductKind;
  occurred_on: string;
  session_id: string | null;
  lesson_at: string | null;
  lesson_student: string | null;
  /** The rule that was not kept (VIOLATION only). */
  rule: string | null;
  note: string | null;
  points: number;
  /** The teacher reads it on their own dashboard. */
  shared_with_teacher?: boolean;
  author_name: string | null;
  created_at: string | null;
}

export interface LessonVisit {
  id: string;
  teacher_id: string;
  visited_on: string;
  session_id: string | null;
  lesson_at: string | null;
  lesson_student: string | null;
  /** 0–100: the ratings out of five, averaged. */
  score: number;
  items: { criterion_id: string; name: string; rating: number }[];
  strengths: string | null;
  improvements: string | null;
  shared_with_teacher?: boolean;
  author_name: string | null;
  created_at: string | null;
}

export interface PerformanceTrendPoint {
  month: string;
  total: number | null;
  quality: number | null;
  reports: number | null;
  entry: number | null;
  conduct: number | null;
}

export interface TeacherPerformanceDetail {
  month: string;
  timezone: string;
  settings: PerformanceSettings;
  can: PerformanceAbilities;
  teacher: PerformanceTeacher;
  trend: PerformanceTrendPoint[];
  lessons: PerformanceLesson[];
  truncated: boolean;
  notes: ConductNote[];
  visits: LessonVisit[];
}

export interface ConductNoteInput {
  kind: ConductKind;
  occurred_on?: string | null;
  session_id?: string | null;
  rule?: string | null;
  note?: string | null;
  shared_with_teacher?: boolean;
}

export interface LessonVisitInput {
  visited_on?: string | null;
  session_id?: string | null;
  ratings: { criterion_id: string; rating: number }[];
  strengths?: string | null;
  improvements?: string | null;
  shared_with_teacher?: boolean;
}

/** What the office shared with the calling teacher: notes and lesson ratings, last three months. */
export interface MyTeacherPerformance {
  notes: Pick<ConductNote, "id" | "kind" | "occurred_on" | "lesson_at" | "lesson_student" | "rule" | "note">[];
  visits: Pick<LessonVisit, "id" | "visited_on" | "lesson_at" | "lesson_student" | "score" | "items" | "strengths" | "improvements">[];
}

export function getMyTeacherPerformance(): Promise<MyTeacherPerformance> {
  return apiFetch("/api/me/teacher-performance");
}

export function getTeacherPerformance(month: string): Promise<TeacherPerformance> {
  return apiFetch(`/api/teacher-performance?month=${month}`);
}

export function getTeacherPerformanceDetail(teacherId: string, month: string): Promise<TeacherPerformanceDetail> {
  return apiFetch(`/api/teacher-performance/teachers/${teacherId}?month=${month}`);
}

export function updatePerformanceSettings(
  settings: PerformanceSettings,
): Promise<{ settings: PerformanceSettings; can: PerformanceAbilities }> {
  return apiFetch("/api/teacher-performance/settings", { method: "PUT", body: JSON.stringify(settings) });
}

export function createConductNote(teacherId: string, input: ConductNoteInput): Promise<{ note: ConductNote }> {
  return apiFetch(`/api/teacher-performance/teachers/${teacherId}/notes`, { method: "POST", body: JSON.stringify(input) });
}

export function updateConductNote(id: string, input: ConductNoteInput): Promise<{ note: ConductNote }> {
  return apiFetch(`/api/teacher-performance/notes/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function deleteConductNote(id: string): Promise<{ deleted: boolean }> {
  return apiFetch(`/api/teacher-performance/notes/${id}`, { method: "DELETE" });
}

export function createLessonVisit(teacherId: string, input: LessonVisitInput): Promise<{ visit: LessonVisit }> {
  return apiFetch(`/api/teacher-performance/teachers/${teacherId}/visits`, { method: "POST", body: JSON.stringify(input) });
}

export function updateLessonVisit(id: string, input: LessonVisitInput): Promise<{ visit: LessonVisit }> {
  return apiFetch(`/api/teacher-performance/visits/${id}`, { method: "PATCH", body: JSON.stringify(input) });
}

export function deleteLessonVisit(id: string): Promise<{ deleted: boolean }> {
  return apiFetch(`/api/teacher-performance/visits/${id}`, { method: "DELETE" });
}

/**
 * GET /api/sessions/day/count — number of SCHEDULED sessions (still needing an outcome) inside a
 * local-day window [from, to). Powers the sidebar's Attendance badge. `from`/`to` are ISO instants.
 */
export function getDaySessionCount(params: {
  from: string;
  to: string;
}): Promise<{ count: number }> {
  const qs = new URLSearchParams({ from: params.from, to: params.to });
  return apiFetch(`/api/sessions/day/count?${qs.toString()}`);
}

/** One row of the per-student report archive (GET /api/students/{id}/reports). */
export interface ArchiveReportRow {
  id: string;
  scheduled_at_utc: string;
  duration_minutes: number;
  status: SessionStatus;
  teacher_name: string | null;
  report_values: Record<string, unknown> | null;
  filled_at: string | null;
  whatsapp_sent_at: string | null;
}

export interface ArchiveResult {
  reports: ArchiveReportRow[];
  total: number;
  page: number;
  pageSize: number;
}

export function getStudentReports(
  studentId: string,
  q: DataTableQuery = {},
): Promise<ArchiveResult> {
  return apiFetch(`/api/students/${studentId}/reports${toQueryString(q)}`);
}

/** One lesson in the reports log (GET /api/session-reports). */
export interface LessonReportLogRow {
  id: string;
  scheduled_at_utc: string;
  duration_minutes: number;
  status: SessionStatus;
  student_id: string;
  student_name: string | null;
  teacher_id: string;
  teacher_name: string | null;
  /** null on the "missing" tab when nothing was ever saved. */
  report_values: Record<string, unknown> | null;
  /** When the report was first written. */
  written_at: string | null;
  /** Who saved it last, and whether that was the lesson's own teacher. */
  written_by_name: string | null;
  written_by_teacher: boolean;
  whatsapp_sent_at: string | null;
}

export interface LessonReportLogResult extends ListResult<LessonReportLogRow> {
  /** Both tabs under the same filters and search. */
  counts: { written: number; missing: number };
  /** Every report field the academy defined, retired ones included — labels for old answers. */
  fields: ReportField[];
}

/**
 * GET /api/session-reports — سجل التقارير. `filter.tab`: written (default) | missing; also
 * `student_id`, `teacher_id` (ignored for a teacher), `from`/`to` (ISO instants); `search` reads
 * the student's name and the report itself.
 */
export function listLessonReports(q: DataTableQuery = {}): Promise<LessonReportLogResult> {
  return apiFetch(`/api/session-reports${toQueryString(q)}`);
}

// ── Invoicing dashboard (Sprint 7 §8) ────────────────────────────────────────

/** Per-currency money roll-up so multi-currency academies are never summed across units. */
export interface InvoiceMoneyBucket {
  currency: string;
  billed_minor: number;
  collected_minor: number;
  /** Unpaid balance of CLOSED/PARTIALLY_PAID invoices only (finalized bills). */
  outstanding_minor: number;
  /** Unpaid balance of every non-VOID invoice, including OPEN ones — total owed. */
  due_minor: number;
  /** The part of `due_minor` on bills under a typed name, tied to no student or family on file. */
  due_unregistered_minor?: number;
  /** The part of `due_minor` that is late: a passed month's lesson bill, or a hand-made one past its date. */
  late_minor?: number;
}

/** Aggregate counters behind the invoices dashboard cards (GET /api/invoices/summary). */
export interface InvoiceSummary {
  counts: {
    all: number;
    OPEN: number;
    CLOSED: number;
    PAID: number;
    PARTIALLY_PAID: number;
    /** Bills that still owe money, whatever their status: the count beside `due_minor`. */
    owing: number;
    /** Of `owing`, the bills under a typed name, tied to no student or family on file. */
    owing_unregistered?: number;
    /** Of `owing`, the late ones (the bills behind `late_minor`). */
    late?: number;
  };
  money: InvoiceMoneyBucket[];
}

export function getInvoiceSummary(
  q: {
    period_year?: string;
    period_month?: string;
    kind?: string;
    /** `hand` = only the bills typed at the desk; `lessons` = the automatic (lesson) bills. */
    source?: "hand" | "lessons";
  } = {},
): Promise<InvoiceSummary> {
  const params = new URLSearchParams();
  if (q.period_year) params.set("period_year", q.period_year);
  if (q.period_month) params.set("period_month", q.period_month);
  if (q.kind) params.set("kind", q.kind);
  if (q.source) params.set("source", q.source);
  const s = params.toString();
  return apiFetch(`/api/invoices/summary${s ? `?${s}` : ""}`);
}

/** One bill behind a currency's figure: `amount_minor` is only its part of that figure. */
export interface CurrencyBill {
  id: string;
  payer_name: string | null;
  /** The students the bill is for. */
  children: string[];
  amount_minor: number;
  total_minor: number;
}

export interface PaidCurrencyBill extends CurrencyBill {
  /** Null on a bill only partly paid: it has no settling date yet. */
  paid_at: string | null;
  /** GATEWAY (online), CASH, BANK_TRANSFER, OTHER; null when nothing was recorded. */
  payment_method: string | null;
  has_proof: boolean;
}

/** The bills that make one currency's figures: `paid` adds up to collected_minor, `owing` to due_minor. */
export interface CurrencyBreakdownPage {
  currency: string;
  paid: PaidCurrencyBill[];
  owing: CurrencyBill[];
}

export function getInvoiceCurrencyBreakdown(currency: string, year: number, month: number): Promise<CurrencyBreakdownPage> {
  const params = new URLSearchParams({ currency, period_year: String(year), period_month: String(month) });
  return apiFetch(`/api/invoices/currency-breakdown?${params.toString()}`);
}

/**
 * Hand-made bills still unpaid a day after they were raised (GET /api/invoices/follow-up) — the
 * sidebar's red badge and the custom-bills tab's alert. `grace_hours` is the server's own rule.
 */
export function getInvoiceFollowUp(): Promise<{ count: number; grace_hours: number }> {
  return apiFetch("/api/invoices/follow-up");
}

/** The late bills of each list on the invoices page: the number on its tab. */
export async function getLateBillCounts(): Promise<{ hand: number; lessons: number }> {
  return (await apiFetch<{ late: { hand: number; lessons: number } }>("/api/invoices/follow-up?late=1")).late;
}

/** Close every OPEN invoice for the caller's academy in the given period. */
export function closeInvoicePeriod(
  year: number,
  month: number,
): Promise<{ closed: number }> {
  return apiFetch("/api/invoices/close", {
    method: "POST",
    body: JSON.stringify({ year, month }),
  });
}

// ── Manual invoices (Sprint 9) ────────────────────────────────────────────────

/** One free-form line on a manual itemized invoice. */
export interface ManualLineInput {
  description: string;
  amount_minor: number;
  student_id?: string | null;
}

/** Payload for POST /api/invoices (manual itemized bill). */
export interface ManualInvoiceInput {
  payer_type: "guardian" | "student";
  payer_id: string;
  period_year: number;
  period_month: number;
  currency?: string;
  line_items: ManualLineInput[];
}

/** Create a MANUAL itemized invoice (OPEN draft). Returns the new invoice id. */
/** The basic custom bill: a listed student, a guardian (the family's bill) OR a typed name, one amount, one line. */
export type QuickBillInput = {
  amount_minor: number;
  currency: string;
  description: string;
  /** The academy-local day (`Y-m-d`) the payer is asked to pay by; chased the day after it. */
  due_on?: string | null;
} & (
  | { student_id: string; guardian_id?: never; payer_name?: never }
  | { guardian_id: string; student_id?: never; payer_name?: never }
  | { payer_name: string; student_id?: never; guardian_id?: never }
);

/**
 * A hand-made bill "first package already paid" found under the new student's (or parent's) name,
 * or raised on the chosen parent (`GET /api/packages/paid-bills`). Paid or not: the package opens
 * on it and marks it paid.
 */
export interface PaidBill {
  id: string;
  payer_name: string;
  /** Raised on the chosen family, not under a typed name. */
  from_family: boolean;
  description: string | null;
  total_minor: number;
  amount_paid_minor: number;
  currency: string;
  raised_on: string;
}

/** The hand-made bills matching a new student's name (or the parent's), in the package's currency. */
export function listPaidBills(q: {
  name?: string;
  parentName?: string;
  guardianId?: string;
  currency?: string;
}): Promise<{ bills: PaidBill[] }> {
  const params = new URLSearchParams();
  if (q.name?.trim()) params.set("name", q.name.trim());
  if (q.parentName?.trim()) params.set("parent_name", q.parentName.trim());
  if (q.guardianId) params.set("guardian_id", q.guardianId);
  if (q.currency) params.set("currency", q.currency);
  const s = params.toString();
  return apiFetch(`/api/packages/paid-bills${s ? `?${s}` : ""}`);
}

/**
 * For a student already on file: their, their family's and their typed-name hand-made bills of the
 * last weeks, asked about before a package raises a second bill for the same money.
 */
export function listStudentHandBills(studentId: string): Promise<{ bills: PaidBill[] }> {
  return apiFetch(`/api/packages/paid-bills?student_id=${encodeURIComponent(studentId)}`);
}

/** Two bills that may hold the same money: a package's own, and one typed by hand (App\Services\PackageBillTwins). */
export interface BillTwin {
  /** The bill that was asked about. */
  invoice_id: string;
  asked_on: "PACKAGE" | "HAND_MADE";
  package: { id: string; no: number; label: string; student_name: string; invoice_id: string; total_minor: number; amount_paid_minor: number };
  hand_made: { id: string; description: string | null; total_minor: number; amount_paid_minor: number; raised_on: string };
  currency: string;
  /** The OTHER bill is paid for exactly this amount: recording again needs a second thought. */
  already_paid: boolean;
  /** The hand-made bill can take the place of the package's own. */
  can_link: boolean;
}

export function listBillTwins(invoiceIds: string[]): Promise<{ twins: BillTwin[] }> {
  const params = new URLSearchParams();
  for (const id of invoiceIds) params.append("invoice_ids[]", id);
  return apiFetch(`/api/packages/bill-twins?${params.toString()}`);
}

/** The hand-made bill IS this package's money: it becomes the package's bill, and the package's own is voided. */
export function linkPackageBill(packageId: string, invoiceId: string): Promise<{ ok: true; invoice_id: string; paid: boolean }> {
  return apiFetch(`/api/packages/${packageId}/link-bill`, { method: "POST", body: JSON.stringify({ invoice_id: invoiceId }) });
}

export type HandPaymentMethod = "CASH" | "BANK_TRANSFER" | "OTHER";

/** How money recorded by hand came in; the same fields on one bill and on a whole family's. */
export interface HandPayment {
  method: HandPaymentMethod;
  reference?: string;
  note?: string;
  proof?: File | null;
}

function paymentForm(payment: HandPayment): FormData {
  const form = new FormData();
  form.set("payment_method", payment.method);
  if (payment.reference?.trim()) form.set("payment_reference", payment.reference.trim());
  if (payment.note?.trim()) form.set("payment_reason", payment.note.trim());
  if (payment.proof) form.set("payment_proof", payment.proof);
  return form;
}

/**
 * Record money on a bill. `receivedMinor` is what came in now and adds to what is already on it;
 * left out, the bill is paid in full. `seenPaidMinor` = what the screen showed as already paid, so a
 * payment recorded meanwhile is never counted twice.
 */
export function recordBillPayment(
  invoiceId: string,
  payment: HandPayment,
  amounts: { receivedMinor?: number; seenPaidMinor?: number } = {},
): Promise<{ ok: boolean; status: string; amount_paid_minor: number }> {
  const form = paymentForm(payment);
  if (amounts.receivedMinor !== undefined) form.set("received_minor", String(amounts.receivedMinor));
  if (amounts.seenPaidMinor !== undefined) form.set("seen_paid_minor", String(amounts.seenPaidMinor));
  return apiFetch(`/api/invoices/${invoiceId}/mark-paid`, { method: "POST", body: form });
}

/** One transfer for a family's packages: each package's own bill is paid in full. */
export function payPackagesTogether(
  bills: { invoice_id: string; due_minor: number }[],
  payment: HandPayment,
): Promise<{ ok: true; count: number; amounts: { currency: string; amount_minor: number }[] }> {
  const form = paymentForm(payment);
  bills.forEach((b, i) => {
    form.set(`bills[${i}][invoice_id]`, b.invoice_id);
    form.set(`bills[${i}][due_minor]`, String(b.due_minor));
  });
  return apiFetch("/api/packages/pay-together", { method: "POST", body: form });
}

/** Take back a payment recorded by mistake: the bill owes its whole total again. */
export function undoBillPayment(invoiceId: string, reason: string): Promise<{ ok: true; status: string; undone_minor: number }> {
  return apiFetch(`/api/invoices/${invoiceId}/undo-payment`, { method: "POST", body: JSON.stringify({ reason }) });
}

/** Set (or clear, with null) a hand-made bill's pay-by date. */
export function setInvoiceDueOn(invoiceId: string, dueOn: string | null): Promise<{ ok: true; due_on: string | null }> {
  return apiFetch(`/api/invoices/${invoiceId}/due-on`, {
    method: "PATCH",
    body: JSON.stringify({ due_on: dueOn }),
  });
}

/** Create a quick custom bill; answers with its pay link on the academy's own address. */
/**
 * The ready WhatsApp message of a bill typed at the desk, in both languages (the server writes it, so
 * "Copy message" and "Send on WhatsApp" always match). Null once the bill is paid or cancelled.
 */
export interface BillPayMessage {
  ar: string;
  en: string;
}

/** The message in the language staff work in, or null when the bill has only its link. */
export function billPayMessage(message: BillPayMessage | null | undefined, locale: string): string | null {
  return message ? message[locale.startsWith("ar") ? "ar" : "en"] : null;
}

export function createQuickBill(input: QuickBillInput): Promise<{ id: string; url: string; pay_message?: BillPayMessage | null }> {
  return apiFetch("/api/invoices/quick", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function createManualInvoice(
  input: ManualInvoiceInput,
): Promise<{ id: string }> {
  return apiFetch("/api/invoices", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** One quoted advance-payment line (a single still-billable session). */
export interface AdvanceQuoteLine {
  session_id: string;
  session_date: string;
  description: string;
  amount_minor: number;
}

/** Server-side preview of an advance-payment bill (GET /api/invoices/advance-quote). */
export interface AdvanceQuote {
  student_name: string;
  currency: string;
  total_minor: number;
  count: number;
  price_basis: string | null;
  has_subscription: boolean;
  lines: AdvanceQuoteLine[];
}

/** Preview the advance bill for a student from a start date through month end. */
export function getAdvanceQuote(
  studentId: string,
  startDate: string,
): Promise<AdvanceQuote> {
  const params = new URLSearchParams({
    student_id: studentId,
    start_date: startDate,
  });
  return apiFetch(`/api/invoices/advance-quote?${params.toString()}`);
}

/** Create the advance-payment invoice (recomputed server-side). Returns the new invoice id. */
export function createAdvanceInvoice(
  studentId: string,
  startDate: string,
): Promise<{ id: string; count: number }> {
  return apiFetch("/api/invoices/advance", {
    method: "POST",
    body: JSON.stringify({ student_id: studentId, start_date: startDate }),
  });
}

// ── Payroll (Sprint 8 §8) ─────────────────────────────────────────────────────

export type PayoutStatus = "OPEN" | "FINALIZED";

/** One payout statement row as the list/detail endpoints return it. */
export interface PayoutRow {
  id: string;
  teacher_id: string;
  teacher_name?: string | null;
  period_month: number;
  period_year: number;
  status: PayoutStatus;
  total_minor: number;
  currency: string;
  finalized_at: string | null;
  created_at: string;
  /** The office's "transferred" tick. Only the owner's list carries these, not a teacher's own. */
  transferred_at?: string | null;
  /** What the statement stood at when ticked; a later correction can move the total away from it. */
  transferred_minor?: number | null;
  transferred_by_name?: string | null;
  /** Paid out of the treasury so far. */
  paid_out_minor?: number;
}

/** Report state of a delivered session, derived from its session_reports row. */
export type PayoutReportStatus = "SENT" | "FILLED" | "MISSING";

/** One snapshotted payout line (a delivered session paid at the teacher's rate). */
export interface PayoutLineItem {
  id: string;
  session_id: string | null;
  session_date: string | null;
  student_id: string | null;
  duration_minutes: number | null;
  student_name: string | null;
  /** A group-class line (docs/groups): the group it belongs to, instead of a student. */
  group_id?: string | null;
  group_name?: string | null;
  class_group_lesson_id?: string | null;
  description?: string | null;
  amount_minor: number;
  currency: string;
  report_status: PayoutReportStatus;
}

export type AdjustmentType = "REWARD" | "DEDUCTION";

/**
 * Who moved this money:
 *  • MANUAL          — a human typed it on the payroll or Discounts & Awards page.
 *  • QUALITY         — derived from a quality report; recomputed until the payout is finalized.
 *  • AUTO_UNREPORTED — the hourly sweep docked an unmarked lesson.
 *  • SUBSTITUTE_PAID — a substitute's lesson the office already paid by hand, taken off the salary.
 *
 * The teacher reads this statement, so a derived row must never be presented as a manager's
 * decision — and only MANUAL rows can be deleted (see `sourceOf` handling in the ledger UI).
 */
export type AdjustmentSource = "MANUAL" | "QUALITY" | "AUTO_UNREPORTED" | "SUBSTITUTE_PAID";
export const ADJUSTMENT_SOURCES: readonly AdjustmentSource[] = [
  "MANUAL",
  "QUALITY",
  "AUTO_UNREPORTED",
  "SUBSTITUTE_PAID",
];

/** A reward (bonus) or deduction on a payout statement, with reason + optional details. */
export interface PayoutAdjustment {
  id: string;
  type: AdjustmentType;
  source: AdjustmentSource;
  amount_minor: number;
  currency: string;
  reason: string;
  details: string | null;
  session_id: string | null;
  quality_report_id: string | null;
  created_at: string;
  /** The day it is for, where the academy dates its rewards (`salary_rewards`). */
  effective_on?: string | null;
}

export interface PayoutDetail extends PayoutRow {
  notes: string | null;
  /** The month's fixed salary (0 unless the teacher is on one). */
  base_minor: number;
  /** How the teacher is paid NOW (not necessarily when each line was paid). */
  pay_type: TeacherPayType | null;
  /** Per-session gross before adjustments. */
  sessions_minor: number;
  rewards_minor: number;
  deductions_minor: number;
  /** Paid out of it through the treasury. Above zero, it cannot be edited or deleted. */
  paid_out_minor?: number;
}

export interface PayoutDetailResponse {
  payout: PayoutDetail;
  lineItems: PayoutLineItem[];
  adjustments: PayoutAdjustment[];
}

/** Add a reward or deduction to an OPEN payout (owner; payout.adjust). */
export function addPayoutAdjustment(
  payoutId: string,
  input: {
    type: AdjustmentType;
    amount_minor: number;
    reason: string;
    details?: string;
    effective_on?: string;
  },
): Promise<{ ok: boolean; id: string }> {
  return apiFetch(`/api/payouts/${payoutId}/adjustments`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/**
 * Re-price an OPEN statement at the teacher's current rates / fixed salary (payout.adjust).
 * Lessons are snapshotted when marked, so this is how a rate set mid-month reaches them.
 */
export function repricePayout(
  payoutId: string,
): Promise<{ ok: boolean; delta_minor: number }> {
  return apiFetch(`/api/payouts/${payoutId}/reprice`, { method: "POST" });
}

/** One statement the teacher's current pay can still reach, and what it would change there. */
export interface PayRecalcStatement {
  id: string;
  period_year: number;
  period_month: number;
  finalized: boolean;
  /** Paid from the treasury: it stays as it is and the difference goes on an open statement. */
  carries?: boolean;
  currency: string;
  total_minor: number;
  delta_minor: number;
  lines_changed: number;
  carried_minor: number;
  /** The teacher is now paid in another currency, so this statement cannot be re-priced. */
  currency_changed: boolean;
}

/** GET /api/payouts/recalc-preview — every open statement, plus last month's even once sealed. */
export function getPayRecalc(teacherId: string): Promise<{ statements: PayRecalcStatement[] }> {
  return apiFetch(`/api/payouts/recalc-preview?teacher_id=${teacherId}`);
}

/** Delete a whole statement, open or sealed. Refused while treasury money is out of it. */
export function deletePayoutStatement(payoutId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/payouts/${payoutId}`, { method: "DELETE" });
}

/** Carry a difference off a statement paid from the treasury onto the teacher's open one. */
export function carryPayoutReprice(
  payoutId: string,
): Promise<{ ok: boolean; delta_minor: number }> {
  return apiFetch(`/api/payouts/${payoutId}/carry-reprice`, { method: "POST" });
}

/** Remove an adjustment from an OPEN payout. */
export function removePayoutAdjustment(
  payoutId: string,
  adjustmentId: string,
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/payouts/${payoutId}/adjustments/${adjustmentId}`, {
    method: "DELETE",
  });
}

/** Owner: all teachers' payouts (DataTable). */
export function listPayouts(
  q: DataTableQuery = {},
): Promise<ListResult<PayoutRow>> {
  return apiFetch(`/api/payouts${toQueryString(q)}`);
}

/** Teacher: own payout statements (row-filtered to the caller's teacher_id). */
export function listMyPayouts(
  q: DataTableQuery = {},
): Promise<ListResult<PayoutRow>> {
  return apiFetch(`/api/me/payouts${toQueryString(q)}`);
}

export function getPayout(id: string): Promise<PayoutDetailResponse> {
  return apiFetch(`/api/payouts/${id}`);
}

/** Finalize every OPEN payout for the caller's academy in the given period (idempotent). */
export function finalizePayoutPeriod(
  year: number,
  month: number,
): Promise<{ finalized: number }> {
  return apiFetch("/api/payouts/finalize", {
    method: "POST",
    body: JSON.stringify({ year, month }),
  });
}

/** Per-currency profit = revenue − payouts for a period (never summed across currencies). */
export interface ProfitSummaryRow {
  currency: string;
  revenue_minor: number;
  payouts_minor: number;
  profit_minor: number;
}

export interface ProfitSummary {
  year: number;
  month: number;
  rows: ProfitSummaryRow[];
}

export function getProfitSummary(
  year: number,
  month: number,
): Promise<ProfitSummary> {
  return apiFetch(`/api/reports/profit-summary?year=${year}&month=${month}`);
}

// ── المصاريف on the financial statistics page ────────────────────────────────
// What the academy spends besides its teachers and its team (an ad campaign, a tool, rent), typed
// by hand and taken off the month's profit. Not the treasury's expenses (accounting-api.ts).

export const RUNNING_EXPENSE_CATEGORIES = ["ADS", "TOOLS", "RENT", "UTILITIES", "SUPPLIES", "OTHER"] as const;
export type RunningExpenseCategory = (typeof RUNNING_EXPENSE_CATEGORIES)[number];

export interface RunningExpense {
  id: string;
  /** The day it was spent (Y-m-d); it counts in that day's month. */
  spent_on: string;
  category: RunningExpenseCategory;
  title: string;
  amount_minor: number;
  currency: string;
  note: string | null;
  /** Who typed it. */
  by: string | null;
}

export interface RunningExpensesPage {
  year: number;
  month: number;
  default_currency: string;
  rows: RunningExpense[];
  /** Every month of the year that has any, summed per currency (the year chart). */
  by_month: { month: number; currency: string; total_minor: number }[];
}

export interface RunningExpenseInput {
  title: string;
  category: RunningExpenseCategory;
  amount_minor: number;
  currency: string;
  spent_on: string;
  note: string | null;
}

export function getRunningExpenses(year: number, month: number): Promise<RunningExpensesPage> {
  return apiFetch(`/api/running-expenses?year=${year}&month=${month}`);
}

export function createRunningExpense(input: RunningExpenseInput): Promise<{ id: string }> {
  return apiFetch("/api/running-expenses", { method: "POST", body: JSON.stringify(input) });
}

export function updateRunningExpense(id: string, patch: Partial<RunningExpenseInput>): Promise<{ id: string }> {
  return apiFetch(`/api/running-expenses/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
}

export function deleteRunningExpense(id: string): Promise<{ id: string }> {
  return apiFetch(`/api/running-expenses/${id}`, { method: "DELETE" });
}

/**
 * Salaries for an arbitrary window (`GET /api/payouts/range`), rather than for a calendar month.
 *
 * A payout statement IS a month, so this cannot be read off `payouts.total_minor` — the server
 * re-adds the parts: lessons sliced exactly on their academy-local date, and adjustments anchored
 * on the date they refer to. Every figure is per currency; nothing is ever summed across them.
 */
export interface PayrollRangeTeacher {
  teacher_id: string;
  teacher_name: string | null;
  currency: string;
  sessions: number;
  /** Minutes taught in the window — the figure a salary gets checked against. */
  minutes: number;
  /** Fixed monthly salaries whose month STARTS inside the window. */
  base_minor: number;
  lessons_minor: number;
  rewards_minor: number;
  deductions_minor: number;
  net_minor: number;
  /** At least one statement behind these figures is still OPEN, so the total can still move. */
  has_open: boolean;
  /** Where this teacher is paid — copied beside the amount on payday. */
  payout_method?: PayoutMethod | null;
  payout_handle?: string | null;
  /**
   * The monthly statements the window touches, oldest month first: the ones to open, finalize or
   * tick as transferred. A month the window only cuts into can carry a statement while every
   * figure above is 0.
   */
  statements: PayoutRow[];
}

export interface PayrollRangeCurrency {
  currency: string;
  teachers: number;
  sessions: number;
  minutes: number;
  base_minor: number;
  lessons_minor: number;
  rewards_minor: number;
  deductions_minor: number;
  net_minor: number;
}

export interface PayrollRange {
  from: string;
  to: string;
  currencies: PayrollRangeCurrency[];
  teachers: PayrollRangeTeacher[];
}

/** Tick or untick "transferred" on a statement. Moves no money. */
export function setPayoutTransferred(
  id: string,
  transferred: boolean,
): Promise<{ transferred_at: string | null; transferred_minor: number | null }> {
  return apiFetch(`/api/payouts/${id}/transfer`, {
    method: "PATCH",
    body: JSON.stringify({ transferred }),
  });
}

export function getPayrollRange(
  from: string,
  to: string,
): Promise<PayrollRange> {
  return apiFetch(`/api/payouts/range?from=${from}&to=${to}`);
}

/** One paid lesson behind a teacher's range figure (GET /api/payouts/range/lessons). */
export interface PayrollRangeLesson {
  id: string;
  payout_id: string;
  session_id: string | null;
  session_date: string | null;
  student_id: string | null;
  student_name: string | null;
  /** A group-class line (docs/groups): the group's name, instead of a student's. */
  group_name?: string | null;
  /** …and the group itself — the block it reads under, group by group (`payroll_by_group`). */
  group_id?: string | null;
  description?: string | null;
  duration_minutes: number | null;
  scheduled_at_utc: string | null;
  amount_minor: number;
  currency: string;
  /** The monthly statement it sits on is finalized. */
  finalized: boolean;
  /** That statement was paid from the treasury: a correction is carried to an open one. */
  carries?: boolean;
  /** Taken off a finalized statement: the paid line stays, its difference went on an open one. */
  removed: boolean;
}

/** A past lesson of the teacher's in the window that pays nothing (unmarked, cancelled, free). */
export interface PayrollLessonNotOnSalary {
  id: string;
  status: SessionStatus;
  duration_minutes: number;
  student_name: string | null;
  session_date: string;
  local_time: string;
}

export interface PayrollLessonRemoval {
  amount_minor: number;
  currency: string | null;
  payout_sealed: boolean;
  student_locked: boolean;
}

export interface PayrollAddedLesson {
  session_id: string;
  statement_year: number;
  statement_month: number;
  /** The lesson's own month is finalized, so it went on this later statement. */
  carried: boolean;
}

export function addPayrollLesson(input: {
  teacher_id: string;
  student_id: string;
  local_datetime: string;
  duration_minutes: number;
}): Promise<PayrollAddedLesson> {
  return apiFetch("/api/payouts/lessons", { method: "POST", body: JSON.stringify(input) });
}

export function attendPayrollLesson(sessionId: string): Promise<PayrollAddedLesson> {
  return apiFetch(`/api/payouts/lessons/${sessionId}/attend`, { method: "POST" });
}

export function getPayrollLessonRemovalPreview(sessionId: string): Promise<PayrollLessonRemoval> {
  return apiFetch(`/api/payouts/lessons/${sessionId}/removal-preview`);
}

export function removePayrollLesson(sessionId: string): Promise<PayrollLessonRemoval> {
  return apiFetch(`/api/payouts/lessons/${sessionId}`, { method: "DELETE" });
}

export function previewPayrollLessonDuration(
  sessionId: string,
  durationMinutes: number,
): Promise<SessionDurationImpact> {
  return apiFetch(`/api/payouts/lessons/${sessionId}/duration-preview?duration_minutes=${durationMinutes}`);
}

export function updatePayrollLessonDuration(
  sessionId: string,
  durationMinutes: number,
): Promise<SessionDurationImpact> {
  return apiFetch(`/api/payouts/lessons/${sessionId}/duration`, {
    method: "PATCH",
    body: JSON.stringify({ duration_minutes: durationMinutes }),
  });
}

export function getPayrollRangeLessons(
  teacherId: string,
  from: string,
  to: string,
  currency?: string,
): Promise<{ lessons: PayrollRangeLesson[]; not_on_salary: PayrollLessonNotOnSalary[] }> {
  const q = new URLSearchParams({ teacher_id: teacherId, from, to });
  if (currency) q.set("currency", currency);
  return apiFetch(`/api/payouts/range/lessons?${q.toString()}`);
}

// ── Live FX rates (financial statistics) ─────────────────────────────────────

/** One foreign currency and how many home-currency units one of its units buys. */
export interface ExchangeRate {
  currency: string;
  /** Home-currency units per 1 unit of `currency` (e.g. EGP per 1 USD). */
  to_home: number;
}

/** GET /api/reports/exchange-rates — live rates into the academy home currency (EGP). */
export interface ExchangeRates {
  home: string;
  /** False when the upstream is unreachable and no cached copy exists. */
  available: boolean;
  /** True when served from a cached copy after an upstream failure. */
  stale: boolean;
  /** Unix seconds of the upstream's last update, or null when unavailable. */
  as_of: number | null;
  source: string | null;
  rates: ExchangeRate[];
}

export function getExchangeRates(): Promise<ExchangeRates> {
  return apiFetch("/api/reports/exchange-rates");
}

// ── Plan gating / entitlements (Sprint 9 §4, §8) ─────────────────────────────

/** Resolved plan features + limits for the current academy (GET /api/entitlements). */
export interface Entitlements {
  plan: string | null;
  /** The academy's profile (see `SessionAcademy.profile`); null outside an academy. */
  profile?: AcademyKind | null;
  capabilities: string[];
  limits: Record<string, number | null>;
  addOns: string[];
  usage: { students?: number; teachers?: number };
}

export function getEntitlements(): Promise<Entitlements> {
  return apiFetch("/api/entitlements");
}

/** The shape of an `upgrade_required` (402) body the `entitled:` middleware returns. */
export interface UpgradePayload {
  error: "upgrade_required";
  message: string;
  feature: string;
  plan: string | null;
}

/** Narrow an ApiError to a 402 plan-gate response (for an upgrade prompt vs a 403). */
export function asUpgradeRequired(err: unknown): UpgradePayload | null {
  if (err instanceof ApiError && err.status === 402) {
    const body = err.body as Partial<UpgradePayload> | undefined;
    if (body?.error === "upgrade_required") {
      return {
        error: "upgrade_required",
        message: body.message ?? "",
        feature: body.feature ?? "",
        plan: body.plan ?? null,
      };
    }
  }
  return null;
}

/** The at-limit payload a create endpoint returns inside a 422 validation error. */
export interface PlanLimitPayload {
  error: "plan_limit_reached";
  resource: string;
  limit: number | null;
  current: number;
  plan: string | null;
  message_en: string;
  message_ar: string;
}

/** Narrow an ApiError to a plan_limit_reached (422) body, if present on any field. */
export function asPlanLimit(err: unknown): PlanLimitPayload | null {
  if (!(err instanceof ApiError) || err.status !== 422) return null;
  const errors = (err.body as { errors?: Record<string, string[]> } | undefined)
    ?.errors;
  for (const messages of Object.values(errors ?? {})) {
    for (const raw of messages) {
      try {
        const parsed = JSON.parse(raw) as Partial<PlanLimitPayload>;
        if (parsed?.error === "plan_limit_reached") {
          return parsed as PlanLimitPayload;
        }
      } catch {
        // not a JSON plan-limit payload — a normal validation message
      }
    }
  }
  return null;
}

// ── Audit log read UI (Sprint 9 §5) ──────────────────────────────────────────

export interface AuditEntry {
  id: string;
  academy_id: string | null;
  academy_name: string | null;
  actor_user_id: string | null;
  actor_name: string | null;
  actor_role: AppRole | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  created_at: string;
}

export interface AuditResult {
  rows: AuditEntry[];
  total: number;
  page: number;
  pageSize: number;
  /** When set, the plan limited the read to this many trailing days (BASIC). */
  depthLimitedDays: number | null;
}

export interface AuditQuery {
  actor?: string;
  action?: string;
  entity?: string;
  entityId?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
}

export function getAudit(q: AuditQuery = {}): Promise<AuditResult> {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(q)) {
    if (v !== undefined && v !== null && v !== "") params.set(k, String(v));
  }
  const s = params.toString();
  return apiFetch(`/api/audit${s ? `?${s}` : ""}`);
}

// ── Plan & add-on management (Super Admin, Sprint 9 §8) ───────────────────────

// ── Admin platform dashboard (Phase 1) ──────────────────────────────────────

export interface AdminDashboardStats {
  academies: {
    total: number;
    active: number;
    trial: number;
    suspended: number;
    recent: number;
  };
  people: { students: number; teachers: number; guardians: number };
  /** How many clients hold each module, and how many of those are still on trial (05 §2). */
  module_distribution: Array<{
    module: ModuleCode;
    client_count: number;
    trial_count: number;
  }>;
  /** How many clients of each type there are. */
  type_distribution: Array<{ client_type: ClientType; client_count: number }>;
}

// ── Super Admin → System health (2026-11-15) ─────────────────────────────────────────────────
// Is the machine running (cron, queue, scheduled tasks, WhatsApp gateway), and which clients need
// stepping in for. Both reads are platform-scoped (platform.manage).

export type HealthSeverity = "OK" | "WARN" | "CRIT";

export interface HealthProblem {
  code:
    | "database_down"
    | "scheduler_never_ran"
    | "scheduler_stopped"
    | "roll_stale"
    | "queue_stuck"
    | "gateway_down"
    | "task_failed"
    | "task_late"
    | "jobs_failed";
  severity: Exclude<HealthSeverity, "OK">;
  params: Record<string, string | number>;
}

export interface ScheduledTask {
  /** The name routes/console.php gives the task. */
  name: string;
  /** The job class doing the work, or null for a scheduled command. */
  job: string | null;
  cron: string;
  last_due_at: string | null;
  next_due_at: string | null;
  /** When it last FINISHED — not when it was queued. */
  last_ok_at: string | null;
  last_failed_at: string | null;
  last_error: string | null;
  /** WAITING = never seen to finish, but tracking only began after its last slot. */
  state: "OK" | "LATE" | "FAILED" | "WAITING";
}

export interface FailedJob {
  id: string;
  job: string | null;
  queue: string;
  failed_at: string;
  /** The first line of the exception. */
  error: string;
}

export interface SystemHealth {
  status: HealthSeverity;
  problems: HealthProblem[];
  app: { environment: string; commit: string | null; deployed_at: string | null };
  database: { ok: boolean };
  scheduler: {
    heartbeat_at: string | null;
    heartbeat_age_seconds: number | null;
    last_roll_at: string | null;
    last_roll_age_hours: number | null;
  };
  queue: {
    pending: number;
    oldest_pending_age_seconds: number | null;
    failed_total: number;
    failed_24h: number;
  };
  tasks: ScheduledTask[];
  failed_jobs: FailedJob[];
  gateway: { configured: boolean; up: boolean; sessions: GatewaySessionCounts | null };
  /** `ok` is null when the store answered without letting us look. */
  storage: { kind: "local" | "remote"; ok: boolean | null };
  checked_at: string;
}

export function getSystemHealth(): Promise<SystemHealth> {
  return apiFetch("/api/admin/system/health");
}

/** Put a dead job back on the queue. */
export function retryFailedJob(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/system/failed-jobs/${id}/retry`, { method: "POST" });
}

/** Dismiss a dead job without running it. */
export function dismissFailedJob(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/system/failed-jobs/${id}`, { method: "DELETE" });
}

// ── Super Admin → client page → Maintenance ─────────────────────────────────────────────────
// The repair commands for one client: list what a tool would do, then apply it.

export type ClientToolKey =
  | "generate_lessons"
  | "finish_removals"
  | "restore_half_undone"
  | "clear_deleted_dues";

export interface ClientTool {
  key: ClientToolKey;
  /** False = nothing to preview: the tool can only be run. */
  preview: boolean;
}

export interface ClientToolRun {
  ok: boolean;
  applied: boolean;
  /** What the command printed. */
  output: string;
}

/** `runnable` is false for a client that is not ACTIVE — the commands skip it. */
export function getClientTools(clientId: string): Promise<{ tools: ClientTool[]; runnable: boolean }> {
  return apiFetch(`/api/admin/clients/${clientId}/tools`);
}

export function runClientTool(clientId: string, tool: ClientToolKey, apply: boolean): Promise<ClientToolRun> {
  return apiFetch(`/api/admin/clients/${clientId}/tools/${tool}`, {
    method: "POST",
    body: JSON.stringify({ apply }),
  });
}

/** What can come back from a client's deletes (Super Admin → client page → Deleted). */
export type DeletedKind =
  | "family"
  | "student"
  | "teacher"
  | "staff"
  | "trial"
  | "lead"
  | "group"
  | "course"
  | "post"
  | "product";

export interface DeletedItem {
  kind: DeletedKind;
  id: string;
  label: string;
  deleted_at: string | null;
  /** The person who deleted it, from the audit trail; null when unknown. */
  deleted_by: string | null;
  detail: {
    phone?: string | null;
    children?: string[];
    guardian?: string | null;
    department?: string | null;
    status?: string | null;
    when?: string | null;
  };
}

/** A permanent delete: only its audit row is left, so it is shown, never restored. */
export interface DeletedLogEntry {
  id: string;
  action: string;
  label: string | null;
  amount_minor: number | null;
  currency: string | null;
  /** A deleted lesson's own date. */
  when: string | null;
  deleted_at: string;
  deleted_by: string | null;
}

/** One line of a restore's report: `key` names what came back (or did not), with a name or a count. */
export interface RestoreLine {
  key: string;
  label?: string | null;
  n?: number;
}

export interface RestoreReport {
  applied: boolean;
  done: RestoreLine[];
  skipped: RestoreLine[];
}

export function getClientDeleted(clientId: string): Promise<{ items: DeletedItem[]; log: DeletedLogEntry[] }> {
  return apiFetch(`/api/admin/clients/${clientId}/deleted`);
}

/** `apply: false` runs the restore and rolls it back — the report is exactly what Apply would do. */
export function restoreClientDeleted(
  clientId: string,
  kind: DeletedKind,
  itemId: string,
  apply: boolean,
): Promise<RestoreReport> {
  return apiFetch(`/api/admin/clients/${clientId}/deleted/${kind}/${itemId}/restore`, {
    method: "POST",
    body: JSON.stringify({ apply }),
  });
}

export type AttentionCode =
  | "whatsapp_disconnected"
  | "whatsapp_failing"
  | "lessons_stopped"
  | "overdue_lessons"
  | "bills_overdue"
  | "trial_ended"
  | "trial_ending"
  | "inactive"
  | "never_signed_in"
  | "storage_near"
  | "storage_full"
  | "lms_period_ended";

export interface AttentionItem {
  code: AttentionCode;
  severity: Exclude<HealthSeverity, "OK">;
  params: Record<string, unknown>;
}

export interface AttentionClient {
  id: string;
  name: string;
  client_type: string | null;
  /** The worst of its items. */
  severity: Exclude<HealthSeverity, "OK">;
  items: AttentionItem[];
}

export interface ClientAttention {
  clients: AttentionClient[];
  counts: { clients: number; crit: number; warn: number };
  checked_at: string;
}

/** Every client with something wrong, worst first. */
export function getClientAttention(): Promise<ClientAttention> {
  return apiFetch("/api/admin/system/attention");
}

/** plans.features documented shape: capabilities ∪ numeric limits. */
export interface PlanFeatures {
  capabilities?: string[];
  limits?: Record<string, number | null>;
}

export interface PlanCatalogItem extends Plan {
  features: PlanFeatures | null;
}

export interface AddOnCatalogItem {
  id: string;
  code: string;
  name: string;
  price_minor: number;
  currency: string;
  feature_key: string;
}

export function getPlanCatalog(): Promise<{
  plans: PlanCatalogItem[];
  addOns: AddOnCatalogItem[];
}> {
  return apiFetch("/api/admin/plans");
}

// ── Role ⇄ capability editor (Phase 7) ──────────────────────────────────────

export interface RolePermissions {
  role: AppRole;
  permissions: string[];
}

export interface RoleCatalog {
  roles: RolePermissions[];
  catalog: string[];
  lockoutCritical: string[];
}

export function getRoles(): Promise<RoleCatalog> {
  return apiFetch("/api/admin/roles");
}

export function setRolePermissions(
  role: AppRole,
  permissions: string[],
): Promise<{ ok: boolean; permissions: string[] }> {
  return apiFetch(`/api/admin/roles/${role}/permissions`, {
    method: "PATCH",
    body: JSON.stringify({ permissions }),
  });
}

// ── Feature flags & platform settings (Phase 6) ─────────────────────────────

export interface FeatureFlag {
  id: string;
  key: string;
  description: string | null;
  enabled: boolean;
}

export function getFeatureFlags(): Promise<{ flags: FeatureFlag[] }> {
  return apiFetch("/api/admin/feature-flags");
}

export function updateFeatureFlag(
  key: string,
  patch: { enabled?: boolean; description?: string | null },
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/feature-flags/${encodeURIComponent(key)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export type PlatformSettings = Record<string, unknown>;

export function getPlatformSettings(): Promise<{ settings: PlatformSettings }> {
  return apiFetch("/api/admin/settings");
}

export function updatePlatformSettings(
  settings: PlatformSettings,
): Promise<{ ok: boolean }> {
  return apiFetch("/api/admin/settings", {
    method: "PATCH",
    body: JSON.stringify({ settings }),
  });
}

// ── Cross-tenant user management (Phase 4) ──────────────────────────────────

export interface PlatformUser {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  is_active: boolean;
  academy_id: string | null;
  academy_name: string | null;
  roles: AppRole[];
  invited_at: string | null;
  created_at: string;
}

export interface PlatformUserRole {
  academy_id: string | null;
  academy_name: string | null;
  role: AppRole;
}

export interface PlatformUserDetail extends Omit<PlatformUser, "roles"> {
  roles: PlatformUserRole[];
}

export interface PlatformUserQuery {
  academy?: string;
  role?: AppRole;
  active?: boolean;
  search?: string;
  page?: number;
  pageSize?: number;
}

export interface PlatformUserResult {
  rows: PlatformUser[];
  total: number;
  page: number;
  pageSize: number;
}

export function listPlatformUsers(
  q: PlatformUserQuery = {},
): Promise<PlatformUserResult> {
  const s = new URLSearchParams();
  if (q.academy) s.set("academy", q.academy);
  if (q.role) s.set("role", q.role);
  if (q.active !== undefined) s.set("active", String(q.active));
  if (q.search) s.set("search", q.search);
  if (q.page) s.set("page", String(q.page));
  if (q.pageSize) s.set("pageSize", String(q.pageSize));
  const qs = s.toString();
  return apiFetch(`/api/admin/users${qs ? `?${qs}` : ""}`);
}

export function getPlatformUser(
  id: string,
): Promise<{ user: PlatformUserDetail }> {
  return apiFetch(`/api/admin/users/${id}`);
}

export function deactivateUser(
  id: string,
): Promise<{ ok: boolean; isActive: boolean }> {
  return apiFetch(`/api/admin/users/${id}/deactivate`, { method: "POST" });
}

export function reactivateUser(
  id: string,
): Promise<{ ok: boolean; isActive: boolean }> {
  return apiFetch(`/api/admin/users/${id}/reactivate`, { method: "POST" });
}

/** `sent` is false when the mail could not go out — say so rather than pretending. */
export function resetUserPassword(
  id: string,
): Promise<{ ok: boolean; sent: boolean }> {
  return apiFetch(`/api/admin/users/${id}/reset-password`, { method: "POST" });
}

/** Roles a Super Admin may hand out inside an academy — never the platform role. */
export type AssignableRole = "ACADEMY_OWNER" | "SUPERVISOR" | "TEACHER" | "STAFF";

export function setUserRole(
  id: string,
  input: {
    academy_id: string;
    role: AssignableRole;
    grant: boolean;
  },
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/users/${id}/roles`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** The gated-feature catalog (FeatureCatalog) that drives the plan/add-on forms. */
export interface CapabilityCatalog {
  capabilities: Record<string, string>;
  limits: Record<string, string>;
  /** Boolean plan flags (e.g. recordingAllowed) — stored in features.limits as 1/0, fail open. */
  flags?: Record<string, string>;
}

export function getCapabilityCatalog(): Promise<CapabilityCatalog> {
  return apiFetch("/api/admin/capabilities");
}

export interface PlanInput {
  name: string;
  price_minor: number;
  currency: string;
  /** The sellable module this plan belongs to (R3; defaults to MANAGEMENT server-side). */
  module?: ModuleCode;
  features: PlanFeatures;
  is_active: boolean;
}

/** @deprecated Packages are gone. The plans table survives only for the legacy resolver fallback. */
export function createPlan(
  input: PlanInput & { code: string },
): Promise<{ planId: string }> {
  return apiFetch("/api/admin/plans", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** @deprecated Packages are gone. The plans table survives only for the legacy resolver fallback. */
export function updatePlan(
  id: string,
  patch: Partial<PlanInput>,
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/plans/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export interface AddOnInput {
  name: string;
  price_minor: number;
  currency: string;
  feature_key: string;
}

export function createAddOn(
  input: AddOnInput & { code: string },
): Promise<{ addOnId: string }> {
  return apiFetch("/api/admin/add-ons", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateAddOn(
  id: string,
  patch: Partial<AddOnInput>,
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/add-ons/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

/** Grants (active + revoked) for one academy. */
export interface AcademyAddOnGrant {
  add_on_id: string;
  is_active: boolean;
  granted_at: string;
  code: string;
  name: string;
  feature_key: string;
}

export function getAcademyAddOns(
  academyId: string,
): Promise<{ addOns: AcademyAddOnGrant[] }> {
  return apiFetch(`/api/admin/academies/${academyId}/addons`);
}

/** @deprecated Packages are gone — a client's modules and price are written from its profile. */
export function setAcademyPlan(
  academyId: string,
  planId: string,
): Promise<{ ok: boolean; changed?: boolean }> {
  return apiFetch(`/api/admin/academies/${academyId}/plan`, {
    method: "POST",
    body: JSON.stringify({ plan_id: planId }),
  });
}

export function setAcademyAddOn(
  academyId: string,
  addOnId: string,
  isActive: boolean,
): Promise<{ ok: boolean; isActive: boolean }> {
  return apiFetch(`/api/admin/academies/${academyId}/addons`, {
    method: "POST",
    body: JSON.stringify({ add_on_id: addOnId, is_active: isActive }),
  });
}

/**
 * POST /api/admin/academies/{id}/owner — (re)provision the academy's first owner login.
 * Idempotent: re-sends the set-password link if the owner already exists, else creates them.
 */
export function provisionAcademyOwner(
  academyId: string,
  input: { ownerFullName: string; ownerEmail: string },
): Promise<{ ownerId: string }> {
  return apiFetch(`/api/admin/academies/${academyId}/owner`, {
    method: "POST",
    body: JSON.stringify({
      owner_full_name: input.ownerFullName,
      owner_email: input.ownerEmail,
    }),
  });
}

export interface AcademyOwner {
  id: string;
  full_name: string;
  email: string;
  is_active: boolean;
}

/**
 * PATCH /api/admin/academies/{id}/owner — change the current owner's login email and/or reset
 * their password directly. At least one field must be provided.
 */
export function updateAcademyOwner(
  academyId: string,
  input: { full_name?: string; phone?: string | null; email?: string; password?: string },
): Promise<{ ok: boolean; changed: string[] }> {
  return apiFetch(`/api/admin/academies/${academyId}/owner`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

// ── Notifications & cancellation approvals (Notifications page) ────────────────

export type CancellationStatus = "PENDING" | "APPROVED" | "REJECTED";

/** One row of the approval queue (Notifications "Classes" tab): a cancellation OR a free-lesson
 *  request. `cancel_type` is null for free requests. */
export interface CancellationRequestRow {
  id: string;
  session_id: string;
  teacher_id: string;
  request_type: "CANCEL" | "FREE";
  cancel_type: "teacher" | "student" | null;
  reason: string | null;
  status: CancellationStatus;
  decided_at: string | null;
  decision_note: string | null;
  seen_by_teacher_at: string | null;
  created_at: string;
  scheduled_at_utc: string;
  duration_minutes: number;
  session_status: SessionStatus;
  student_name: string | null;
  teacher_name: string | null;
  decided_by_name: string | null;
}

export function listCancellationRequests(
  status?: CancellationStatus,
): Promise<{ requests: CancellationRequestRow[] }> {
  const qs = status ? `?status=${status}` : "";
  return apiFetch(`/api/cancellation-requests${qs}`);
}

export function approveCancellation(
  requestId: string,
  input: {
    note?: string;
    /** Owner's per-cancellation billing decision applied on approval. */
    charge_student?: boolean;
    pay_teacher?: boolean;
    /** Share of the lesson the teacher is paid when pay_teacher is true (default 100). */
    teacher_pay_percent?: TeacherPayPercent;
    /** Reason shown to the parent on the invoice line; defaults to the teacher's request reason. */
    reason?: string;
  } = {},
): Promise<{
  ok: boolean;
  status: CancellationStatus;
  sessionStatus: string | null;
}> {
  return apiFetch(`/api/cancellation-requests/${requestId}/approve`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function rejectCancellation(
  requestId: string,
  note?: string,
): Promise<{
  ok: boolean;
  status: CancellationStatus;
  sessionStatus: string | null;
}> {
  return apiFetch(`/api/cancellation-requests/${requestId}/reject`, {
    method: "POST",
    body: JSON.stringify({ note }),
  });
}

export type NotificationType =
  | "REPORT_OVERDUE"
  | "REPORT_REMINDER"
  // Lesson-package alerts (docs/lesson-packages). PACKAGE_UNPAID is the one that answers
  // "he started a new package without paying the old one" — visibility, never a block.
  | "PACKAGE_LOW"
  | "PACKAGE_COMPLETED"
  | "PACKAGE_UNPAID"
  | "NO_ACTIVE_PACKAGE"
  // A centre's subscription alerts (docs/centre-profile/01 "API contract", category SUBSCRIPTIONS).
  | "SUBSCRIPTION_FINISHED"
  | "SUBSCRIPTION_UNPAID"
  | "LESSON_OUTSIDE_SUBSCRIPTION"
  // One per lesson marked attended — the "Attended classes" log, never counted on the bell.
  | "LESSON_ATTENDED"
  // The group lessons' rows in the same two logs (docs/groups): a sheet saved, a lesson cancelled
  // from the board. Anchored on `subject_id` (the group lesson), never on a session.
  | "GROUP_LESSON_ATTENDED"
  | "GROUP_LESSON_CANCELLED";

/** One report-overdue alert (Notifications "Reports" tab). */
export interface NotificationRow {
  id: string;
  type: NotificationType;
  category: "REPORTS" | "PACKAGES" | "ATTENDED" | "CLASSES" | "SUBSCRIPTIONS";
  session_id: string | null;
  /**
   * Anchor for non-session alerts — a lesson_packages.id for the PACKAGE_* types, a group lesson's id
   * for GROUP_LESSON_*, a centre's subscription id for SUBSCRIPTION_*, the student's for
   * LESSON_OUTSIDE_SUBSCRIPTION.
   */
  subject_id: string | null;
  data: {
    student_name?: string | null;
    teacher_name?: string | null;
    teacher_id?: string;
    scheduled_at_utc?: string;
    duration_minutes?: number;
    session_status?: string;
    // Package alerts
    package_id?: string;
    student_id?: string;
    label?: string;
    minutes_left?: number;
    lesson_minutes?: number | null;
    minutes_consumed?: number;
    minutes_overdrawn?: number;
    outstanding_minor?: number;
    currency?: string;
    invoice_id?: string | null;
    reason?: string;
    // A centre's subscription alerts
    subscription_id?: string;
    lessons_sold?: number;
    lessons_used?: number;
    lessons_left?: number;
    outside_count?: number;
    course?: string | null;
    // LESSON_ATTENDED: who recorded it (a teacher, or staff marking on their behalf)
    marked_by_name?: string | null;
    marked_by_role?: string;
    // GROUP_LESSON_ATTENDED / GROUP_LESSON_CANCELLED: the group, and the sheet's count
    group_id?: string;
    group_name?: string | null;
    group_level?: string | null;
    present?: number;
    expected?: number;
  };
  read_at: string | null;
  created_at: string;
}

/**
 * The notification feed. Without a category: the alerts (reports, packages). `"ATTENDED"`: the
 * attended-classes log; `"CLASSES"`: the cancelled-group-lesson log — each fetched on its own so it
 * never crowds the alerts out.
 */
export function listNotifications(category?: "ATTENDED" | "CLASSES" | "SUBSCRIPTIONS"): Promise<{
  notifications: NotificationRow[];
}> {
  return apiFetch(`/api/notifications${category ? `?category=${category}` : ""}`);
}

/** Unread counts that drive the sidebar badge, split by the tabs. */
export interface NotificationSummary {
  classes: number;
  reports: number;
  /** Unread lesson-package alerts — its own tab, so it never inflates the reports count. */
  packages: number;
  /** A centre: unread subscription alerts (finished, unpaid, lessons outside a block). */
  subscriptions?: number;
  /** Pending student progress reports awaiting review (drives the tab badge, not the bell). */
  studentReports: number;
  /** Unread attended-lesson entries — its own tab's count, never part of `total`. */
  attended: number;
  total: number;
}

export function getNotificationsSummary(): Promise<NotificationSummary> {
  return apiFetch("/api/notifications/summary");
}

export function markNotificationRead(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/notifications/${id}/read`, { method: "POST" });
}

export function markAllNotificationsRead(category?: "ATTENDED" | "CLASSES"): Promise<{
  ok: boolean;
  marked: number;
}> {
  return apiFetch("/api/notifications/read-all", {
    method: "POST",
    ...(category ? { body: JSON.stringify({ category }) } : {}),
  });
}

/** Mark just these alerts read: one section of the page, never the whole inbox. */
export function markNotificationsRead(ids: string[]): Promise<{ ok: boolean; marked: number }> {
  return apiFetch("/api/notifications/read-all", { method: "POST", body: JSON.stringify({ ids }) });
}

/**
 * Mark every unread alert of these types read — a whole section, including the ones past the 200 the
 * list returns. The logs (attended, cancelled) are never reached this way.
 */
export function markNotificationTypesRead(types: NotificationType[]): Promise<{ ok: boolean; marked: number }> {
  return apiFetch("/api/notifications/read-all", { method: "POST", body: JSON.stringify({ types }) });
}

// ── Student progress reports (teacher writes → owner reviews) ──────────────────

export type StudentReportStatus = "PENDING" | "APPROVED" | "REJECTED";

/** A student in the calling teacher's report-form picker. */
export interface StudentReportStudent {
  id: string;
  full_name: string;
}

/** One monthly student progress report (teacher's own list, or the owner's review queue). */
export interface StudentReportRow {
  id: string;
  student_id: string;
  teacher_id: string;
  period_month: string; // YYYY-MM-DD (the 1st of the covered month)
  title: string;
  body: string;
  status: StudentReportStatus;
  review_note: string | null;
  reviewed_at: string | null;
  seen_by_teacher_at: string | null;
  created_at: string;
  student_name: string | null;
  reviewed_by_name: string | null;
  /** Present only on the owner's review queue. */
  teacher_name?: string | null;
}

export function listStudentReportStudents(): Promise<{
  students: StudentReportStudent[];
}> {
  return apiFetch("/api/student-reports/students");
}

export function listMyStudentReports(): Promise<{
  reports: StudentReportRow[];
}> {
  return apiFetch("/api/student-reports");
}

export function submitStudentReport(input: {
  student_id: string;
  period_month: string;
  title: string;
  body: string;
}): Promise<{ reportId: string; status: StudentReportStatus }> {
  return apiFetch("/api/student-reports", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function listStudentReportsForReview(
  status?: StudentReportStatus,
): Promise<{ reports: StudentReportRow[] }> {
  const qs = status ? `?status=${status}` : "";
  return apiFetch(`/api/student-reports/review${qs}`);
}

export function approveStudentReport(
  id: string,
  note?: string,
): Promise<{ ok: boolean; status: StudentReportStatus }> {
  return apiFetch(`/api/student-reports/${id}/approve`, {
    method: "POST",
    body: JSON.stringify({ note }),
  });
}

export function rejectStudentReport(
  id: string,
  note?: string,
): Promise<{ ok: boolean; status: StudentReportStatus }> {
  return apiFetch(`/api/student-reports/${id}/reject`, {
    method: "POST",
    body: JSON.stringify({ note }),
  });
}

// ── Free Trials (Free-Trials module) ─────────────────────────────────────────

export type TrialStatus =
  | "SCHEDULED"
  | "COMPLETED"
  | "NO_SHOW"
  | "CANCELLED"
  | "CONVERTED";

export interface TrialRow {
  id: string;
  teacher_id: string;
  teacher_name: string | null;
  student_id: string | null;
  student_name: string | null;
  /** The CRM lead this trial was booked for, when it came from the pipeline. */
  lead_id: string | null;
  crm_lead_name: string | null;
  crm_source: LeadSource | null;
  from_crm: boolean;
  lead_name: string | null;
  lead_whatsapp: string | null;
  lead_email: string | null;
  display_name: string | null;
  is_lead: boolean;
  timezone: string;
  /** The clock the student lives on, when it is not the academy's (picked on the trial, else an existing student's country). */
  student_timezone?: string | null;
  student_country?: string | null;
  scheduled_at_utc: string;
  duration_minutes: number;
  status: TrialStatus;
  outcome_notes: string | null;
  converted_student_id: string | null;
  created_at: string;
  /** scheduled_at_utc + duration — the moment a decision becomes due. */
  ends_at_utc: string;
  /** Still SCHEDULED after its slot ended: nobody recorded attended / no-show. Painted red. */
  needs_decision: boolean;
  /** The number to call — the student's, the CRM lead's, or the inline prospect's. */
  contact_whatsapp: string | null;
  /** The login that booked this trial (from the audit trail); null for imports and old rows. */
  added_by_user_id?: string | null;
  added_by_name?: string | null;
}

export interface TrialSummary {
  total: number;
  scheduled: number;
  upcoming: number;
  /** Trials sitting on the academy's own calendar day (scheduled, or already resolved). */
  today: number;
  /** Scheduled trials whose slot has STARTED with no outcome recorded. */
  awaiting_outcome: number;
  /** Scheduled trials whose slot has ENDED with no outcome — the red queue (sidebar badge). */
  needs_decision: number;
  completed: number;
  no_show: number;
  cancelled: number;
  converted: number;
  /** Trials that came from a CRM lead rather than being booked directly. */
  from_crm: number;
  /** Percentage of resolved trials that became students (0–100). */
  conversion_rate: number;
}

export interface TrialWarning {
  type: string;
  message: string;
  detail?: unknown;
}

export interface TrialInput {
  teacher_id: string;
  student_id?: string | null;
  lead_name?: string | null;
  lead_whatsapp?: string | null;
  lead_email?: string | null;
  /** Local wall-clock "YYYY-MM-DD HH:mm" interpreted in `timezone`. */
  local_datetime?: string;
  scheduled_at_utc?: string;
  timezone?: string | null;
  /** Where the student lives (a zone); null/"" = the academy's own clock. */
  student_timezone?: string | null;
  duration_minutes: number;
  outcome_notes?: string | null;
}

export function listTrials(
  q: DataTableQuery = {},
): Promise<ListResult<TrialRow>> {
  return apiFetch(`/api/trials${toQueryString(q)}`);
}

export function getTrialSummary(): Promise<TrialSummary> {
  return apiFetch("/api/trials/summary");
}

export interface TrialAgendaDay {
  /** Academy-local calendar day, YYYY-MM-DD. */
  date: string;
  /** Trials on that day, cancelled ones left out. */
  total: number;
  needs_decision: number;
}

export interface TrialAgenda {
  /** The academy's timezone — every time on the board is drawn in it. */
  timezone: string;
  /** The academy's own today, YYYY-MM-DD. */
  today: string;
  /** The day `trials` is for. */
  date: string;
  /** The picked day's trials, earliest first, every status. */
  trials: TrialRow[];
  /** One entry per day in [from, to] — the week strip. */
  days: TrialAgendaDay[];
  /** Every undecided trial on ANY day, oldest first (capped; the true count is beside it). */
  needs_decision: TrialRow[];
  needs_decision_count: number;
}

/** GET /api/trials/agenda — the board: one day's trials, the week strip, and the red queue. */
export function getTrialAgenda(params: {
  date?: string;
  from?: string;
  to?: string;
  teacher_id?: string;
}): Promise<TrialAgenda> {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) qs.set(k, v);
  const query = qs.toString();
  return apiFetch(`/api/trials/agenda${query ? `?${query}` : ""}`);
}

/** GET /api/trials/teachers — roster, durations and the academy timezone for "add a trial". */
export function listTrialTeachers(): Promise<{
  teachers: { id: string; full_name: string; specialization: string | null }[];
  durations: number[];
  timezone: string;
}> {
  return apiFetch("/api/trials/teachers");
}

export function createTrial(
  input: TrialInput,
): Promise<{ trialId: string; warnings: TrialWarning[] }> {
  return apiFetch("/api/trials", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateTrial(
  id: string,
  patch: Partial<TrialInput> & { status?: TrialStatus },
): Promise<{ ok: boolean; changed: string[]; warnings?: TrialWarning[] }> {
  return apiFetch(`/api/trials/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

/** Link a completed lead trial to the real student it became (POST /students happens first). */
/** What an attended trial counts as once its student is enrolled. Both off = nowhere, as before. */
export interface TrialLessonCount {
  /** Comes off the student's package, or onto their bill, like any lesson. */
  charge_student: boolean;
  /** Goes on the teacher's statement at their rate. */
  pay_teacher: boolean;
  /** Shown beside the lesson (and on the bill line when charged). */
  reason?: string;
}

export function convertTrial(
  id: string,
  studentId: string,
  count?: TrialLessonCount,
): Promise<{ ok: boolean; studentId: string; sessionId: string | null }> {
  return apiFetch(`/api/trials/${id}/convert`, {
    method: "POST",
    body: JSON.stringify({ student_id: studentId, ...(count ?? {}) }),
  });
}

export function cancelTrial(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/trials/${id}`, { method: "DELETE" });
}

/** Remove a trial from the record entirely (any status) — cancel keeps it as CANCELLED, this doesn't. */
export function deleteTrial(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/trials/${id}/permanent`, { method: "DELETE" });
}

// ── CRM / Leads (CRM module) ─────────────────────────────────────────────────
// A prospective student captured as a lead and walked through one pipeline
// (NEW → CONTACTED → INTERESTED → TRIAL → SUBSCRIBED, + LOST) on a board or list,
// with a per-lead activity timeline. The last two stages are backed by real
// records — a booked trial (which appears on the calendar) and a real student
// (which appears on the Students page) — so the server refuses a bare status
// write to either. Plan-gated by the CRM module (entitled:crm → 402) and
// capability-gated by crm.read / crm.manage (403). Transport only.

export type LeadStatus =
  | "NEW"
  | "CONTACTED"
  | "INTERESTED"
  | "TRIAL"
  | "SUBSCRIBED"
  | "LOST";

/**
 * Where a lead stands on the leads page, one of these at a time. The server reads it from the
 * payment, the trial and the student behind the lead, so what was saved is what shows.
 */
export type LeadStage =
  | "NEW"
  | "NO_REPLY"
  | "CONTACTED"
  | "TRIAL"
  | "TRIAL_DONE"
  | "PAYMENT"
  | "SUBSCRIBED"
  | "LOST";

export const LEAD_STAGES: readonly LeadStage[] = [
  "NEW",
  "NO_REPLY",
  "CONTACTED",
  "TRIAL",
  "TRIAL_DONE",
  "PAYMENT",
  "SUBSCRIBED",
  "LOST",
];

export type LeadSource =
  | "FACEBOOK"
  | "INSTAGRAM"
  | "WHATSAPP"
  | "REFERRAL"
  | "WALK_IN"
  | "PHONE"
  | "WEBSITE"
  | "OTHER";

export const LEAD_SOURCES: readonly LeadSource[] = [
  "FACEBOOK",
  "INSTAGRAM",
  "WHATSAPP",
  "REFERRAL",
  "WALK_IN",
  "PHONE",
  "WEBSITE",
  "OTHER",
];

export interface LeadRow {
  id: string;
  full_name: string;
  whatsapp_phone: string | null;
  source: LeadSource;
  interested_in: string | null;
  status: LeadStatus;
  stage: LeadStage;
  lost_reason: string | null;
  prospect_name?: string | null;
  prospect_age?: number | null;
  /** The sales section the lead is filed under. */
  department?: string | null;
  /** What the academy's site sent with the lead (campaign, ad, country, page…). */
  intake?: Record<string, string> | null;
  last_contact_at?: string | null;
  last_contact_by?: string | null;
  last_result?: ContactResult | null;
  last_note?: string | null;
  /** Whoever on the team touched it last, and when. */
  last_author?: string | null;
  last_action_at?: string | null;
  assignee_id?: string | null;
  work_version?: number;
  payment_state?: "PENDING" | "CONFIRMED" | null;
  quote_minor?: number | null;
  quote_currency?: string | null;
  next_action?: LeadAction | null;
  /** Academy wall clock. Legacy promises may only specify a day. */
  follow_up_time?: string | null;
  follow_up_at: string | null;
  converted_student_id: string | null;
  student_name?: string | null;
  created_at: string;
  /**
   * The lead's current trial, flattened onto the row so a board card renders without a request
   * per card. "Current" = the newest trial that still counts; null when none was ever booked.
   */
  trial_id: string | null;
  trial_status: TrialStatus | null;
  trial_teacher_id: string | null;
  trial_teacher_name: string | null;
  trial_scheduled_at_utc: string | null;
  trial_duration_minutes: number | null;
  trial_notes: string | null;
}

export interface LeadActivity {
  id: string;
  type:
    | "CREATED"
    | "NOTE"
    | "STATUS_CHANGE"
    | "FOLLOW_UP_SET"
    | "TRIAL_BOOKED"
    | "TRIAL_OUTCOME"
    | "CONVERTED";
  body: string | null;
  meta: Record<string, unknown> | null;
  author_name: string | null;
  created_at: string;
}

export type LeadAction = "REPLY" | "CONTACT" | "CONFIRM_TRIAL" | "TRIAL_FEEDBACK" | "REBOOK" | "PAYMENT" | "ENROLL" | "DECISION";
export type ContactResult = "CONTACTED" | "NO_REPLY" | "LATER" | "INTERESTED" | "TRIAL" | "TRIAL_DONE" | "PENDING" | "CONFIRMED" | "CANCEL_PAYMENT" | "LOST";
export type LeadDelays = Record<"before" | "after" | "payment" | "retry", number>;
/** A sales section. `members` and the group come only to a manager. */
export type SalesDepartment = {code: string; name: string; members?: string[]; group_jid?: string | null; group_name?: string | null; commission_minor?: number | null};
export type SalesReminders = {enabled: boolean; times: string[]; group_jid: string | null; group_name: string | null};
export type SalesWorkspace = {
  team: Record<string, string>;
  delays: LeadDelays;
  departments?: SalesDepartment[];
  /** The sections the caller works in; null = all of them. */
  my_departments?: string[] | null;
  reminders?: SalesReminders | null;
  /** The commission for a lead in no section (managers only). */
  commission_minor?: number | null;
};
export type SalesGroup = {id: string; subject: string; size: number};
export function organiseSales(input: {departments: Required<SalesDepartment>[]; reminders: SalesReminders; commission_minor?: number | null}): Promise<{departments: SalesDepartment[]; reminders: SalesReminders}> {
  return apiFetch("/api/crm/workspace/team", {method:"PUT",body:JSON.stringify(input)});
}
export type SalesCommissions = {
  totals: {user_id: string; rep_name: string; currency: string; leads: number; amount_minor: number}[];
  rows: {id: string; lead_id: string; lead_name: string; user_id: string; rep_name: string; department: string | null; amount_minor: number; currency: string; earned_at: string; on_salary: boolean}[];
  can_void: boolean;
};
export function listSalesCommissions(year: number, month: number): Promise<SalesCommissions> {
  return apiFetch(`/api/crm/workspace/commissions?year=${year}&month=${month}`);
}
export function voidSalesCommission(id: string): Promise<{ok: boolean}> {
  return apiFetch(`/api/crm/workspace/commissions/${id}`, {method:"DELETE"});
}
export function listSalesGroups(): Promise<{groups: SalesGroup[]}> {
  return apiFetch("/api/crm/workspace/groups");
}
export function sendSalesReminder(): Promise<{sent: number; groups: number; leads: number; error: string | null}> {
  return apiFetch("/api/crm/workspace/reminders/send", {method:"POST"});
}
/** One save after a contact: where the lead stands now, the next date, a note. Any of the three. */
export interface FollowUpInput {
  version: number;
  result?: ContactResult;
  note?: string;
  /** Academy wall clock, "YYYY-MM-DDTHH:mm". Null takes the date away; left out, it stays. */
  due?: string | null;
  quote_minor?: number;
  quote_currency?: string;
}
export function getSalesWorkspace(): Promise<SalesWorkspace> {
  return apiFetch("/api/crm/workspace");
}
export function configureSales(delays: LeadDelays): Promise<{delays: LeadDelays}> {
  return apiFetch("/api/crm/workspace", {method:"PATCH",body:JSON.stringify(delays)});
}
export function assignLead(id:string, version:number, assignee_id:string|null): Promise<{ok:boolean}> {
  return apiFetch(`/api/crm/leads/${id}/assign`, {method:"POST",body:JSON.stringify({version,assignee_id})});
}
export function saveFollowUp(id:string, input:FollowUpInput):Promise<{ok:boolean; stage:LeadStage}> {
  return apiFetch(`/api/crm/leads/${id}/follow-up`, {method:"POST",body:JSON.stringify(input)});
}
/** Take back a change the WhatsApp assistant made to this lead. 409 = somebody has changed it since. */
export function undoAgentChange(leadId: string, action: string): Promise<{ok: boolean}> {
  return apiFetch(`/api/crm/leads/${leadId}/agent/${action}/undo`, {method:"POST"});
}
/** WhatsApp or the dialler was opened. `keepalive`: the phone is already switching to the other app. */
export function logLeadContact(id:string, via:"whatsapp"|"call"):Promise<{ok:boolean}> {
  return apiFetch(`/api/crm/leads/${id}/contact`, {method:"POST",body:JSON.stringify({via}),keepalive:true});
}

export interface LeadInput {
  department?: string | null;
  prospect_name?: string|null;
  prospect_age?: number | null;
  follow_up_time?: string|null;
  full_name: string;
  whatsapp_phone?: string | null;
  source: LeadSource;
  interested_in?: string | null;
  follow_up_at?: string | null;
  /** Optional first note, stored as the lead's first timeline entry. */
  note?: string | null;
}

export type LeadList = ListResult<LeadRow> & {
  today: string;
  /** How many leads each stage holds under the other filters, whichever tab is open. */
  stages: Record<LeadStage, number>;
  /** Follow-ups planned for today or earlier. */
  due: number;
  campaigns: { name: string; leads: number }[];
};

export function listLeads(q: DataTableQuery = {}): Promise<LeadList> {
  return apiFetch(`/api/crm/leads${toQueryString(q)}`);
}

export function createLead(input: LeadInput): Promise<{ leadId: string }> {
  return apiFetch("/api/crm/leads", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getLead(
  id: string,
): Promise<{ lead: LeadRow; activities: LeadActivity[]; today: string }> {
  return apiFetch(`/api/crm/leads/${id}`);
}

export function updateLead(
  id: string,
  patch: Partial<Omit<LeadInput, "note">> & {
    version?: number;
    status?: LeadStatus;
    lost_reason?: string | null;
  },
): Promise<{ ok: boolean; changed: string[] }> {
  return apiFetch(`/api/crm/leads/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

/** What the trial form sends: a teacher, a local wall-clock slot, and how long it runs. */
export interface LeadTrialInput {
  teacher_id: string;
  /** Local wall-clock "YYYY-MM-DD HH:mm", read in `timezone` (the academy's by default). */
  local_datetime: string;
  timezone?: string | null;
  /** Where the lead lives (a zone); null = the academy's own clock. */
  student_timezone?: string | null;
  duration_minutes: number;
  notes?: string | null;
  /** Move the trial still to come instead of adding a second one. */
  replace?: boolean;
}

/**
 * POST /api/crm/leads/{id}/trial — book the trial that moves a lead into the TRIAL stage.
 * The booking is what puts it on the calendar and into the trials statistics; conflicts come
 * back as `warnings`, never as a refusal.
 */
export function bookLeadTrial(
  id: string,
  input: LeadTrialInput,
): Promise<{ trialId: string; warnings: TrialWarning[] }> {
  return apiFetch(`/api/crm/leads/${id}/trial`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/**
 * The teacher roster the trial form picks from. The CRM serves its own so a delegated sales
 * role never needs `teacher.read` — which would hand it rates, payouts and profiles.
 */
export function listCrmTeachers(): Promise<{
  teachers: { id: string; full_name: string; specialization: string | null }[];
  durations: number[];
  timezone: string;
}> {
  return apiFetch("/api/crm/teachers");
}

/**
 * POST /api/crm/leads/{id}/convert — the SUBSCRIBED stage. The student is created first
 * through the normal student form (POST /students), so every required detail is collected by
 * the one form that owns them; this records the linkage that puts them on the Students page.
 */
export function convertLead(
  id: string,
  studentId: string,
): Promise<{ ok: boolean; studentId: string }> {
  return apiFetch(`/api/crm/leads/${id}/convert`, {
    method: "POST",
    body: JSON.stringify({ student_id: studentId }),
  });
}

export function deleteLead(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/crm/leads/${id}`, { method: "DELETE" });
}

// ── LMS / Courses (LMS module, docs/lms) ─────────────────────────────────────
// The authoring side: staff build on-demand courses — sections of lessons (YouTube / text / PDF /
// audio now; uploaded video + quizzes in later phases) — learners watch on the academy's public
// subdomain. Plan-gated by the LMS module (entitled:lms → 402) and capability-gated by
// course.read / course.manage (403). Transport only.

export type CourseStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED";

export const COURSE_STATUSES: readonly CourseStatus[] = [
  "DRAFT",
  "PUBLISHED",
  "ARCHIVED",
];

/** Lesson kinds. */
export type LessonType =
  | "YOUTUBE"
  | "TEXT"
  | "PDF"
  | "AUDIO"
  | "VIDEO_UPLOAD"
  | "QUIZ";

/**
 * The kinds the editor can create. QUIZ carries no payload field of its own — the API mints an
 * empty quiz for the course on save, which the QuizBuilder then fills in (docs/lms/04 §quizzes).
 */
export const AUTHORABLE_LESSON_TYPES: readonly LessonType[] = [
  "VIDEO_UPLOAD",
  "YOUTUBE",
  "TEXT",
  "PDF",
  "AUDIO",
  "QUIZ",
];

/** How hard a course is. Drives a catalogue facet on the public site, hence a closed set. */
export type CourseLevel =
  | "BEGINNER"
  | "INTERMEDIATE"
  | "ADVANCED"
  | "ALL_LEVELS";

export const COURSE_LEVELS: readonly CourseLevel[] = [
  "BEGINNER",
  "INTERMEDIATE",
  "ADVANCED",
  "ALL_LEVELS",
];

export interface CourseRow {
  id: string;
  title: string;
  slug: string;
  subtitle: string | null;
  status: CourseStatus;
  cover_image_path: string | null;
  published_at: string | null;
  created_at: string;
  lesson_count: number;
  /** Learners with active access. Sent with the course list; absent from the editor's own read. */
  learner_count?: number;
  /**
   * Whether any of those lessons can be opened right now (a video still processing, or one that
   * failed, is a lesson and cannot). Sent with the course list; optional for an older API.
   */
  has_ready_lesson?: boolean;
  /** One-off unlock price in integer minor units, in the academy's currency. 0 = free. */
  price_minor: number;
  /** The price before the discount, as stored. The site shows it only while it is above the price. */
  compare_at_minor?: number | null;
  /** ISO 4217 code the price is denominated in (the academy's default currency). */
  currency: string;
  /** Derived: true when `price_minor` is 0. */
  is_free: boolean;
  /** How this course may be unlocked (docs/lms/10 §1) — checkout, access codes, or both. */
  checkout_enabled: boolean;
  code_enabled: boolean;
  /** Derived: priced + checkout on + the client has a live receiving account. */
  sells_online: boolean;
  /**
   * The server's whole answer to "can a visitor get this course right now" (CourseSale): it has a
   * lesson that can be opened, and it is free, sold at checkout with a live account, or unlocked by
   * codes. A PUBLISHED course with a blocker stays published but is off sale. Optional: an older API
   * omits both.
   */
  available?: boolean;
  sale_blocker?: CourseSaleBlocker | null;
  /**
   * The address a visitor opens this course at, for a PUBLISHED course on a site that has an
   * address; null otherwise. Built by the server (LmsSite) and nowhere else. An absolute URL once
   * the site has a real origin, else an in-app path (`/learn/<handle>/c/<slug>`). Optional: an
   * older API omits it.
   */
  public_url?: string | null;
}

/**
 * Why a course cannot be acquired: nothing in it yet; lessons, but none that can be opened (each
 * waits on a video still processing, or one that failed); or priced with no way to pay or unlock.
 */
export type CourseSaleBlocker = "NO_LESSONS" | "NO_READY_LESSON" | "NO_PAYMENT_ROUTE";

export interface CourseSummary {
  draft: number;
  published: number;
  archived: number;
  total: number;
  /** The academy's currency (ISO 4217) — labels the price field before any course exists. */
  currency: string;
}

export interface Lesson {
  id: string;
  title: string;
  type: LessonType;
  position: number;
  is_preview: boolean;
  duration_seconds: number | null;
  media_asset_id: string | null;
  /** Where the uploaded file stands (a video may still be processing, or have failed); null = no upload. */
  media_status?: MediaStatus | null;
  youtube_video_id: string | null;
  attachment_path: string | null;
  body: string | null;
  /** A QUIZ lesson's quiz, or the optional questions under any other lesson. */
  quiz_id: string | null;
  question_count?: number;
}

export interface CourseSection {
  id: string;
  title: string;
  position: number;
  lessons: Lesson[];
}

/**
 * The sales half of a course (docs/lms/09 §4) — what the buyer weighs that the curriculum cannot
 * say. Every field is optional and empty is the normal state; the public page hides what is unset
 * rather than inventing it.
 */
export interface CourseSalesFields {
  level: CourseLevel | null;
  category: string | null;
  /** "What you'll learn" — the promise the price is attached to. */
  outcomes: string[];
  /** "Before you start" — prerequisites. */
  requirements: string[];
  /** "This course is for you if…" */
  audience: string[];
}

/** The full editor payload: the course row (with description) + its section→lesson outline. */
export interface CourseDetail {
  course: CourseRow & {
    description: string | null;
  } & Partial<CourseSalesFields>;
  sections: CourseSection[];
}

export interface CourseInput {
  title: string;
  subtitle?: string | null;
  description?: string | null;
  /** One-off unlock price in integer minor units (academy currency). 0 / omitted = free. */
  price_minor?: number;
  /** The price before the discount, crossed out on the site. Null for none. */
  compare_at_minor?: number | null;
  /** A READY IMAGE upload to use as the cover; the API stores its key and serves a loadable url. */
  cover_media_asset_id?: string | null;
  /** Sell this course through checkout (docs/lms/10 §1). Default true. */
  checkout_enabled?: boolean;
  /** Accept access codes for this course — the offline channel. Default true. */
  code_enabled?: boolean;
  /** Sales metadata (docs/lms/09 §4). Send `[]` to clear a list; omit to leave it untouched. */
  level?: CourseLevel | null;
  category?: string | null;
  outcomes?: string[];
  requirements?: string[];
  audience?: string[];
}

export interface LessonInput {
  section_id: string;
  type: LessonType;
  title: string;
  is_preview?: boolean;
  duration_seconds?: number | null;
  /** YOUTUBE: the pasted link (server parses the 11-char id). */
  youtube_url?: string | null;
  /** TEXT: markdown body. */
  body?: string | null;
  /** PDF / AUDIO: a link to an external file. */
  url?: string | null;
  /** VIDEO_UPLOAD / uploaded AUDIO: the id of a READY media_asset (see requestMediaUpload). */
  media_asset_id?: string | null;
}

export function listCourses(
  q: DataTableQuery = {},
): Promise<ListResult<CourseRow>> {
  return apiFetch(`/api/courses${toQueryString(q)}`);
}

export function getCourseSummary(): Promise<CourseSummary> {
  return apiFetch("/api/courses/summary");
}

/** The first steps of a new course-platform account, in the order a trainer takes them. */
export type LmsSetupStep = "site" | "payment" | "lesson" | "publish" | "learner";

/**
 * How far a new trainer got towards a first link they can sell from (docs/lms/v1 V1-08;
 * App\Services\Lms\TrainerSetup). Every step is read by the server from what the account really
 * holds; nothing here is ticked by hand. `site` means the trainer put something of their own on the
 * site (a logo, a tagline, a headline, a few words about them), never just "a profile was saved".
 */
export interface LmsSetup {
  /** False once every step is done, and for a client that has been selling for months. */
  show: boolean;
  done: Record<LmsSetupStep, boolean>;
  /**
   * True when `done.payment` holds with NO live receiving account: a course is already on offer
   * without one (it is free, or unlocked by access codes).
   */
  payment_not_needed: boolean;
  /** The course to carry on with for the lesson and publish steps; null when there is none. */
  course_id: string | null;
  /** The newest course on offer and its public address: the link to hand out. */
  share: { course_id: string; title: string; url: string } | null;
}

/** What waits on the trainer right now (App\Services\Lms\TrainerSetup). Counts are whole numbers. */
export interface LmsAttention {
  /** Papers the trainer has still to mark. Optional: an older API omits it. */
  papers?: number;
  /** Orders whose transfer receipt waits for a decision. Null = this person may not see orders. */
  receipts: number | null;
  /** Published courses that are not on offer, newest first (at most five named), with the reason. */
  off_sale: {
    count: number;
    courses: { id: string; title: string; sale_blocker: CourseSaleBlocker | null }[];
  };
  /** Lessons whose uploaded video failed processing (at most five named). */
  failed_videos: {
    count: number;
    lessons: { lesson_id: string; lesson_title: string; course_id: string; course_title: string }[];
  };
}

/** The LMS client's own dashboard — the course platform's home screen (docs/lms). */
export interface LmsDashboard {
  stats: {
    courses: number;
    published_courses: number;
    draft_courses: number;
    lessons: number;
    learners: number;
    active_learners: number;
    enrollments: number;
    active_enrollments: number;
    codes: number;
    active_codes: number;
    redeemed_codes: number;
    certificates: number;
    /** The bookshop (docs/lms/11) — the catalogue's second shelf. */
    products: number;
    published_products: number;
    draft_products: number;
    /** Papers the trainer has still to mark. Optional: an older API omits it. */
    papers_waiting?: number;
    /** Learners holding at least one ACTIVE download entitlement. */
    product_owners: number;
  };
  storage: LmsStorageUsage;
  /**
   * The trainer's own plan (docs/lms/v1 V1-07): where it stands, usage against the caps (a null
   * limit = no cap set), the price this client agreed in its account (owner only, null otherwise —
   * never a catalogue price) and its pay page (owner only). Null when no subscription governs it.
   */
  plan?: {
    standing: SubscriptionStanding;
    usage: {
      courses: { used: number; limit: number | null };
      learners: { used: number; limit: number | null };
    };
    price: { amount_minor: number; currency: string; interval: string } | null;
    pay_url: string | null;
  } | null;
  site: {
    subdomain: string | null;
    /** Absolute URL once DNS is configured, else the in-app `/learn/<subdomain>` path. */
    url: string | null;
    root_domain: string | null;
    /** False ⇒ subdomain routing is not configured and `url` is an in-app path, not an origin. */
    configured: boolean;
    published_courses: number;
  };
  recent_enrollments: {
    id: string;
    learner_name: string;
    course_title: string;
    enrolled_at: string | null;
  }[];
  top_courses: {
    id: string;
    title: string;
    slug: string;
    status: CourseStatus;
    learners: number;
  }[];
  /** The first steps of a new account. Optional: an older API omits it. */
  setup?: LmsSetup;
  /** What needs the trainer now. Optional: an older API omits it. */
  attention?: LmsAttention;
}

export function getLmsDashboard(): Promise<LmsDashboard> {
  return apiFetch("/api/courses/dashboard");
}

/**
 * The client's public-site content (docs/lms/09) — the per-client half of the shared learner-site
 * template. `LearnSiteContent` is the same shape the public site consumes, so the editor and the
 * site can never disagree about a field.
 */
export interface LmsSiteProfile {
  /** What the site renders: the client's content laid over the structural defaults. */
  content: LearnSiteContent;
  /** The bare defaults, so the editor can show what an empty field falls back to. */
  defaults: LearnSiteContent;
  /** False until the client saves for the first time. */
  configured: boolean;
  site: {
    subdomain: string | null;
    url: string | null;
    root_domain: string | null;
    configured: boolean;
  };
}

export function getLmsSiteProfile(): Promise<LmsSiteProfile> {
  return apiFetch("/api/courses/site");
}

export function saveLmsSiteProfile(
  content: LearnSiteContent,
): Promise<LmsSiteProfile> {
  return apiFetch("/api/courses/site", {
    method: "PUT",
    body: JSON.stringify(content),
  });
}

export function createCourse(
  input: CourseInput,
): Promise<{ courseId: string }> {
  return apiFetch("/api/courses", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getCourse(id: string): Promise<CourseDetail> {
  return apiFetch(`/api/courses/${id}`);
}

export function updateCourse(
  id: string,
  patch: Partial<CourseInput> & {
    slug?: string;
    cover_image_path?: string | null;
  },
): Promise<{
  ok: boolean;
  changed: string[];
  /** The course's sale state after the edit — an edit can take a live course off sale. */
  sale?: { available: boolean; sale_blocker: CourseSaleBlocker | null };
}> {
  return apiFetch(`/api/courses/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function setCourseStatus(
  id: string,
  status: CourseStatus,
): Promise<{ ok: boolean; status: CourseStatus }> {
  return apiFetch(`/api/courses/${id}/publish`, {
    method: "POST",
    body: JSON.stringify({ status }),
  });
}

export function deleteCourse(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/${id}`, { method: "DELETE" });
}

export function addSection(
  courseId: string,
  title: string,
): Promise<{ sectionId: string }> {
  return apiFetch(`/api/courses/${courseId}/sections`, {
    method: "POST",
    body: JSON.stringify({ title }),
  });
}

export function updateSection(
  courseId: string,
  id: string,
  title: string,
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/${courseId}/sections/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ title }),
  });
}

export function deleteSection(
  courseId: string,
  id: string,
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/${courseId}/sections/${id}`, {
    method: "DELETE",
  });
}

export function reorderSections(
  courseId: string,
  ids: string[],
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/${courseId}/sections/reorder`, {
    method: "POST",
    body: JSON.stringify({ ids }),
  });
}

export function addLesson(
  courseId: string,
  input: LessonInput,
): Promise<{ lessonId: string }> {
  return apiFetch(`/api/courses/${courseId}/lessons`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateLesson(
  courseId: string,
  id: string,
  patch: Partial<LessonInput>,
): Promise<{ ok: boolean; changed: string[] }> {
  return apiFetch(`/api/courses/${courseId}/lessons/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteLesson(
  courseId: string,
  id: string,
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/${courseId}/lessons/${id}`, {
    method: "DELETE",
  });
}

export function reorderLessons(
  courseId: string,
  sectionId: string,
  ids: string[],
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/${courseId}/lessons/reorder`, {
    method: "POST",
    body: JSON.stringify({ section_id: sectionId, ids }),
  });
}

// ── LMS media uploads (VOD, docs/lms/04) ─────────────────────────────────────
// Reserve a media_asset (server enforces the plan storage cap), PUT the file straight to the
// returned target (presigned S3, or a signed proxy route on a local disk), then confirm it READY.
// The READY asset's id goes on a VIDEO_UPLOAD / AUDIO lesson.

export type MediaKind = "VIDEO" | "AUDIO" | "IMAGE" | "DOCUMENT";
export type MediaStatus =
  | "PENDING"
  | "UPLOADING"
  | "PROCESSING"
  | "READY"
  | "FAILED";

export interface MediaUploadTarget {
  url: string;
  method: string;
  headers: Record<string, string>;
}

export interface MediaAsset {
  id: string;
  kind: MediaKind;
  status: MediaStatus;
  size_bytes: number | null;
  duration_seconds: number | null;
  original_filename: string | null;
  error: string | null;
  /** Processing can be started again from the stored source — no second upload (retryMediaProcessing). */
  can_retry: boolean;
}

export function requestMediaUpload(input: {
  filename: string;
  content_type: string;
  kind: MediaKind;
  size_bytes: number;
}): Promise<{ mediaAssetId: string; upload: MediaUploadTarget }> {
  return apiFetch("/api/courses/media/upload-url", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getMediaAsset(id: string): Promise<MediaAsset> {
  return apiFetch(`/api/courses/media/${id}`);
}

export function confirmMediaUploaded(
  id: string,
): Promise<{ status: MediaStatus; size_bytes: number }> {
  return apiFetch(`/api/courses/media/${id}/uploaded`, { method: "POST" });
}

/** Process a FAILED (or abandoned) video again from the source that is still stored. */
export function retryMediaProcessing(
  id: string,
): Promise<{ status: MediaStatus; size_bytes: number }> {
  return apiFetch(`/api/courses/media/${id}/retry`, { method: "POST" });
}

/**
 * The PUT to storage did not complete. `status` is what storage answered — 403 is a link that had
 * expired — or null when no answer came at all (connection lost, or blocked before it left).
 */
export class MediaUploadError extends Error {
  constructor(public readonly status: number | null) {
    super(status === null ? "Upload failed" : `Upload failed (${status})`);
    this.name = "MediaUploadError";
  }
}

/** PUT the file straight to the upload target (S3 or the signed proxy), reporting 0–100% progress. */
export function uploadFileToTarget(
  target: MediaUploadTarget,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open(target.method, target.url, true);
    for (const [key, value] of Object.entries(target.headers)) {
      xhr.setRequestHeader(key, value);
    }
    if (!("Content-Type" in target.headers) && file.type) {
      xhr.setRequestHeader("Content-Type", file.type);
    }
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && onProgress)
        onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () =>
      xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new MediaUploadError(xhr.status));
    xhr.onerror = () => reject(new MediaUploadError(null));
    xhr.send(file);
  });
}

// ── LMS quizzes (builder, docs/lms/04) ───────────────────────────────────────
// A quiz belongs to a course and is attached to a QUIZ lesson (lessons.quiz_id). The builder sends the
// whole quiz at once: a question or an answer that keeps its `id` is changed in place, one that is
// left out is retired, and nothing a learner answered is lost. Correct-answer flags are visible to staff here — the
// learner endpoints never return them; grading is server-side.

export type QuestionType = LearnQuestionType;

/** The types answered by picking from a list: all that the school's own builder writes. */
export const CHOICE_TYPES: readonly QuestionType[] = ["SINGLE", "MULTIPLE", "TRUE_FALSE"];

export const QUESTION_TYPES: readonly QuestionType[] = [
  ...CHOICE_TYPES,
  "TEXT",
  "NUMBER",
  "BLANKS",
  "MATCH",
  "ORDER",
  "LONG",
  "FILE",
];

export interface QuizOptionInput {
  id?: string;
  text: string;
  is_correct: boolean;
  /** Null takes the picture off. Left out, what is saved stays. */
  media_asset_id?: string | null;
}

/** What a question that is not a choice is asked and marked by. Each type reads only its own keys. */
export interface QuestionSpec {
  /** TEXT */
  accepted?: string[];
  /** NUMBER */
  value?: number | null;
  tolerance?: number;
  /** MATCH */
  pairs?: Array<{ left: string; right: string }>;
  /** ORDER: in the right order. */
  items?: string[];
  /** BLANKS: one for each ___ in the prompt. */
  blanks?: Array<{ accepted: string[] }>;
  /** FILE: what it takes, and how many. */
  kinds?: QuizFileKind[];
  max_files?: number;
}

export interface QuizQuestionInput {
  id?: string;
  prompt: string;
  type: QuestionType;
  points: number;
  /** Shown to the learner with the right answers. Left out, what is saved stays. */
  explanation?: string | null;
  media_asset_id?: string | null;
  spec?: QuestionSpec;
  options: QuizOptionInput[];
}

/** When a learner sees the right answers: never, once passed or out of tries, or after each attempt. */
export type QuizShowAnswers = "NEVER" | "AFTER_DONE" | "AFTER_ATTEMPT";
export const QUIZ_SHOW_ANSWERS: readonly QuizShowAnswers[] = [
  "AFTER_DONE",
  "AFTER_ATTEMPT",
  "NEVER",
];

/** How a quiz behaves, beside its pass mark and its tries. A save changes only what it carries. */
export interface QuizOptions {
  kind: QuizKind;
  show_answers: QuizShowAnswers;
  /** How long a paper stays open; null for as long as it takes. */
  duration_minutes: number | null;
  /** On the academy's clock, as a `datetime-local` field holds it: "2026-12-22T14:00". */
  opens_at: string | null;
  closes_at: string | null;
  /** From handing one paper in to starting the next. */
  retry_wait_minutes: number | null;
  shuffle_questions: boolean;
  shuffle_options: boolean;
  /** Part of the points for part of an answer with several right options. */
  partial_credit: boolean;
  one_by_one: boolean;
}

export interface QuizDetail {
  quiz: {
    id: string;
    course_id: string;
    title: string | null;
    pass_mark: number;
    max_attempts: number | null;
  } & QuizOptions;
  questions: Array<{
    id: string;
    prompt: string;
    type: QuestionType;
    points: number;
    explanation: string | null;
    media: QuizMedia | null;
    /** Null for a question answered by picking. */
    spec: QuestionSpec | null;
    options: Array<{ id: string; text: string; is_correct: boolean; media: QuizMedia | null }>;
  }>;
  /** What each paper takes from the question bank, beside the questions above. */
  draws: QuizDraw[];
}

export type QuestionDifficulty = "EASY" | "MEDIUM" | "HARD";
export const QUESTION_DIFFICULTIES: readonly QuestionDifficulty[] = ["EASY", "MEDIUM", "HARD"];

/** "Take this many from that category". No category is the questions without one; no difficulty is any. */
export interface QuizDrawInput {
  category_id: string | null;
  difficulty: QuestionDifficulty | null;
  take: number;
}

export interface QuizDraw extends QuizDrawInput {
  id: string;
  category: string | null;
  /** How many questions it could take from today. */
  available: number;
}

export interface QuizSaveInput extends Partial<QuizOptions> {
  title?: string | null;
  pass_mark?: number;
  max_attempts?: number | null;
  questions: QuizQuestionInput[];
  /** Left out, the rules that are saved stay. */
  draws?: QuizDrawInput[];
}

export function createQuiz(
  courseId: string,
  input: {
    title?: string | null;
    pass_mark?: number;
    max_attempts?: number | null;
  } = {},
): Promise<{ quizId: string }> {
  return apiFetch(`/api/courses/${courseId}/quizzes`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Gives a lesson its optional questions — returns the existing quiz, or attaches a new empty one. */
export function ensureLessonQuestions(
  courseId: string,
  lessonId: string,
): Promise<{ quizId: string }> {
  return apiFetch(`/api/courses/${courseId}/lessons/${lessonId}/questions`, { method: "POST" });
}

export function getQuiz(courseId: string, quizId: string): Promise<QuizDetail> {
  return apiFetch(`/api/courses/${courseId}/quizzes/${quizId}`);
}

export function saveQuiz(
  courseId: string,
  quizId: string,
  input: QuizSaveInput,
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/${courseId}/quizzes/${quizId}`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

export function deleteQuiz(
  courseId: string,
  quizId: string,
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/${courseId}/quizzes/${quizId}`, {
    method: "DELETE",
  });
}

// ── LMS question bank (docs/lms/v1 V1-11) ─────────────────────────────────────
// Questions that belong to no quiz. One reaches a quiz as a copy: picked in the builder, which saves
// it as a new question of that quiz, or drawn onto a paper by a rule (QuizDraw).

export type BankQuestion = QuizDetail["questions"][number] & {
  category_id: string | null;
  category: string | null;
  difficulty: QuestionDifficulty | null;
};

export interface BankCategory {
  id: string;
  name: string;
  count: number;
}

export interface BankPage {
  questions: BankQuestion[];
  /** Every question the filters find, not only this page. */
  total: number;
  limit: number;
  categories: BankCategory[];
  /** How many questions can be drawn, by category and difficulty. */
  pool: Array<{ category_id: string | null; difficulty: QuestionDifficulty | null; count: number }>;
}

export interface BankFilters {
  search?: string;
  /** A category's id, or "none" for the questions without one. */
  category?: string;
  difficulty?: QuestionDifficulty;
  type?: QuestionType;
  offset?: number;
}

/** A question as the bank is sent it: a category is named by its words, and made when it is new. */
export type BankQuestionInput = QuizQuestionInput & {
  category?: string | null;
  difficulty?: QuestionDifficulty | null;
};

export function listBankQuestions(filters: BankFilters = {}): Promise<BankPage> {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (value !== undefined && value !== "") query.set(key, String(value));
  }
  const tail = query.toString();
  return apiFetch(`/api/courses/quizzes/bank${tail === "" ? "" : `?${tail}`}`);
}

export function addBankQuestions(questions: BankQuestionInput[]): Promise<{ ids: string[] }> {
  return apiFetch("/api/courses/quizzes/bank", {
    method: "POST",
    body: JSON.stringify({ questions }),
  });
}

export function saveBankQuestion(id: string, question: BankQuestionInput): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/quizzes/bank/${id}`, {
    method: "PUT",
    body: JSON.stringify(question),
  });
}

export function deleteBankQuestion(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/quizzes/bank/${id}`, { method: "DELETE" });
}

/** A name another category has joins the two: `id` is where the questions are now. */
export function renameBankCategory(id: string, name: string): Promise<{ id: string }> {
  return apiFetch(`/api/courses/quizzes/bank/categories/${id}`, {
    method: "PUT",
    body: JSON.stringify({ name }),
  });
}

export type QuestionImportReason =
  | "prompt_missing"
  | "type_unknown"
  | "answers_few"
  | "answers_many"
  | "correct_missing"
  | "correct_unknown"
  | "points_invalid"
  | "difficulty_unknown"
  | "blanks_mismatch"
  | "pairs_invalid"
  | "items_few"
  | "too_long";

/** A question a file would make, in the shape an editor writes one. */
export interface ImportedQuestion {
  prompt: string;
  type: QuestionType;
  points: number;
  explanation: string | null;
  options: Array<{ text: string; is_correct: boolean }>;
  spec: QuestionSpec | null;
  category: string | null;
  difficulty: QuestionDifficulty | null;
}

export interface QuestionImportRow {
  /** The row's number in the file. */
  line: number;
  prompt: string;
  /** `existing`: the bank has these words already. `duplicate`: an earlier row, `same_as`, has them. */
  state: "good" | "existing" | "duplicate" | "error";
  reason: QuestionImportReason | null;
  same_as: number | null;
  question: ImportedQuestion | null;
}

export interface QuestionImportPreview {
  rows: QuestionImportRow[];
  counts: Record<QuestionImportRow["state"], number>;
}

/** What an Excel or CSV file of questions would be. Nothing is written. */
export function previewQuestionImport(file: File): Promise<QuestionImportPreview> {
  const body = new FormData();
  body.append("file", file);
  return apiFetch("/api/courses/quizzes/import/preview", { method: "POST", body });
}

/** The whole quiz, as a new quiz lesson at the end of another course. */
export function copyQuizToCourse(
  quizId: string,
  courseId: string,
): Promise<{ quizId: string; lessonId: string }> {
  return apiFetch(`/api/courses/quizzes/${quizId}/copy`, {
    method: "POST",
    body: JSON.stringify({ course_id: courseId }),
  });
}

/** The quiz's own questions, copied into the bank but for the ones it has already. */
export function copyQuizToBank(
  quizId: string,
  category: string | null,
): Promise<{ added: number; skipped: number }> {
  return apiFetch(`/api/courses/quizzes/${quizId}/to-bank`, {
    method: "POST",
    body: JSON.stringify({ category }),
  });
}

// ── LMS quizzes: cross-course listing + results ──────────────────────────────
// A quiz is otherwise only reachable through the lesson it hangs off; these two power the /lms/quizzes
// workspace page and its per-quiz results view.

export interface QuizRow {
  id: string;
  kind: QuizKind;
  title: string | null;
  pass_mark: number;
  max_attempts: number | null;
  created_at: string | null;
  course_id: string;
  course_title: string;
  course_status: string;
  /** null when no lesson references this quiz — it exists but no learner can reach it. */
  lesson_id: string | null;
  lesson_title: string | null;
  /** QUIZ when the lesson is the quiz itself; any other kind carries it as optional questions. */
  lesson_type: string | null;
  /** What a paper asks: the quiz's own questions and the ones it draws from the bank. */
  question_count: number;
  /** Of them, the ones each paper draws for itself. */
  drawn_count: number;
  total_points: number;
  attempt_count: number;
  /** Of them, the ones the trainer has still to mark: they have neither passed nor failed. */
  waiting_count: number;
  learner_count: number;
  passed_count: number;
  /** null until at least one attempt has been submitted. */
  avg_score: number | null;
}

export interface QuizAttemptRow extends QuizAttemptLine {
  learner_id: string;
  learner_name: string;
  learner_email: string;
  started_at: string | null;
}

/** What one learner has used of a quiz's tries. `max_attempts` is theirs: extra tries are in it. */
export interface QuizTries {
  attempts_used: number;
  attempts_left: number | null;
  max_attempts: number | null;
}

export interface QuizAttemptDetail extends QuizPaper, QuizTries {
  quiz_id: string;
  /** The quiz's closing has passed: nobody starts a paper until it is moved. */
  quiz_closed: boolean;
  learner: { id: string; name: string; email: string };
}

/** A quiz one learner has handed papers in for. */
export interface LearnerQuiz extends QuizTries {
  id: string;
  title: string | null;
  course_title: string;
  passed: boolean;
  best_score: number | null;
  attempts: QuizAttemptLine[];
}

export interface QuizQuestionStat {
  id: string;
  prompt: string;
  type: QuestionType;
  points: number;
  correct_count: number;
  /** The answers that were marked, and the papers it was on. */
  attempts: number;
  asked: number;
  /**
   * Percent of the marked answers that were right; of a question a person marks, how much of its points
   * they earned. Null before any.
   */
  correct_rate: number | null;
  /** Drawn from the bank onto some papers, not one of the quiz's own. */
  drawn: boolean;
}

export interface QuizResults {
  quiz: {
    id: string;
    kind: QuizKind;
    title: string | null;
    pass_mark: number;
    max_attempts: number | null;
    course_id: string;
    course_title: string;
    lesson_title: string | null;
    lesson_type: string | null;
  };
  summary: {
    attempts: number;
    waiting: number;
    learners: number;
    passed: number;
    passed_learners: number;
    avg_score: number | null;
    best_score: number | null;
    worst_score: number | null;
  };
  attempts: QuizAttemptRow[];
  /** True when `attempts` is only the most recent slice — the summary still covers every attempt. */
  attempts_truncated: boolean;
  questions: QuizQuestionStat[];
}

export function listQuizzes(): Promise<{ quizzes: QuizRow[] }> {
  return apiFetch("/api/courses/quizzes");
}

export function getQuizResults(quizId: string): Promise<QuizResults> {
  return apiFetch(`/api/courses/quizzes/${quizId}/results`);
}

/** Every handed-in attempt, for a file: the results page holds only the latest. */
export function listQuizAttempts(quizId: string): Promise<{
  attempts: Array<QuizAttemptRow & { learner_phone: string | null }>;
  truncated: boolean;
}> {
  return apiFetch(`/api/courses/quizzes/${quizId}/attempts`);
}

/** A paper that waits for the trainer's marks. */
export interface WaitingPaper extends QuizAttemptLine {
  learner_id: string;
  learner_name: string;
  quiz_id: string;
  quiz_title: string | null;
  kind: QuizKind;
  lesson_title: string | null;
  course_title: string;
  /** How many of its answers they have to mark. */
  to_mark: number;
}

/** The papers that wait, the oldest first. `count` is of all of them; the list may be shorter. */
export function listWaitingPapers(): Promise<{ count: number; papers: WaitingPaper[] }> {
  return apiFetch("/api/courses/quizzes/waiting");
}

export interface QuizMarkInput {
  question_id: string;
  points: number;
  comment: string | null;
}

/** The marks for every answer a person marks on this paper; sent again, they change. */
export function markQuizAttempt(
  attemptId: string,
  marks: QuizMarkInput[],
): Promise<{ attempt: QuizAttemptDetail }> {
  return apiFetch(`/api/courses/quizzes/attempts/${attemptId}/marks`, {
    method: "PUT",
    body: JSON.stringify({ marks }),
  });
}

/** A file a learner handed in, as an object URL the caller lets go of (lib/use-file-url.ts). */
export function quizFileUrl(fileId: string): Promise<string> {
  return fetchPrivateFileUrl(`/api/courses/quizzes/files/${fileId}`);
}

export function getQuizAttempt(attemptId: string): Promise<{ attempt: QuizAttemptDetail }> {
  return apiFetch(`/api/courses/quizzes/attempts/${attemptId}`);
}

/** The paper goes and its try comes back; a lesson it finished, and a certificate, stay. */
export function deleteQuizAttempt(attemptId: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/quizzes/attempts/${attemptId}`, { method: "DELETE" });
}

/** One more try for this learner alone. */
export function giveExtraAttempt(quizId: string, learnerId: string): Promise<QuizTries> {
  return apiFetch(`/api/courses/quizzes/${quizId}/learners/${learnerId}/extra-attempt`, {
    method: "POST",
  });
}

// ── LMS dashboard: access codes + learners (staff side) ──────────────────────

export interface AccessCode {
  id: string;
  code: string;
  label: string | null;
  /** null = unlimited redemptions; 1 = single-use. */
  max_redemptions: number | null;
  redemptions_count: number;
  expires_at: string | null;
  is_active: boolean;
  course_titles: string[];
}

export interface CourseLearnerRow {
  id: string;
  full_name: string;
  email: string;
  phone: string | null;
  status: "ACTIVE" | "BLOCKED";
  enrollment_count: number;
  /** Books this learner owns (docs/lms/11) — an entitlement, not an enrollment. */
  product_count: number;
  /**
   * Lessons finished, out of the lessons there are now, over their active enrolments. Optional: an
   * older API omits both.
   */
  lessons_done?: number;
  lessons_total?: number;
  last_login_at: string | null;
  /** For the export. Optional: an older API omits both. */
  created_at?: string;
  course_titles?: string[];
}

export interface LearnerEnrollment {
  course_id: string;
  title: string;
  status: "ACTIVE" | "REVOKED";
  enrolled_at: string;
  /** Progress in this course, as on the list. Optional: an older API omits both. */
  lessons_done?: number;
  lessons_total?: number;
}

/**
 * A book the learner owns. Kept apart from `LearnerEnrollment` rather than folded in: a book has no
 * progress and no certificate, so pretending it is an enrollment would put empty columns on screen.
 */
export interface LearnerProduct {
  product_id: string;
  title: string;
  status: "ACTIVE" | "REVOKED";
  granted_at: string;
  download_count: number;
}

export function listCodes(): Promise<{ codes: AccessCode[] }> {
  return apiFetch("/api/courses/codes");
}

export function generateCodes(input: {
  course_ids: string[];
  count: number;
  max_redemptions?: number | null;
  expires_at?: string | null;
  label?: string | null;
}): Promise<{ codes: { id: string; code: string }[] }> {
  return apiFetch("/api/courses/codes/batch", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateCode(
  id: string,
  patch: {
    is_active?: boolean;
    label?: string | null;
    expires_at?: string | null;
  },
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/codes/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteCode(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/codes/${id}`, { method: "DELETE" });
}

/** Whether a coupon works for someone new, in the order the checkout refuses it. The server's word. */
export type CouponState = "active" | "inactive" | "expired" | "used";

/** A discount code for courses (docs/lms/v1 V1-10). */
export interface Coupon {
  id: string;
  code: string;
  kind: "PERCENT" | "AMOUNT";
  /** 1–100 for a percentage; integer minor units of the academy's currency for an amount. */
  value: number;
  /** Null when it works on every course. */
  course_id: string | null;
  course_title: string | null;
  ends_at: string | null;
  max_uses: number | null;
  uses: number;
  is_active: boolean;
  state: CouponState;
  created_at: string | null;
}

export interface CouponInput {
  kind: Coupon["kind"];
  value: number;
  course_id: string | null;
  /** A day (`YYYY-MM-DD`): it works until that day ends on the academy's clock. */
  ends_at?: string | null;
  max_uses: number | null;
}

export function listCoupons(): Promise<{ coupons: Coupon[]; currency: string }> {
  return apiFetch("/api/courses/coupons");
}

export function createCoupon(input: CouponInput & { code: string }): Promise<{ coupon: Coupon }> {
  return apiFetch("/api/courses/coupons", { method: "POST", body: JSON.stringify(input) });
}

/** Everything but the code. Orders already made keep the discount they were made with. */
export function updateCoupon(
  id: string,
  patch: Partial<CouponInput> & { is_active?: boolean },
): Promise<{ coupon: Coupon }> {
  return apiFetch(`/api/courses/coupons/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
}

export function deleteCoupon(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/coupons/${id}`, { method: "DELETE" });
}

export function listCourseLearners(): Promise<{
  learners: CourseLearnerRow[];
}> {
  return apiFetch("/api/courses/learners");
}

export function getCourseLearner(id: string): Promise<{
  learner: Omit<
    CourseLearnerRow,
    | "enrollment_count"
    | "product_count"
    | "last_login_at"
    | "lessons_done"
    | "lessons_total"
    | "created_at"
    | "course_titles"
  >;
  enrollments: LearnerEnrollment[];
  products: LearnerProduct[];
  /** The quizzes they handed papers in for. Empty for someone who may not read the courses. */
  quizzes?: LearnerQuiz[];
  /** Where they are signed in now, the newest sign-in first. */
  devices?: LearnerDevice[];
  /** How many the trainer allows; null is no limit. */
  max_devices?: number | null;
}> {
  return apiFetch(`/api/courses/learners/${id}`);
}

export interface LearnerDevice {
  id: string;
  /** "iPhone, Safari"; null for a sign-in from before devices were named, or an unknown browser. */
  name: string | null;
  signed_in_at: string | null;
  last_used_at: string | null;
}

/** Sign a student out everywhere. Each of those devices is told the trainer did it. */
export function resetLearnerDevices(id: string): Promise<{ ok: boolean; signed_out: number }> {
  return apiFetch(`/api/courses/learners/${id}/devices/reset`, { method: "POST" });
}

/** What adding one student came to: a new account, courses opened on the one they had, or nothing to do. */
export type LearnerAddStatus = "created" | "opened" | "unchanged";

/**
 * Add a student by hand (docs/lms/v1 V1-10). They get a link to choose their own password; it is
 * never in this answer. An email that has an account is given the courses instead.
 */
export function addCourseLearner(input: {
  full_name: string;
  email: string;
  phone?: string | null;
  course_ids: string[];
}): Promise<{ status: LearnerAddStatus; learner_id: string }> {
  return apiFetch("/api/courses/learners", { method: "POST", body: JSON.stringify(input) });
}

/** Send a student a new link to choose their password. */
export function inviteCourseLearner(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/learners/${id}/invite`, { method: "POST" });
}

export type LearnerRowReason =
  | "name_missing"
  | "email_missing"
  | "email_invalid"
  | "phone_invalid"
  | "too_long"
  | "blocked";

export interface LearnerImportRow {
  /** The row's number in the file. */
  line: number;
  full_name: string;
  email: string;
  phone: string | null;
  state: "new" | "existing" | "duplicate" | "error";
  reason: LearnerRowReason | null;
  /** The earlier row a duplicate repeats. */
  same_as: number | null;
}

export interface LearnerImportPreview {
  rows: LearnerImportRow[];
  counts: Record<LearnerImportRow["state"], number>;
  /** The plan's places. Null: no limit. */
  seats: { limit: number | null; used: number; left: number | null };
  fits: boolean;
}

/** What an Excel or CSV file would do. Nothing is written. */
export function previewLearnerImport(file: File): Promise<LearnerImportPreview> {
  const body = new FormData();
  body.append("file", file);
  return apiFetch("/api/courses/learners/import/preview", { method: "POST", body });
}

export interface LearnerImportResult {
  created: number;
  /** Had an account and got at least one course. */
  opened: number;
  unchanged: number;
  skipped: number;
}

export function importCourseLearners(input: {
  rows: Pick<LearnerImportRow, "line" | "full_name" | "email" | "phone">[];
  course_ids: string[];
}): Promise<LearnerImportResult> {
  return apiFetch("/api/courses/learners/import", { method: "POST", body: JSON.stringify(input) });
}

export function setLearnerStatus(
  id: string,
  status: "ACTIVE" | "BLOCKED",
): Promise<{ ok: boolean; status: string }> {
  return apiFetch(`/api/courses/learners/${id}/status`, {
    method: "POST",
    body: JSON.stringify({ status }),
  });
}

export function setEnrollmentStatus(
  learnerId: string,
  courseId: string,
  status: "ACTIVE" | "REVOKED",
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/learners/${learnerId}/enrollment`, {
    method: "POST",
    body: JSON.stringify({ course_id: courseId, status }),
  });
}

// ── LMS / Blog (docs/lms/12) ─────────────────────────────────────────────────
// Articles on the client's public course site. Same gates as the catalogue (entitled:lms → 402,
// course.read / course.manage → 403). The body is HTML the API sanitizes on write and re-renders on
// read (uploaded images re-signed, YouTube embeds rebuilt), so what comes back is always loadable.

export type BlogPostStatus = "DRAFT" | "PUBLISHED";

export interface BlogPostRow {
  id: string;
  title: string;
  slug: string;
  status: BlogPostStatus;
  cover_image_path: string | null;
  /** The author's summary, else the opening of the body. */
  summary: string | null;
  author_name: string | null;
  reading_minutes: number;
  published_at: string | null;
  created_at: string | null;
  updated_at: string | null;
}

/** The editor payload: a row plus the body (rendered) and the author's raw excerpt. */
export interface BlogPostDetail extends BlogPostRow {
  content_html: string;
  excerpt: string | null;
}

export interface BlogSummary {
  draft: number;
  published: number;
  total: number;
  /** The public site's base URL — append `/blog/<slug>` for a post. Null until a handle is set. */
  site_url: string | null;
}

export interface BlogPostInput {
  title?: string;
  slug?: string;
  excerpt?: string | null;
  author_name?: string | null;
  content_html?: string;
  /** An uploaded IMAGE asset wins over a pasted url; either key present (even null) is an edit. */
  cover_media_asset_id?: string | null;
  cover_image_path?: string | null;
}

export function listBlogPosts(
  q: DataTableQuery = {},
): Promise<ListResult<BlogPostRow>> {
  return apiFetch(`/api/courses/posts${toQueryString(q)}`);
}

export function getBlogSummary(): Promise<BlogSummary> {
  return apiFetch("/api/courses/posts/summary");
}

export function createBlogPost(title: string): Promise<{ postId: string }> {
  return apiFetch("/api/courses/posts", {
    method: "POST",
    body: JSON.stringify({ title }),
  });
}

export function getBlogPost(
  id: string,
): Promise<{ post: BlogPostDetail; site_url: string | null }> {
  return apiFetch(`/api/courses/posts/${id}`);
}

export function updateBlogPost(
  id: string,
  input: BlogPostInput,
): Promise<{ ok: boolean; changed: string[]; post: BlogPostRow }> {
  return apiFetch(`/api/courses/posts/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function setBlogPostStatus(
  id: string,
  status: BlogPostStatus,
): Promise<{ ok: boolean; status: BlogPostStatus; post: BlogPostRow }> {
  return apiFetch(`/api/courses/posts/${id}/publish`, {
    method: "POST",
    body: JSON.stringify({ status }),
  });
}

export function deleteBlogPost(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/posts/${id}`, { method: "DELETE" });
}

// ── LMS / Booking requests (docs/lms/13) ─────────────────────────────────────
// "احجز استشارة", "احجز كورس" — any number of client-named forms on the course site, feeding one
// inbox. Gated by entitled:lms (402) and booking.read / booking.manage (403).

export type BookingStatus = "NEW" | "CONTACTED" | "CONFIRMED" | "COMPLETED" | "CANCELLED";

/** Pipeline order — the order the status menu and the tabs list them in. */
export const BOOKING_STATUSES: readonly BookingStatus[] = [
  "NEW",
  "CONTACTED",
  "CONFIRMED",
  "COMPLETED",
  "CANCELLED",
];

export interface BookingForm {
  id: string;
  slug: string;
  /** The client's own name for it — page title, nav link and default button label at once. */
  title: string;
  description: string | null;
  /** Blank = the template's translated default. */
  submit_label: string | null;
  success_message: string | null;
  ask_email: boolean;
  ask_course: boolean;
  ask_date: boolean;
  ask_message: boolean;
  choice_label: string | null;
  /** Non-empty ⇒ the visitor must pick one. */
  choices: string[];
  show_in_nav: boolean;
  show_on_home: boolean;
  status: "ACTIVE" | "HIDDEN";
  created_at: string | null;
  updated_at: string | null;
  requests_total: number;
  requests_new: number;
  /** The public page, or null while the client has no site address yet. */
  url: string | null;
}

export type BookingFormInput = Partial<
  Pick<
    BookingForm,
    | "title"
    | "slug"
    | "description"
    | "submit_label"
    | "success_message"
    | "ask_email"
    | "ask_course"
    | "ask_date"
    | "ask_message"
    | "choice_label"
    | "choices"
    | "show_in_nav"
    | "show_on_home"
    | "status"
  >
>;

export interface BookingRequestRow {
  id: string;
  status: BookingStatus;
  form_id: string | null;
  /** The form's live title, or the one it was submitted under if the form is gone. */
  form_title: string;
  form_slug: string | null;
  full_name: string;
  phone: string;
  email: string | null;
  course_id: string | null;
  course_title: string | null;
  choice: string | null;
  /** The visitor's wish, in the academy's wall-clock: "YYYY-MM-DD" and "HH:MM", never converted. */
  preferred_date: string | null;
  preferred_time: string | null;
  message: string | null;
  staff_note: string | null;
  learner_id: string | null;
  status_changed_at: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface BookingRequestDetail extends BookingRequestRow {
  handled_by_name: string | null;
  learner: {
    id: string;
    full_name: string | null;
    email: string | null;
    phone: string | null;
    status: string;
    since: string | null;
  } | null;
}

export interface BookingSummary {
  stats: {
    total: number;
    new: number;
    contacted: number;
    confirmed: number;
    completed: number;
    cancelled: number;
    /** NEW + CONTACTED + CONFIRMED — everything still owed something. */
    open: number;
    this_month: number;
  };
  forms: number;
}

export function listBookingRequests(
  q: DataTableQuery = {},
): Promise<ListResult<BookingRequestRow>> {
  return apiFetch(`/api/courses/bookings${toQueryString(q)}`);
}

export function getBookingSummary(): Promise<BookingSummary> {
  return apiFetch("/api/courses/bookings/summary");
}

export function getBookingRequest(id: string): Promise<{ request: BookingRequestDetail }> {
  return apiFetch(`/api/courses/bookings/${id}`);
}

export function updateBookingRequest(
  id: string,
  input: { status?: BookingStatus; staff_note?: string | null },
): Promise<{ ok: boolean; request: BookingRequestRow }> {
  return apiFetch(`/api/courses/bookings/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function deleteBookingRequest(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/bookings/${id}`, { method: "DELETE" });
}

export function listBookingForms(): Promise<{ forms: BookingForm[]; site_url: string | null }> {
  return apiFetch("/api/courses/booking-forms");
}

export function createBookingForm(input: BookingFormInput): Promise<{ form: BookingForm }> {
  return apiFetch("/api/courses/booking-forms", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateBookingForm(
  id: string,
  input: BookingFormInput,
): Promise<{ form: BookingForm }> {
  return apiFetch(`/api/courses/booking-forms/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function deleteBookingForm(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/booking-forms/${id}`, { method: "DELETE" });
}

// ── LMS / Digital products (books & PDFs, docs/lms/11) ───────────────────────
// The second shelf of a course platform's catalogue: a downloadable book, PDF, workbook or
// audiobook, sold through the SAME order queue as a course. Gated exactly like courses
// (entitled:lms → 402, course.read / course.manage → 403). Transport only.

export interface ProductRow {
  id: string;
  title: string;
  slug: string;
  status: CourseStatus;
  cover_image_path: string | null;
  price_minor: number;
  /** The price before the discount, as stored. The site shows it only while it is above the price. */
  compare_at_minor?: number | null;
  currency: string;
  is_free: boolean;
  checkout_enabled: boolean;
  /** Priced + checkout on + the client has a live receiving account. The honest Buy-button answer. */
  sells_online: boolean;
  file_count: number;
  preview_count: number;
  owner_count: number;
  published_at: string | null;
  created_at: string | null;
}

/** The editor payload: everything a row carries plus the long-form pitch. */
export interface ProductDetail extends ProductRow {
  description: string | null;
}

export interface ProductFile {
  id: string;
  title: string;
  format: string | null;
  size_bytes: number | null;
  /** The FREE sample: the one file an anonymous visitor may open. */
  is_preview: boolean;
  position: number;
  media_asset_id: string | null;
  external_url: string | null;
  original_filename: string | null;
  asset_status: MediaStatus | null;
  /** Short-lived and minted per read, so staff can check they uploaded the right file. */
  url: string | null;
}

export interface ProductSummary {
  draft: number;
  published: number;
  archived: number;
  total: number;
  owners: number;
  currency: string;
  accepts_payments: boolean;
}

/**
 * Everything the create/edit form may send — a title, the pitch, a cover and a price. Every field is
 * optional on a PATCH.
 */
export interface ProductInput {
  title?: string;
  description?: string | null;
  slug?: string;
  /** Integer minor units in the academy's currency. 0 = free. */
  price_minor?: number;
  /** The price before the discount, crossed out on the site. Null for none. */
  compare_at_minor?: number | null;
  checkout_enabled?: boolean;
  /** An uploaded IMAGE asset wins over a pasted url; either key present (even null) is an edit. */
  cover_media_asset_id?: string | null;
  cover_image_path?: string | null;
}

export interface ProductFileInput {
  title?: string;
  /** The id of a READY DOCUMENT/AUDIO asset (see requestMediaUpload). */
  media_asset_id?: string | null;
  external_url?: string | null;
  format?: string | null;
  is_preview?: boolean;
  position?: number;
}

export function listProducts(
  q: DataTableQuery = {},
): Promise<ListResult<ProductRow>> {
  return apiFetch(`/api/courses/products${toQueryString(q)}`);
}

export function getProductSummary(): Promise<ProductSummary> {
  return apiFetch("/api/courses/products/summary");
}

export function createProduct(
  input: ProductInput,
): Promise<{ productId: string }> {
  return apiFetch("/api/courses/products", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function getProduct(id: string): Promise<{
  product: ProductDetail;
  files: ProductFile[];
}> {
  return apiFetch(`/api/courses/products/${id}`);
}

export function updateProduct(
  id: string,
  input: ProductInput,
): Promise<{ ok: boolean; changed: string[] }> {
  return apiFetch(`/api/courses/products/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function setProductStatus(
  id: string,
  status: CourseStatus,
): Promise<{ ok: boolean; status: CourseStatus }> {
  return apiFetch(`/api/courses/products/${id}/publish`, {
    method: "POST",
    body: JSON.stringify({ status }),
  });
}

export function deleteProduct(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/products/${id}`, { method: "DELETE" });
}

export function addProductFile(
  productId: string,
  input: ProductFileInput,
): Promise<{ fileId: string; files: ProductFile[] }> {
  return apiFetch(`/api/courses/products/${productId}/files`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateProductFile(
  productId: string,
  fileId: string,
  input: ProductFileInput,
): Promise<{ ok: boolean; files: ProductFile[] }> {
  return apiFetch(`/api/courses/products/${productId}/files/${fileId}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

export function deleteProductFile(
  productId: string,
  fileId: string,
): Promise<{ ok: boolean; files: ProductFile[] }> {
  return apiFetch(`/api/courses/products/${productId}/files/${fileId}`, {
    method: "DELETE",
  });
}

export function reorderProductFiles(
  productId: string,
  ids: string[],
): Promise<{ ok: boolean; files: ProductFile[] }> {
  return apiFetch(`/api/courses/products/${productId}/files/reorder`, {
    method: "POST",
    body: JSON.stringify({ ids }),
  });
}

/** Hand a book to a learner (or pull it back) without an order — the WhatsApp-sale door. */
export function setProductAccess(
  learnerId: string,
  productId: string,
  status: "ACTIVE" | "REVOKED",
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/courses/learners/${learnerId}/product`, {
    method: "POST",
    body: JSON.stringify({ product_id: productId, status }),
  });
}

// ── Video classroom (archive/video-platform/docs) ────────────────────────────────────
// Management surface for the self-hosted LiveKit rooms + recordings. Plan-gated by
// video.conferencing (402) and capability-gated by room.* / recording.view (403); the
// live call itself runs in the Flutter client. Transport only — rules live in the API.

export type VideoRoomStatus = "ACTIVE" | "ARCHIVED";

/**
 * Per-room access settings (archive/video-platform/docs/08-ROOM-ACCESS-AND-MONITORING §4), stored in the
 * room's config JSONB and enforced server-side at /join. Every password is OPTIONAL (null = none).
 */
export interface RoomAccessSettings {
  guest_password: string | null;
  host_password: string | null;
  waiting_room: boolean;
  recording_enabled: boolean;
  require_host_present: boolean;
  mute_guests_on_join: boolean;
  allow_guest_screenshare: boolean;
  max_participants: number | null;
  monitor_enabled: boolean;
  /** Disclose monitoring to participants. false = COVERT (no notice, recording indicator hidden). */
  monitor_disclose: boolean;
  /**
   * Ghost waiting room (08-ROOM-ACCESS §13): a monitor/ghost-link entrant must knock and be admitted
   * by the host before observing (the teacher-consent gate). Off = the ghost enters silently.
   */
  ghost_waiting_room: boolean;
}

export interface VideoRoom {
  id: string;
  name: string;
  teacher_id: string | null;
  status: VideoRoomStatus;
  /**
   * Auto-generated SHORT guest link → /r/{join_token} (08-ROOM-ACCESS §14), e.g.
   * `halaqa-live-k3p9x` (publish+subscribe). This is the link shown everywhere in the panel.
   */
  join_token: string;
  /** Auto-generated SHORT host link → /r/{host_token} (full control, no login). room.manage only. */
  host_token?: string;
  /** Auto-generated SHORT monitor link → /r/{monitor_token} (hidden supervisor). room.monitor only. */
  monitor_token?: string;
  /** Legacy academy-chosen slug → /r/{academy_subdomain}/{slug}; retired for new rooms (§14). */
  slug?: string | null;
  /** The academy's subdomain — combined with slug to build the legacy readable guest URL. */
  academy_subdomain?: string | null;
  /** Access settings (defaults backfilled by the API), surfaced in the room modal. */
  config?: RoomAccessSettings;
  created_at: string;
}

export type RecordingStatus =
  | "STARTING"
  | "RECORDING"
  | "COMPLETED"
  | "FAILED"
  | "ABORTED";

export interface RoomRecording {
  id: string;
  room_id: string;
  session_id: string | null;
  student_id: string | null;
  status: RecordingStatus;
  duration_s: number | null;
  bytes: number | null;
  started_at: string | null;
  ended_at: string | null;
  expires_at: string | null;
  created_at: string;
}

export interface VideoRoomInput {
  name?: string;
  teacher_id?: string | null;
  status?: VideoRoomStatus;
  /** Partial access-settings patch — only the provided keys are merged into the room's config. */
  settings?: Partial<RoomAccessSettings>;
}

export function listVideoRooms(): Promise<{ rooms: VideoRoom[] }> {
  return apiFetch("/api/video/rooms");
}

/** One live occupant of a room (hidden monitors are never included here). */
export interface RoomOccupant {
  identity: string;
  name: string;
  role: "host" | "guest";
  /** Camera published AND unmuted. */
  camera: boolean;
  /** Microphone published AND unmuted. */
  mic: boolean;
  /** Currently sharing a screen. */
  screen: boolean;
  /** Unix seconds when they joined, or null. */
  joinedAt: number | null;
}

/** Live occupancy summary for one room (present only while someone is in it). */
export interface RoomPresence {
  /** Joinable occupants (hosts + guests; excludes hidden monitors). */
  count: number;
  /** Hidden supervisors watching — only populated for viewers with room.monitor. */
  monitors: number;
  camerasOn: number;
  micsOn: number;
  screenSharing: number;
  participants: RoomOccupant[];
}

/**
 * Live occupancy across the academy's rooms, keyed by room id. Rooms with nobody in them are
 * omitted (an absent id = empty room). Polled by the classroom panel; fails soft to `{}`.
 */
export function getRoomPresence(): Promise<{
  presence: Record<string, RoomPresence>;
}> {
  return apiFetch("/api/video/rooms/presence");
}

export function createVideoRoom(
  input: VideoRoomInput,
): Promise<{ roomId: string }> {
  return apiFetch("/api/video/rooms", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateVideoRoom(
  id: string,
  patch: VideoRoomInput,
): Promise<{ ok: boolean; changed: string[] }> {
  return apiFetch(`/api/video/rooms/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteVideoRoom(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/video/rooms/${id}`, { method: "DELETE" });
}

/** Which room link to regenerate (08-ROOM-ACCESS §2). `monitor` requires room.monitor. */
export type RoomLinkKind = "guest" | "host" | "monitor";

/**
 * Regenerate one of a room's shareable links, invalidating its previously-shared URL. Returns the
 * fresh token (and, for back-compat, the column-named key for the guest default).
 */
export function rotateRoomLink(
  id: string,
  which: RoomLinkKind = "guest",
): Promise<{
  which: string;
  token: string;
  join_token?: string;
  host_token?: string;
}> {
  return apiFetch(`/api/video/rooms/${id}/rotate-link`, {
    method: "POST",
    body: JSON.stringify({ which }),
  });
}

/**
 * The public shareable URL for a room token (/r/{token}). The token is now an auto-generated SHORT
 * link (`{kebab-name}-{code}`, 08-ROOM-ACCESS §14) — guest join_token, host_token or monitor_token.
 */
export function roomShareUrl(token: string): string {
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return `${origin}/r/${token}`;
}

/** The readable guest URL for a slugged room (/r/{academy}/{slug}), or null if not slugged. */
export function roomSlugUrl(
  academySubdomain: string | null | undefined,
  slug: string | null | undefined,
): string | null {
  if (!academySubdomain || !slug) return null;
  const origin = typeof window === "undefined" ? "" : window.location.origin;
  return `${origin}/r/${academySubdomain}/${slug}`;
}

// ── Per-room access log (08-ROOM-ACCESS §15) ─────────────────────────────────

/** One access session — a participant's join/leave history for the room. */
export interface RoomLogSession {
  id: string;
  identity: string;
  display_name: string | null;
  user_id: string | null;
  /** Full name of the authenticated joiner (null for anonymous guests). */
  user_name: string | null;
  role: "HOST" | "CO_HOST" | "PARTICIPANT" | string;
  joined_at: string | null;
  left_at: string | null;
  /** Seconds in the room (null while still connected / ongoing). */
  duration_s: number | null;
  ongoing: boolean;
}

/** One audited action on the room (create / update / rotate-link / knock / monitor-join …). */
export interface RoomLogEvent {
  id: string;
  action: string;
  actor_user_id: string | null;
  actor_name: string | null;
  actor_role: string | null;
  after: Record<string, unknown> | null;
  created_at: string;
}

export interface RoomLogStats {
  total_sessions: number;
  unique_participants: number;
  total_seconds: number;
  last_access: string | null;
}

export interface RoomLogs {
  room: {
    id: string;
    name: string;
    status: VideoRoomStatus;
    created_at: string;
  };
  sessions: RoomLogSession[];
  events: RoomLogEvent[];
  stats: RoomLogStats;
  /** True when the session/event lists were capped (most-recent N only). */
  truncated: boolean;
}

/** Fetch a room's access log: who joined, when, for how long, plus every audited action. */
export function getRoomLogs(id: string): Promise<RoomLogs> {
  return apiFetch(`/api/video/rooms/${id}/logs`);
}

/** Mint a scoped LiveKit access token for the current user to join this room. */
export function getVideoRoomToken(
  id: string,
): Promise<{ url: string; token: string; room: string; identity: string }> {
  return apiFetch(`/api/video/rooms/${id}/token`, { method: "POST" });
}

/** The credential + identity a join-by-link request returns (mirrors VideoJoinController). */
export interface JoinRoomResponse {
  /** Present (=`"admitted"`) on the waiting-room admit poll; absent on a direct join. */
  state?: "admitted";
  /** wss/ws SFU connect URL. */
  url: string;
  /** Short-lived scoped LiveKit access token. */
  token: string;
  /** LiveKit room name to connect to. */
  roomName: string;
  /** Human-friendly room name for the lobby/header. */
  roomTitle: string;
  /** The room's UUID — lets a host drive recording (start/stop) from the call. */
  roomId: string;
  /** The participant identity encoded in the token. */
  identity: string;
  /** Resolved display name (server uses the host's real name; null if none). */
  displayName: string | null;
  /** How the caller was admitted. `monitor` = a hidden supervisor (08-ROOM-ACCESS §5). */
  role: "host" | "guest" | "monitor";
  /** Host admin (holds room.manage): may record AND moderate (mute/remove/end). */
  canManage: boolean;
  /**
   * Waiting-room manage credential (= the room's host_token, 08-ROOM-ACCESS §13.5). Present only for
   * host-role joiners; lets the client poll + admit/deny the knock queue. null for guests/monitors.
   */
  manageToken?: string | null;
  /** Recording allowed for this room (gates the record button alongside canManage). */
  recordingEnabled?: boolean;
  /** Guests start with the mic off when true. */
  muteOnJoin?: boolean;
  /** Show a "may be monitored & recorded" notice (monitor-enabled + disclosure on). */
  monitorDisclosure?: boolean;
  /** Covert monitoring — hide the live recording indicator from participants. */
  suppressRecordingIndicator?: boolean;
}

/**
 * A guest hitting a waiting-room room is not minted a token — instead they get a "knocking" state
 * with a knock_token to poll until a host admits them (08-ROOM-ACCESS §13).
 */
export interface KnockingResponse {
  state: "knocking";
  /** The bearer secret the waiting guest polls with (pollKnock). */
  knockToken: string;
  roomId: string;
  roomTitle: string;
}

/** A join-by-link returns either a real credential (direct join) or a "knocking" state (waiting room). */
export type JoinResult = JoinRoomResponse | KnockingResponse;

/** True when a join result is the waiting-room "knocking" state rather than a real credential. */
export function isKnocking(r: JoinResult): r is KnockingResponse {
  return (r as KnockingResponse).state === "knocking";
}

/**
 * Join a room via its shareable link token (public POST /api/video/join/{token}). A logged-in
 * host is detected server-side from the session cookie; everyone else joins as a guest and must
 * supply a display name. A `waiting_room` room returns a `KnockingResponse` for guests instead of a
 * token. Throws ApiError 404 (unknown/archived room) or 422 (guest needs a name).
 */
export function joinRoom(
  token: string,
  displayName?: string,
  password?: string,
): Promise<JoinResult> {
  return apiFetch(`/api/video/join/${token}`, {
    method: "POST",
    body: JSON.stringify(joinBody(displayName, password)),
  });
}

/**
 * Join via the readable per-academy slug link (/r/{academy}/{slug} → POST /video/join-slug/…). Always
 * a guest link; a slugged room requires a guest password OR the waiting room (08-ROOM-ACCESS §3/§13).
 */
export function joinRoomBySlug(
  academy: string,
  room: string,
  displayName?: string,
  password?: string,
): Promise<JoinResult> {
  return apiFetch(`/api/video/join-slug/${academy}/${room}`, {
    method: "POST",
    body: JSON.stringify(joinBody(displayName, password)),
  });
}

function joinBody(
  displayName?: string,
  password?: string,
): Record<string, string> {
  const body: Record<string, string> = {};
  const name = displayName?.trim();
  if (name) body.display_name = name;
  if (password) body.password = password;
  return body;
}

// ── Waiting room (08-ROOM-ACCESS §13) ────────────────────────────────────────────────

/** The result of a waiting guest's poll: still waiting, refused, timed out, or admitted (full creds). */
export type KnockPoll =
  | { state: "knocking" }
  | { state: "denied" }
  | { state: "expired" }
  | JoinRoomResponse; // state: "admitted"

/** True when a knock poll resolved to an admitted credential (token minted). */
export function isAdmitted(p: KnockPoll): p is JoinRoomResponse {
  return (p as JoinRoomResponse).state === "admitted";
}

/**
 * The waiting guest's short-poll (public POST /api/video/knock/{knockToken}). While PENDING it returns
 * `knocking`; once a host admits, it returns the full join credential (the token is minted here).
 */
export function pollKnock(knockToken: string): Promise<KnockPoll> {
  return apiFetch(`/api/video/knock/${knockToken}`, { method: "POST" });
}

/** A pending entry request shown in the host's waiting-room queue. */
export interface PendingKnock {
  id: string;
  displayName: string;
  /** 'guest' = a student waiting to join; 'monitor' = a hidden observer awaiting the host's consent. */
  role?: "guest" | "monitor";
  createdAt: string;
}

/** The host's pending-knock queue, authenticated by the manage credential (= the room's host_token). */
export function listKnocks(
  manageToken: string,
): Promise<{ knocks: PendingKnock[] }> {
  return apiFetch(`/api/video/manage/${manageToken}/knocks`);
}

export type KnockDecision = "admit" | "deny";

/** Admit or deny a knocker (host action, authenticated by the manage credential). Idempotent. */
export function decideKnock(
  manageToken: string,
  knockId: string,
  decision: KnockDecision,
): Promise<{ ok: boolean; status: string }> {
  return apiFetch(`/api/video/manage/${manageToken}/knocks/${knockId}`, {
    method: "POST",
    body: JSON.stringify({ decision }),
  });
}

export function listVideoRecordings(
  roomId?: string,
): Promise<{ recordings: RoomRecording[] }> {
  const q = roomId ? `?room_id=${encodeURIComponent(roomId)}` : "";
  return apiFetch(`/api/video/recordings${q}`);
}

/** A short-lived presigned URL to play/download a COMPLETED recording (recording.view). */
export function getRecordingUrl(id: string): Promise<{ url: string }> {
  return apiFetch(`/api/video/recordings/${id}/url`);
}

/** Permanently delete a recording (management action, room.manage). Removes the stored file + row. */
export function deleteRecording(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/video/recordings/${id}`, { method: "DELETE" });
}

/**
 * Start an on-demand recording. A host running the call holds the manage credential (= the room's
 * host_token), so the no-login host link drives recording from the link alone; a logged-in manager
 * without one falls back to the session-authenticated room endpoint.
 */
export function startRoomRecording(
  roomId: string,
  manageToken?: string | null,
): Promise<{ recordingId: string }> {
  const path = manageToken
    ? `/api/video/manage/${manageToken}/recording`
    : `/api/video/rooms/${roomId}/recording`;
  return apiFetch(path, { method: "POST" });
}

/** Stop the room's active recording (host link via manageToken, else session-authenticated). */
export function stopRoomRecording(
  roomId: string,
  manageToken?: string | null,
): Promise<{ ok: boolean }> {
  const path = manageToken
    ? `/api/video/manage/${manageToken}/recording`
    : `/api/video/rooms/${roomId}/recording`;
  return apiFetch(path, { method: "DELETE" });
}

// ── In-call host moderation (server-mediated SFU admin) ───────────────────────
// Each action works from the no-login HOST LINK (manageToken = host_token) or, for a logged-in
// manager without one, the session-authenticated room endpoint. Possession of the link is authority.

/** Force-mute a participant's microphone. */
export function muteParticipant(
  roomId: string,
  identity: string,
  manageToken?: string | null,
): Promise<{ ok: boolean }> {
  const id = encodeURIComponent(identity);
  const path = manageToken
    ? `/api/video/manage/${manageToken}/participants/${id}/mute`
    : `/api/video/rooms/${roomId}/participants/${id}/mute`;
  return apiFetch(path, { method: "POST" });
}

/** Force a participant's camera off (host "stop video"). They can re-enable it themselves. */
export function muteParticipantVideo(
  roomId: string,
  identity: string,
  manageToken?: string | null,
): Promise<{ ok: boolean }> {
  const id = encodeURIComponent(identity);
  const path = manageToken
    ? `/api/video/manage/${manageToken}/participants/${id}/mute-video`
    : `/api/video/rooms/${roomId}/participants/${id}/mute-video`;
  return apiFetch(path, { method: "POST" });
}

/** Remove (kick) a participant from the call. */
export function removeParticipant(
  roomId: string,
  identity: string,
  manageToken?: string | null,
): Promise<{ ok: boolean }> {
  const id = encodeURIComponent(identity);
  const path = manageToken
    ? `/api/video/manage/${manageToken}/participants/${id}/remove`
    : `/api/video/rooms/${roomId}/participants/${id}/remove`;
  return apiFetch(path, { method: "POST" });
}

/** End the live call for everyone (the room stays available to rejoin later). */
export function endRoomForAll(
  roomId: string,
  manageToken?: string | null,
): Promise<{ ok: boolean }> {
  const path = manageToken
    ? `/api/video/manage/${manageToken}/end`
    : `/api/video/rooms/${roomId}/end`;
  return apiFetch(path, { method: "POST" });
}

// ── Teacher quality + Discounts & Awards (payroll module) ────────────────────
// Two management surfaces over teacher pay:
//   • the RUBRIC — the academy's own definition of good delivery (categories → criteria, each
//     carrying the percent docked when a teacher doesn't meet it) — and the REPORTS written
//     against it, scoped either to one lesson (SESSION) or a whole month (MONTHLY);
//   • ADJUSTMENTS — awards and discounts on a teacher's statement, whether typed by a human or
//     written by the unmarked-lesson sweep.
//
// A report stores a PERCENT, never an amount: the money is a derived payout deduction the API
// recomputes while the statement is OPEN (a MONTHLY report docks a % of a total that grows all
// month). So `amount_minor` on a report row is the CURRENT cost, and it is null while the percent
// bites into nothing — a real state, not a missing value. Plan-gated with payroll (entitled:payroll
// → 402); capability-gated by teacher_quality.* / payout.* (403). Transport only.

export type QualityScope = "SESSION" | "MONTHLY";
export const QUALITY_SCOPES: readonly QualityScope[] = ["SESSION", "MONTHLY"];

/** One checkable rubric item; `discount_percent` is what NOT meeting it costs. */
export interface QualityCriterion {
  id: string;
  category_id: string;
  name: string;
  discount_percent: number;
  sort_order: number;
  is_active: boolean;
}

export interface QualityCategory {
  id: string;
  name: string;
  description: string | null;
  sort_order: number;
  is_active: boolean;
  criteria: QualityCriterion[];
}

export interface QualityReportRow {
  id: string;
  teacher_id: string;
  teacher_name: string | null;
  scope: QualityScope;
  session_id: string | null;
  student_name: string | null;
  scheduled_at_utc: string | null;
  period_year: number;
  period_month: number;
  total_percent: number;
  note: string | null;
  author_name: string | null;
  /** The deduction it currently costs; null while it bites into nothing yet. */
  amount_minor: number | null;
  currency: string | null;
  created_at: string;
}

/** One frozen answer: the criterion as it read WHEN JUDGED, and whether the teacher met it. */
export interface QualityReportItem {
  id: string;
  category_name: string;
  criterion_name: string;
  discount_percent: number;
  met: boolean;
}

export interface QualityReportDetail {
  report: QualityReportRow;
  items: QualityReportItem[];
}

export interface QualitySummary {
  year: number;
  month: number;
  report_count: number;
  teachers_flagged: number;
  /** 100 = every report this period found nothing wrong. Averaged over reports, not teachers. */
  avg_score: number;
  docked: { currency: string; amount_minor: number }[];
}

/** A past lesson offered to the SESSION-scope picker. */
export interface QualitySessionOption {
  id: string;
  scheduled_at_utc: string;
  local_date: string;
  duration_minutes: number;
  status: string;
  student_name: string | null;
  has_report: boolean;
}

export function getQualityRubric(
  includeInactive = false,
): Promise<{ categories: QualityCategory[] }> {
  return apiFetch(
    `/api/quality/rubric${includeInactive ? "?include_inactive=1" : ""}`,
  );
}

export function createQualityCategory(input: {
  name: string;
  description?: string | null;
  sort_order?: number;
}): Promise<{ categoryId: string }> {
  return apiFetch("/api/quality/rubric/categories", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateQualityCategory(
  id: string,
  patch: {
    name?: string;
    description?: string | null;
    sort_order?: number;
    is_active?: boolean;
  },
): Promise<{ ok: boolean; changed: string[] }> {
  return apiFetch(`/api/quality/rubric/categories/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteQualityCategory(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/quality/rubric/categories/${id}`, { method: "DELETE" });
}

export function createQualityCriterion(input: {
  category_id: string;
  name: string;
  discount_percent: number;
  sort_order?: number;
}): Promise<{ criterionId: string }> {
  return apiFetch("/api/quality/rubric/criteria", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateQualityCriterion(
  id: string,
  patch: {
    name?: string;
    discount_percent?: number;
    sort_order?: number;
    is_active?: boolean;
  },
): Promise<{ ok: boolean; changed: string[] }> {
  return apiFetch(`/api/quality/rubric/criteria/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteQualityCriterion(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/quality/rubric/criteria/${id}`, { method: "DELETE" });
}

export function listQualityReports(
  q: DataTableQuery = {},
): Promise<ListResult<QualityReportRow>> {
  return apiFetch(`/api/quality/reports${toQueryString(q)}`);
}

export function getQualityReport(id: string): Promise<QualityReportDetail> {
  return apiFetch(`/api/quality/reports/${id}`);
}

export function getQualitySummary(
  year: number,
  month: number,
): Promise<QualitySummary> {
  return apiFetch(`/api/quality/reports/summary?year=${year}&month=${month}`);
}

/** Judge a teacher against the rubric. `items` is the whole sheet; only unmet items cost. */
export function createQualityReport(input: {
  teacher_id: string;
  scope: QualityScope;
  session_id?: string | null;
  period_year?: number;
  period_month?: number;
  note?: string | null;
  items: { criterion_id: string; met: boolean }[];
}): Promise<{ reportId: string }> {
  return apiFetch("/api/quality/reports", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Withdraw a report; the deduction it caused cascades away with it. */
export function deleteQualityReport(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/quality/reports/${id}`, { method: "DELETE" });
}

export function listQualityTeacherSessions(
  teacherId: string,
): Promise<{ sessions: QualitySessionOption[] }> {
  return apiFetch(`/api/quality/teachers/${teacherId}/sessions`);
}

/** Teacher: the reports written about themselves (self-scoped server-side). */
export function listMyQualityReports(
  q: DataTableQuery = {},
): Promise<ListResult<QualityReportRow>> {
  return apiFetch(`/api/me/quality-reports${toQueryString(q)}`);
}

export function getMyQualityReport(id: string): Promise<QualityReportDetail> {
  return apiFetch(`/api/me/quality-reports/${id}`);
}

// ── Discounts & Awards ──────────────────────────────────────────────────────

/** An award/discount as the teacher-first ledger returns it (joined to teacher + period). */
export interface TeacherAdjustmentRow {
  id: string;
  payout_id: string;
  teacher_id: string;
  teacher_name: string | null;
  type: AdjustmentType;
  source: AdjustmentSource;
  amount_minor: number;
  currency: string;
  reason: string;
  details: string | null;
  session_id: string | null;
  quality_report_id: string | null;
  /** The lesson a system row is about, in the academy's clock ("YYYY-MM-DD HH:mm"). */
  session_local: string | null;
  author_name: string | null;
  period_year: number;
  period_month: number;
  /** Finalized statements are frozen — no add, no remove, no waive. */
  finalized: boolean;
  created_at: string;
  /** The day it counts on in a salary window ("YYYY-MM-DD"). */
  counts_on?: string;
  /** Typed by hand, so its day may be changed (`salary_rewards`). */
  datable?: boolean;
}

export interface AdjustmentSummary {
  year: number;
  month: number;
  totals: {
    currency: string;
    rewards_minor: number;
    deductions_minor: number;
  }[];
  reward_count: number;
  deduction_count: number;
  auto_count: number;
}

/** The academy's standing policy for docking teachers who never mark a lesson. */
export interface QualitySettings {
  auto_deduct_enabled: boolean;
  auto_deduct_grace_hours: number;
  /** FIXED docks a flat amount; PERCENT_SESSION docks a % of what the lesson would have paid. */
  auto_deduct_basis: "FIXED" | "PERCENT_SESSION";
  auto_deduct_amount_minor: number;
  auto_deduct_percent: number;
}

export function listTeacherAdjustments(
  q: DataTableQuery = {},
): Promise<ListResult<TeacherAdjustmentRow>> {
  return apiFetch(`/api/quality/adjustments${toQueryString(q)}`);
}

export function getAdjustmentSummary(
  year: number,
  month: number,
): Promise<AdjustmentSummary> {
  return apiFetch(
    `/api/quality/adjustments/summary?year=${year}&month=${month}`,
  );
}

/** Award or dock a teacher for a period; opens their statement if it doesn't exist yet. */
export function addTeacherAdjustment(
  teacherId: string,
  input: {
    type: AdjustmentType;
    amount_minor: number;
    reason: string;
    details?: string | null;
    period_year?: number;
    period_month?: number;
    /** The day it is for (`salary_rewards`): it decides the month too. */
    effective_on?: string;
  },
): Promise<{ adjustmentId: string; payoutId: string }> {
  return apiFetch(`/api/quality/teachers/${teacherId}/adjustments`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Remove a hand-typed award/discount. Rejected (422) for derived rows. */
export function deleteTeacherAdjustment(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/quality/adjustments/${id}`, { method: "DELETE" });
}

/** Change the day a hand-typed reward or deduction is for (`salary_rewards`). */
export function redateTeacherAdjustment(
  id: string,
  effectiveOn: string,
): Promise<{ ok: boolean; adjustmentId: string }> {
  return apiFetch(`/api/quality/adjustments/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ effective_on: effectiveOn }),
  });
}

/**
 * Cancel an automatic deduction by posting a matching award beside it. Deleting it wouldn't work —
 * the hourly sweep would write it back — so both the machine's call and the override stay on record.
 */
export function waiveAutoDeduction(
  id: string,
  reason: string,
): Promise<{ rewardId: string }> {
  return apiFetch(`/api/quality/adjustments/${id}/waive`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

export function getQualitySettings(): Promise<{ settings: QualitySettings }> {
  return apiFetch("/api/quality/settings");
}

export function updateQualitySettings(
  settings: QualitySettings,
): Promise<{ settings: QualitySettings }> {
  return apiFetch("/api/quality/settings", {
    method: "PUT",
    body: JSON.stringify(settings),
  });
}

/** Teacher: their own awards and discounts (self-scoped server-side). */
export function listMyAdjustments(
  q: DataTableQuery = {},
): Promise<ListResult<TeacherAdjustmentRow>> {
  return apiFetch(`/api/me/adjustments${toQueryString(q)}`);
}

// ── Lesson packages (hour-based billing mode, docs/lesson-packages) ────────────

export type PackageStatus = "ACTIVE" | "COMPLETED" | "CANCELLED";
export type PackageBillTiming = "ON_START" | "ON_COMPLETION";

/**
 * One package, with its live balance.
 *
 * Everything is MINUTES — the server never sends fractional hours, because a package balance
 * that renders as 3.3333h is a support ticket waiting to happen. `formatHours` is the single
 * render boundary that turns them into "3h 20m".
 *
 * `minutes_remaining` is clamped at zero and `minutes_overdrawn` is reported separately: "how
 * much is left" and "how far past the end the last lesson went" are two different facts, and a
 * single signed number reads wrong on a progress bar.
 */
/** A receipt that paid (part of) a package bill — what it put on THIS bill, not its whole amount. */
export interface PackageReceipt {
  id: string;
  number: string;
  amount_minor: number;
  currency: string;
  method: string;
  reference: string | null;
  note: string | null;
  source: string;
  received_on: string;
  received_by_name: string | null;
  proof_url: string | null;
  public_url: string;
}

export interface LessonPackageRow {
  id: string;
  student_id: string;
  student_name: string;
  /** The student's family — the Due page gathers a parent's children under one card. */
  guardian_id?: string | null;
  guardian_name?: string | null;
  guardian_phone?: string | null;
  /** What this block's money is for — a new subscription, a renewal, the hours used… */
  purpose?: PackagePurpose;
  label: string;
  sequence_no: number;
  status: PackageStatus;
  bill_timing: PackageBillTiming;
  minutes_total: number;
  /** Sold in lessons of this length (a centre): the cards count lessons and price one. Null = in hours. */
  lesson_minutes?: number | null;
  carried_over_minutes: number;
  /** minutes_total + carried_over_minutes — the balance the student actually has. */
  minutes_sold: number;
  minutes_consumed: number;
  minutes_remaining: number;
  minutes_overdrawn: number;
  /** Billable lessons already attached to this package's credit ledger. */
  lesson_count: number;
  /** Generated future lessons which have not reached an attendance outcome yet. */
  upcoming_lesson_count: number;
  /** Of those, the ones this block's balance still covers (0 once finished); the rest fall past its end. */
  upcoming_in_package_count?: number;
  next_lesson_at: string | null;
  percent_used: number;
  price_minor: number;
  hourly_rate_minor: number;
  currency: string;
  starts_on: string;
  expires_on: string | null;
  closed_at: string | null;
  closed_reason: string | null;
  /** Who closed it by hand; null when it ran out by itself. */
  closed_by_name?: string | null;
  invoice_id: string | null;
  invoice_status: string | null;
  invoice_token: string | null;
  invoice_total_minor: number;
  invoice_paid_minor: number;
  outstanding_minor: number;
  /** When the package's bill was settled in full; null while anything is still owed. */
  paid_at: string | null;
  payment_method: string | null;
  payment_reason: string | null;
  payment_reference: string | null;
  payment_proof_url: string | null;
  /** The desk recorded this payment by hand and may take it back. */
  can_undo_payment?: boolean;
  /** Receipts that paid this bill (accounting academies), newest first; empty elsewhere. */
  receipts?: PackageReceipt[];
  overdraft_billed: boolean;
  /**
   * The number (#) of the next package that took this one's overdraft as already-used minutes —
   * settled that way instead of a bill. Null when nothing absorbed it.
   */
  overdraft_absorbed_into: number | null;
  /** Of this package's used minutes, how many were the previous block's last lesson running over. */
  absorbed_overdraft_minutes: number;
  /** Opens the next package on the same terms when this one runs out. */
  auto_renew: boolean;
  /** This block was paid ahead — settled from a prepayment when it opened. */
  prepaid?: boolean;
  /** How many coming blocks of this student are already paid for. */
  prepaid_blocks_left?: number;
  /** The newest prepayment with blocks still unused — what "take back" acts on. */
  open_prepayment_id?: string | null;
  /** New terms parked for the next renewal (only what differs); null = it renews as it is. */
  next_terms?: PackageNextTerms | null;
  /** This package was opened by the renewal, not by hand. */
  opened_automatically: boolean;
  /**
   * The student's latest package, finished, and they are still on package billing — somebody
   * owes a decision: open the next block or move them back to monthly.
   */
  awaiting_next_package: boolean;
  /** A centre's block for one subject; null = any of the student's lessons. */
  subject?: PackageSubject | null;
  /** Pay first: this block's renewal is waiting until the family's package bills are paid. */
  renewal_held?: boolean;
  /** What has been taught since it ran out, billed by the hour outside any package. */
  gap: PackageGap | null;
  /**
   * A finished package someone still has to follow up on (unpaid, unbilled, overdraft, or out of
   * hours) — the rows behind the red badge on "Finished packages". Always false while open.
   */
  follow_up: boolean;
  /**
   * Money still owed on THIS package, open or finished — the rows of the Due page. Payment is up
   * front, so a block that opened today and is not yet paid is due.
   */
  due: boolean;
  /** When the office moved this unpaid package off the Due list (student stopped; chased later). */
  set_aside_at?: string | null;
  /** On an open package: what the student still owes on earlier ones. Null when nothing is owed. */
  previous_unpaid: PreviousUnpaid | null;
  /** WhatsApp reminders sent to the payer about this package, and when the last one went. */
  reminders_sent: number;
  last_reminded_at: string | null;
  created_at: string;
}

/** Debt left on a student's earlier packages. Money is per currency, never summed. */
export interface PreviousUnpaid {
  packages: number;
  sequence_nos: number[];
  amounts: { currency: string; amount_minor: number }[];
}

/** Lessons billed by the hour after a package ran out. Money is per currency, never summed. */
export interface PackageGap {
  lessons: number;
  minutes: number;
  amounts: { currency: string; amount_minor: number }[];
}

/**
 * The attention counters behind the sidebar badge. These are things to DO, not things unread:
 * a closed package with no bill, an overdraft still travelling, a finished package nobody paid
 * for, a balance about to run out, and a student still taking lessons with no package open.
 */
export interface LessonPackageSummary {
  active: number;
  completed: number;
  cancelled: number;
  lowBalance: number;
  needsBilling: number;
  pendingOverdraft: number;
  unpaid: number;
  outOfHours: number;
  /** Finished packages that still need following up (unpaid, unbilled, overdraft, out of hours). */
  finishedAttention: number;
  /** Packages with money still owed on them, open or finished — the red badge on "Due". */
  due: number;
  /** What those packages owe, per currency, never summed across currencies. */
  dueAmounts: { currency: string; amount_minor: number }[];
  total: number;
  financials: PackageFinancialSummary[];
}

export interface PackageFinancialSummary {
  currency: string;
  active_value_minor: number;
  completed_value_minor: number;
  collected_minor: number;
  outstanding_minor: number;
  completed_outstanding_minor: number;
}

/**
 * A student the packages screen can sell a block to — which is every active student, not only
 * those already on package billing. Opening a package performs that switch, so the picker's job
 * is to show which mode they are on today rather than to filter them out for being on the
 * wrong one.
 */
export interface PackageStudent {
  id: string;
  full_name: string;
  currency: string;
  /** Their agreed hourly rate, to pre-fill the total. Zero when no hourly rate is on file. */
  default_hourly_rate_minor: number;
  /** Their current subscription basis, or null when they have no subscription at all. */
  price_basis: string | null;
  plan_label: string | null;
  on_package_billing: boolean;
  active_package_id: string | null;
  active_package_label: string | null;
  /** A centre: the student's subjects (their teacher for each) — a subscription can be tied to one. */
  subjects?: PackageSubject[];
  /** The subjects (teacher ids) already holding an open subscription. */
  open_subjects?: string[];
  /** Those open subscriptions, by subject: one teacher can teach a student two. */
  open_blocks?: { teacher_id: string; course: string | null }[];
  /** The usual lesson length on their timetable (a centre; null = none yet). */
  lesson_minutes?: number | null;
}

/** One of the student's subjects: the teacher they take it with, and its name. */
export interface PackageSubject {
  teacher_id: string;
  teacher_name: string | null;
  course: string | null;
  /** The usual lesson length on their timetable with this teacher (a centre; null = none yet). */
  lesson_minutes?: number | null;
}

/** Why a lesson can no longer be moved: its bill went out, or its payroll was finalized. */
export type PackageLessonLock = "INVOICE_ISSUED" | "PAYOUT_FINALIZED";

/** One lesson that consumed minutes from a package. */
export interface LessonPackageCredit {
  id: string;
  session_id: string | null;
  minutes: number;
  minutes_overdrawn: number;
  amount_minor: number;
  currency: string;
  description: string;
  consumed_at: string;
  scheduled_at_utc: string | null;
  session_status: string | null;
  /** The session's own recorded length. Equals `minutes` unless the row predates a correction. */
  duration_minutes: number | null;
  teacher_name: string | null;
  /** True when the invoice or payout behind this lesson has been settled and can no longer move. */
  locked: boolean;
  lock_reason: PackageLessonLock | null;
}

/** An attended lesson that is not on any package yet — a candidate to attach to this one. */
export interface PackageAttachableLesson {
  id: string;
  scheduled_at_utc: string;
  duration_minutes: number;
  teacher_name: string | null;
  invoice_status: string | null;
  amount_minor: number | null;
  currency: string | null;
  /** Its invoice has already been issued, so it cannot move onto a package as things stand. */
  locked: boolean;
}

/** What the next automatic renewal will be, where it differs from the running block. */
export interface PackageNextTerms {
  lesson_minutes?: number | null;
  label?: string;
  minutes_total?: number;
  price_minor?: number;
  /** The family moved to another currency: the renewal opens in it. */
  currency?: string;
}

/** One student's part of a "pay ahead": how many coming packages, and the running one's bill too. */
export interface PrepayStudentInput {
  student_id: string;
  blocks: number;
  include_current: boolean;
}

export interface PrepayResult {
  prepayments: {
    prepayment_id: string;
    student_id: string;
    blocks: number;
    block_price_minor: number;
    amount_minor: number;
    currency: string;
    current_paid_minor: number;
    current_currency: string | null;
  }[];
  totals: { currency: string; amount_minor: number }[];
}

/** Pay packages ahead for one student or a family — one payment (multipart: the proof is a file). */
export function prepayPackages(input: {
  students: PrepayStudentInput[];
  payment_method: "CASH" | "BANK_TRANSFER" | "OTHER";
  payment_reference?: string;
  paid_on?: string;
  note?: string;
  proof?: File | null;
}): Promise<PrepayResult> {
  const body = new FormData();
  input.students.forEach((s, i) => {
    body.set(`students[${i}][student_id]`, s.student_id);
    body.set(`students[${i}][blocks]`, String(s.blocks));
    body.set(`students[${i}][include_current]`, s.include_current ? "1" : "0");
  });
  body.set("payment_method", input.payment_method);
  if (input.payment_reference) body.set("payment_reference", input.payment_reference);
  if (input.paid_on) body.set("paid_on", input.paid_on);
  if (input.note) body.set("note", input.note);
  if (input.proof) body.set("payment_proof", input.proof);
  return apiFetch("/api/packages/prepay", { method: "POST", body });
}

/** Take back the prepaid blocks not used yet. */
export function cancelPrepayment(prepaymentId: string): Promise<{ ok: true }> {
  return apiFetch(`/api/packages/prepayments/${prepaymentId}`, { method: "DELETE" });
}

/** Move a family to another currency: each child's new price in it, on their own basis. */
export function changeGuardianCurrency(
  guardianId: string,
  input: { currency: string; children: { student_id: string; price_minor: number }[] },
): Promise<{ ok: true; currency: string; children: { student_id: string; packages: { id: string; sequence_no: number }[] }[] }> {
  return apiFetch(`/api/guardians/${guardianId}/currency`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Why a package's money is owed (App\Support\PackagePurpose). */
export type PackagePurpose = "NEW" | "RENEWAL" | "AUTO_RENEWAL" | "USAGE" | "UNBILLED" | "OVERDRAFT";

/** The family's one payment link (`/f/{token}`) — every child's due package bill on one page. */
export function createFamilyPayLink(guardianId: string): Promise<{ url: string }> {
  return apiFetch(`/api/packages/family/${guardianId}/pay-link`, { method: "POST" });
}

export function listLessonPackages(
  filters: {
    scope?: "open" | "finished" | "due";
    status?: PackageStatus;
    student_id?: string;
    q?: string;
  } = {},
): Promise<{ packages: LessonPackageRow[] }> {
  const params = new URLSearchParams();
  if (filters.scope) params.set("scope", filters.scope);
  if (filters.status) params.set("status", filters.status);
  if (filters.student_id) params.set("student_id", filters.student_id);
  if (filters.q) params.set("q", filters.q);
  const qs = params.toString();
  return apiFetch(`/api/packages${qs ? `?${qs}` : ""}`);
}

/**
 * POST /api/client-errors — the error page reports the browser-side exception that put it on
 * screen, so a crash that never touched the server still leaves a line in the server log.
 */
export function reportClientError(report: {
  message?: string;
  stack?: string;
  digest?: string;
  path?: string;
}): Promise<{ ok: boolean }> {
  return apiFetch("/api/client-errors", { method: "POST", body: JSON.stringify(report) });
}

export function getLessonPackageSummary(): Promise<LessonPackageSummary> {
  return apiFetch("/api/packages/summary");
}

export function listPackageStudents(): Promise<{ students: PackageStudent[] }> {
  return apiFetch("/api/packages/students");
}

export function getLessonPackage(
  id: string,
): Promise<{ package: LessonPackageRow; credits: LessonPackageCredit[] }> {
  return apiFetch(`/api/packages/${id}`);
}

/**
 * Where a lesson stands on its package: taken off it, unmarked since it started (it comes off when
 * marked), or one of the upcoming lessons its balance still pays for. Null on `not_counted` rows.
 */
export type PackageLessonState = "COUNTED" | "UNMARKED" | "UPCOMING";

export interface PackageLesson extends CalendarSession {
  package_state: PackageLessonState | null;
  /** A cancellation that counts against the student's package (charged). */
  counts?: boolean;
  /** What the teacher is paid of it: null = nothing, else 25 / 50 / 100. */
  teacher_pay_percent?: number | null;
  /**
   * Not on the calendar yet: the date its timetable gives it. The calendar holds the timetable to
   * the end of next month; a longer block's later lessons are read off the timetable, and land on
   * the calendar as it rolls forward.
   */
  planned?: boolean;
}

/** GET /api/packages/{id}/lessons — one package's own lessons, exactly (the profile's lesson log). */
export interface PackageLessonLog {
  lessons: PackageLesson[];
  /** Lessons in the package's time that it never counted (cancelled, holidays, taken off it). */
  not_counted: PackageLesson[];
  /** Lessons the balance still pays for that the timetable has not put on a date yet. */
  unscheduled: number;
  /** lessons + unscheduled: the block's size in lessons. */
  lessons_total: number;
  /**
   * The lessons that can cross to the next or previous package (PackageLessonMove::options): a
   * finished block's last lesson on to the next one, a block's first lesson back to a finished one.
   * Absent on older servers; null where it does not apply or without package.manage.
   */
  move?: {
    next: { session_id: string; to: number } | null;
    previous: { session_id: string; to: number } | null;
  };
}

export type LessonMoveDirection = "next" | "previous";

/** One block a lesson move touches, in lessons (PackageLessonMove::row). */
export interface LessonMoveBlock {
  id: string;
  sequence_no: number;
  label: string;
  label_after: string;
  /** Lessons sold, before and after (only the finished block at the line changes size). */
  lessons_before: number;
  lessons_after: number;
  used_before: number;
  used_after: number;
  status_before: string;
  status_after: string;
  /** Lessons it takes in, and from which block. */
  took: number;
  took_from: number | null;
  /** Lessons it passes on, and to which block. */
  sent: number;
  sent_to: number | null;
  bill_voided: { amount_minor: number; currency: string } | null;
  stays_closed: string | null;
}

/** What moving a lesson to the next or previous package does — or did. */
export interface LessonMoveEffect {
  blocker: string | null;
  direction: LessonMoveDirection;
  lessons: number;
  from: { id: string; sequence_no: number; label: string; status: string } | null;
  to: { id: string; sequence_no: number; label: string; status: string } | null;
  blocks: LessonMoveBlock[];
  /** The running block it reaches was sold the same (old) size — likely the same typo. */
  next_same_size: { sequence_no: number; lessons: number } | null;
}

export function previewLessonMove(sessionId: string, to: LessonMoveDirection): Promise<LessonMoveEffect> {
  return apiFetch(`/api/packages/lessons/${sessionId}/move?to=${to}`);
}

export function moveLesson(sessionId: string, to: LessonMoveDirection): Promise<LessonMoveEffect & { ok: true }> {
  return apiFetch(`/api/packages/lessons/${sessionId}/move`, { method: "POST", body: JSON.stringify({ to }) });
}

export function getPackageLessons(id: string): Promise<PackageLessonLog> {
  return apiFetch(`/api/packages/${id}/lessons`);
}

/** Cancellation statuses a lesson's counting can be changed on (PackageLessonCounting::STATUSES). */
export const COUNTABLE_CANCEL_STATUSES = ["CANCELLED_BY_STUDENT", "CANCELLED_BY_TEACHER", "ABSENT_EXCUSED", "ABSENT_UNEXCUSED"] as const;

/** One block a lesson correction moves, before and after (LessonPackages::blockRow). */
export interface LessonEffectBlock {
  id: string;
  sequence_no: number;
  label: string;
  /** Minutes the block holds (bought + carried over). */
  capacity: number;
  /** Set where the block counts lessons: show "7 of 8 lessons", else hours. */
  lesson_minutes: number | null;
  used_before: number;
  used_after: number;
  status_before: string;
  status_after: string;
  /** Lessons it takes back from the block after it. */
  took_back: number;
  /** Lessons it gives back to the block before it. */
  gave_back: number;
  bill_voided: { amount_minor: number; currency: string } | null;
  stays_closed?: string | null;
}

/** Outcomes a lesson can be corrected to from the package log (PackageLessonCounting::OUTCOMES). */
export const LESSON_LOG_OUTCOMES = ["ATTENDED", "FREE", "CANCELLED_BY_TEACHER", "CANCELLED_BY_STUDENT"] as const;
export type LessonLogOutcome = (typeof LESSON_LOG_OUTCOMES)[number];

/** What correcting (or deleting) a lesson in a package's log does — or did. */
export interface LessonCountingEffect {
  blocker?: string | null;
  status_before?: string;
  status_after?: string;
  student: {
    counts_before: boolean;
    counts_after: boolean;
    mode: "ADD" | "RELEASE" | "FINISHED_PLAN" | "UNBILL" | null;
    package: { id: string; sequence_no: number; status: string; label: string } | null;
    will_complete: boolean;
    reopens: boolean;
    renewal_undone: boolean;
    lessons_moved_back: { sequence_no: number; lessons: number } | null;
    stays_closed: string | null;
    /** Every block it moves — the chain behind an old block down to the running one. */
    blocks?: LessonEffectBlock[];
  };
  teacher: {
    percent_before: number;
    percent_after: number;
    amount_before: number;
    currency: string | null;
    statement: { year: number; month: number; sealed: boolean } | null;
    locked: boolean;
  };
}

/** `status` corrects the lesson's outcome too; left out, only a cancellation's counting moves. */
export function previewLessonCounting(sessionId: string, counts: boolean, teacherPercent: number, status?: LessonLogOutcome): Promise<LessonCountingEffect> {
  const outcome = status ? `&status=${status}` : "";
  return apiFetch(`/api/packages/lessons/${sessionId}/counting?counts=${counts ? 1 : 0}&teacher_percent=${teacherPercent}${outcome}`);
}

export function setLessonCounting(sessionId: string, counts: boolean, teacherPercent: number, status?: LessonLogOutcome): Promise<LessonCountingEffect & { ok: true }> {
  return apiFetch(`/api/packages/lessons/${sessionId}/counting`, {
    method: "POST",
    body: JSON.stringify({ counts, teacher_percent: teacherPercent, ...(status ? { status } : {}) }),
  });
}

/** What deleting a lesson from a package's log would do (nothing is written). */
export function previewPackageLessonDelete(sessionId: string): Promise<LessonCountingEffect> {
  return apiFetch(`/api/packages/lessons/${sessionId}/delete`);
}

/** Delete a lesson from a package's log: every block after it moves with it, the salary follows. */
export function deletePackageLesson(sessionId: string): Promise<LessonCountingEffect & { ok: true }> {
  return apiFetch(`/api/packages/lessons/${sessionId}`, { method: "DELETE" });
}

/**
 * Open a package. `hours` is what the academy sells and what the form asks for; the server
 * converts to minutes on arrival and nothing downstream ever sees a fraction again.
 */
export function openLessonPackage(input: {
  student_id: string;
  label: string;
  hours: number;
  price_minor: number;
  currency?: string;
  bill_timing?: PackageBillTiming;
  starts_on?: string;
  expires_on?: string | null;
  carry_over?: boolean;
  auto_renew?: boolean;
  /** A centre's subscription for one subject (its teacher); omitted = any of the student's lessons. */
  teacher_id?: string | null;
  /** A centre sells it in lessons of this length. */
  lesson_minutes?: number;
  /** A hand-made bill that is this package's money: the package opens on it instead of raising another. */
  link_invoice_id?: string;
}): Promise<{
  id: string;
  invoice_id: string | null;
  carried_over_minutes: number;
  imported_lessons: number;
  skipped_locked_lessons: number;
  /**
   * True when this call also moved the student onto package billing (creating their subscription
   * if they had none). The form says so out loud — a billing mode changing underneath someone is
   * only acceptable when they are told it changed.
   */
  switched_to_package_billing: boolean;
}> {
  return apiFetch("/api/packages", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/**
 * PATCH /api/packages/{id} — correct a package that was entered wrong.
 *
 * Open packages only, and only these four facts (plus whether it renews itself): everything else
 * about a package is a record of what happened. The hourly rate is re-derived server-side, and a still-OPEN bill moves with the
 * package — one that has been paid makes the API refuse rather than let the two disagree.
 */
export function updateLessonPackage(
  id: string,
  input: {
    label?: string;
    hours?: number;
    price_minor?: number;
    expires_on?: string | null;
    auto_renew?: boolean;
    lesson_minutes?: number | null;
    /** The new label / hours / price: this block (and so the next ones), or the next renewal only. */
    applies_to?: "CURRENT" | "NEXT";
  },
): Promise<{
  ok: boolean;
  changed: string[];
  invoice_id: string | null;
  next_terms?: PackageNextTerms | null;
  /** A centre's bill: what the edit freed as the family's credit, and what is left to pay. */
  credited_minor?: number;
  due_minor?: number;
  /** Corrected down to exactly what was taught: the block finished now (and maybe renewed). */
  finished?: boolean;
  renewed_package_id?: string | null;
}> {
  return apiFetch(`/api/packages/${id}`, {
    method: "PATCH",
    body: JSON.stringify(input),
  });
}

/** A centre sells more lessons on a block still running; the money goes on the block's own bill. */
export function topUpLessonPackage(
  id: string,
  input: { lessons: number; lesson_price_minor: number },
): Promise<{
  ok: boolean;
  invoice_id: string | null;
  lessons_added: number;
  lessons_total: number;
  added_minor: number;
  /** On receipts: what is left to pay on the bill. */
  due_minor?: number;
}> {
  return apiFetch(`/api/packages/${id}/top-up`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Import already-billed lessons between a package's start date and now. */
export function syncLessonPackage(id: string): Promise<{
  imported: number;
  skipped_locked: number;
}> {
  return apiFetch(`/api/packages/${id}/sync-lessons`, { method: "POST" });
}

export interface InvoiceSendLinkResult {
  phone: string;
  message: string;
  url: string;
  transport: string;
  sent: boolean;
}

/** Send an invoice link through the configured WhatsApp transport, or return its deep link. */
export function sendInvoicePaymentLink(
  id: string,
  /** The language of a hand-made bill's message; the others are sent in both. */
  locale?: string,
): Promise<InvoiceSendLinkResult> {
  return apiFetch(`/api/invoices/${id}/send-link`, {
    method: "POST",
    ...(locale ? { body: JSON.stringify({ locale: locale.startsWith("ar") ? "ar" : "en" }) } : {}),
  });
}

/** Close a package early. One that runs out closes itself. */
export function closeLessonPackage(
  id: string,
  reason?: string,
  /**
   * Also put the student back on the monthly clock. This is the exit that pairs with opening a
   * package putting them on the hour clock, and closing is the moment an owner actually decides
   * someone is done buying blocks — so both directions of the switch live on this screen.
   */
  returnToMonthly = false,
  /** What becomes of lessons paid and not taken, decided in the same step (PackageSettlement). */
  settlement?: SettlementChoice,
): Promise<{
  ok: boolean;
  invoice_id: string | null;
  returned_to_monthly: boolean;
  settlement?: SettlementResult | null;
}> {
  return apiFetch(`/api/packages/${id}/close`, {
    method: "POST",
    body: JSON.stringify({ reason, return_to_monthly: returnToMonthly, settlement }),
  });
}

/** Void a package opened by mistake — unused ones only. */
export function cancelLessonPackage(
  id: string,
  note?: string,
  settlement?: SettlementChoice,
): Promise<{ ok: boolean; settlement?: SettlementResult | null }> {
  return apiFetch(`/api/packages/${id}/cancel`, {
    method: "POST",
    body: JSON.stringify({ note, settlement }),
  });
}

/**
 * A prepaid block that ends before it is used up: the family's credit, paid back out of a
 * treasury account, or kept by the academy (with why).
 */
export type SettlementMode = "CREDIT" | "REFUND" | "KEEP";

export interface SettlementChoice {
  mode: SettlementMode;
  cash_account_id?: string | null;
  note?: string | null;
}

export interface SettlementResult {
  mode: SettlementMode;
  amount_minor: number;
  currency: string;
  expense_id: string | null;
  expense_number: string | null;
}

/** What is left of a block, what it was worth, what was paid — and what would come back. */
export interface SettlementPreview {
  settlement: "PENDING" | SettlementMode | null;
  unused_minutes: number;
  /** The length of one lesson it was sold in; null = read in hours. */
  lesson_minutes: number | null;
  price_minor: number;
  used_minor: number;
  paid_minor: number;
  owed_back_minor: number;
  currency: string;
}

export interface PackageSettlementInfo {
  preview: SettlementPreview | null;
  settled: { mode: SettlementMode; amount_minor: number; currency: string; on: string; note: string | null; by: string | null; expense_number: string | null } | null;
  accounts: { id: string; name: string; kind: string }[];
  can_settle: boolean;
  can_refund: boolean;
}

export function getPackageSettlement(id: string): Promise<PackageSettlementInfo> {
  return apiFetch(`/api/packages/${id}/settlement`);
}

export function settlePackage(id: string, choice: SettlementChoice): Promise<SettlementResult> {
  return apiFetch(`/api/packages/${id}/settle`, { method: "POST", body: JSON.stringify(choice) });
}

/** Put a stranded overdraft on its own invoice (when no next package was ever opened). */
export interface PackageReminderResult {
  kind: "PAYMENT" | "RENEWAL";
  phone: string;
  message: string;
  transport: string;
  /** Always false: a package reminder never goes through the gateway — open `deeplink`. */
  sent: boolean;
  /** wa.me link with the message already written; the staff member presses send. */
  deeplink: string;
  reminders_sent: number;
  last_reminded_at: string;
}

/**
 * Send the payer a short WhatsApp reminder about a package — pay what is due, or renew a block
 * that ran out — written in `locale`, and count it on the package.
 */
export function remindLessonPackage(
  id: string,
  locale: string,
): Promise<PackageReminderResult> {
  return apiFetch(`/api/packages/${id}/remind`, {
    method: "POST",
    body: JSON.stringify({ locale: locale.startsWith("en") ? "en" : "ar" }),
  });
}

/** Move an unpaid package off the Due list (the student stopped, to be chased later), or back. */
export function setLessonPackageAside(id: string, aside: boolean): Promise<{ ok: boolean; set_aside: boolean }> {
  return apiFetch(`/api/packages/${id}/set-aside`, { method: "POST", body: JSON.stringify({ aside }) });
}

/** A running block paid at the end, billed now for its whole price because the family paid early. */
export function billLessonPackageNow(id: string): Promise<{ ok: boolean; invoice_id: string }> {
  return apiFetch(`/api/packages/${id}/bill-now`, { method: "POST" });
}

export function billPackageOverdraft(
  id: string,
): Promise<{ ok: boolean; invoice_id: string }> {
  return apiFetch(`/api/packages/${id}/bill-overdraft`, { method: "POST" });
}

/**
 * Attended lessons that are not on any package yet.
 *
 * Not filtered to the package's own dates on purpose: the usual reason to open this list is that
 * the dates were wrong to begin with, so the owner is shown everything and left to judge.
 */
export function listAttachablePackageLessons(
  id: string,
): Promise<{ lessons: PackageAttachableLesson[] }> {
  return apiFetch(`/api/packages/${id}/available-lessons`);
}

/**
 * Put a lesson on this package.
 *
 * Pass `session_id` to move a lesson that already exists. Pass a date and a length instead to
 * record one that was taught but never entered — it becomes a real attended lesson (teacher
 * payout included), then lands on the package.
 */
export function addPackageLesson(
  id: string,
  input:
    | { session_id: string }
    | {
        local_datetime: string;
        duration_minutes: number;
        teacher_id?: string;
        timezone?: string;
      },
): Promise<{
  ok: boolean;
  session_id: string;
  created: boolean;
  minutes: number;
  minutes_overdrawn: number;
  invoice_id: string | null;
}> {
  return apiFetch(`/api/packages/${id}/lessons`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/**
 * Correct how long a lesson actually ran.
 *
 * The same minutes sit on the parent's invoice and in the teacher's payout, so the server moves
 * all three together or refuses — it never edits the package in isolation.
 */
export function updatePackageLesson(
  id: string,
  creditId: string,
  durationMinutes: number,
): Promise<{ ok: boolean; impact: unknown }> {
  return apiFetch(`/api/packages/${id}/lessons/${creditId}`, {
    method: "PATCH",
    body: JSON.stringify({ duration_minutes: durationMinutes }),
  });
}

/**
 * Take a lesson back off this package.
 *
 * `rebill` is the whole decision: true puts the lesson back on the parent's open invoice (it
 * happened, someone pays), false drops it entirely (it was never this student's lesson).
 */
export function removePackageLesson(
  id: string,
  creditId: string,
  rebill: boolean,
  payTeacher = true,
): Promise<{ ok: boolean; minutes_returned: number; rebilled: boolean; teacher_paid: boolean }> {
  return apiFetch(`/api/packages/${id}/lessons/${creditId}`, {
    method: "DELETE",
    body: JSON.stringify({ rebill, pay_teacher: payTeacher }),
  });
}

/* ─── Course sales: orders, receipts & receiving accounts (docs/lms/10) ─────── */

export type CourseOrderStatus =
  | "AWAITING_PAYMENT"
  | "UNDER_REVIEW"
  | "PAID"
  | "REJECTED"
  | "CANCELLED"
  | "REFUNDED";

export type PaymentMethodType =
  | "INSTAPAY"
  | "VODAFONE_CASH"
  | "BANK_TRANSFER"
  | "OTHER";

/** One row of the sales queue. Money is integer minor units + a currency, never a float. */
export interface CourseOrderRow {
  id: string;
  order_number: string;
  status: CourseOrderStatus;
  channel: "MANUAL" | "GATEWAY";
  /** What was due, after the coupon if there was one. */
  price_minor: number;
  /** `list_price_minor` − `discount_minor` = `price_minor`. */
  list_price_minor?: number;
  discount_minor?: number;
  coupon_code?: string | null;
  currency: string;
  payment_method_type: PaymentMethodType | null;
  buyer_name: string | null;
  buyer_email: string | null;
  buyer_phone: string | null;
  rejection_reason: string | null;
  submitted_at: string | null;
  confirmed_at: string | null;
  created_at: string | null;
  /** What was bought (docs/lms/11): a course, or a digital product (a book / PDF). */
  item_type: "COURSE" | "PRODUCT";
  item_id: string;
  item_title: string | null;
  item_slug: string | null;
  course_id: string;
  product_id: string | null;
  /** Filled from whichever catalogue the order points at — kept so older screens still print. */
  course_title: string | null;
  course_slug: string | null;
  learner_id: string | null;
  learner_status: string | null;
  receipt_count: number | null;
}

export interface CourseOrderDetail extends CourseOrderRow {
  terms_accepted_at: string | null;
  refunded_at: string | null;
  refund_reason: string | null;
  /** Set only on a cancelled order. */
  cancelled_at?: string | null;
  staff_note: string | null;
  learner: {
    id: string;
    full_name: string | null;
    email: string | null;
    phone: string | null;
    status: string | null;
    since: string | null;
  };
  /**
   * Null until the order is approved — access IS the thing being sold. For a PRODUCT order this is
   * the download entitlement rather than an enrollment; the shape is deliberately the same.
   */
  enrollment: {
    status: string;
    enrolled_at: string | null;
    from_order: boolean;
    from_code: boolean;
  } | null;
}

export interface CourseOrderReceipt {
  id: string;
  method_type: PaymentMethodType;
  sender_name: string | null;
  sender_reference: string | null;
  amount_minor: number | null;
  paid_at: string | null;
  note: string | null;
  review_status: "PENDING" | "APPROVED" | "REJECTED";
  rejection_reason: string | null;
  reviewed_at: string | null;
  created_at: string | null;
  /** The file is a PDF rather than an image — render a link, not an <img>. */
  is_pdf: boolean;
}

export interface CourseSalesSummary {
  currency: string;
  /**
   * Money collected (PAID), one line per currency, the site's own first. Never add two of them.
   * `stats.revenue_minor` below adds every order up whatever its currency.
   */
  revenue_by_currency?: {
    currency: string;
    paid: number;
    revenue_minor: number;
    this_month_minor: number;
  }[];
  stats: {
    orders: number;
    paid: number;
    under_review: number;
    awaiting_payment: number;
    rejected: number;
    cancelled: number;
    refunded: number;
    /** Orders whose receipt waits for a decision: the same number as `under_review`. */
    pending_receipts: number;
    /** PAID only. A refund is reported on its own line, never netted out of this. */
    revenue_minor: number;
    refunded_minor: number;
    orders_this_month: number;
    revenue_this_month_minor: number;
    /** The books half of the queue — "should I make more books?" is what this screen is asked. */
    product_orders: number;
    product_revenue_minor: number;
  };
  /** What sold, across BOTH shelves — books and courses in one leaderboard. */
  by_course: {
    item_type: "COURSE" | "PRODUCT";
    item_id: string;
    /** Same value as item_id; kept for a screen that has not been taught about books yet. */
    course_id: string;
    title: string;
    slug: string;
    orders: number;
    paid: number;
    revenue_minor: number;
  }[];
}

export function listCourseOrders(
  q: DataTableQuery = {},
): Promise<ListResult<CourseOrderRow>> {
  return apiFetch(`/api/courses/orders${toQueryString(q)}`);
}

export function getCourseSalesSummary(): Promise<CourseSalesSummary> {
  return apiFetch("/api/courses/orders/summary");
}

export function getCourseOrder(
  id: string,
): Promise<{ order: CourseOrderDetail; receipts: CourseOrderReceipt[] }> {
  return apiFetch(`/api/courses/orders/${id}`);
}

/**
 * The receipt image lives on the private disk, so it is streamed through a capability-gated
 * endpoint rather than linked. Returns an object URL the caller must revoke when done.
 */
export async function fetchCourseOrderReceipt(
  orderId: string,
  receiptId: string,
): Promise<string> {
  const headers = new Headers({ Accept: "image/*,application/pdf" });
  if (AUTH_MODE === "token") {
    const token = getAuthToken();
    if (token) headers.set("Authorization", `Bearer ${token}`);
  }
  const res = await fetch(
    `${apiBase()}/api/courses/orders/${orderId}/receipts/${receiptId}/file`,
    {
      headers,
      credentials: AUTH_MODE === "cookie" ? "include" : "same-origin",
    },
  );
  if (!res.ok) throw new ApiError(res.status, "Receipt fetch failed");
  return URL.createObjectURL(await res.blob());
}

export function approveCourseOrder(
  id: string,
  note?: string,
): Promise<{ ok: boolean; order: CourseOrderRow }> {
  return apiFetch(`/api/courses/orders/${id}/approve`, {
    method: "POST",
    body: JSON.stringify({ note: note ?? null }),
  });
}

/** The reason is required and is shown to the learner verbatim (docs/lms/10 §5). */
export function rejectCourseOrder(
  id: string,
  reason: string,
): Promise<{ ok: boolean; order: CourseOrderRow }> {
  return apiFetch(`/api/courses/orders/${id}/reject`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  });
}

export function refundCourseOrder(
  id: string,
  input: { reason?: string | null; keep_access?: boolean } = {},
): Promise<{
  ok: boolean;
  order: CourseOrderRow;
  /**
   * What happened to the buyer's access. `kept` without asking means they still hold the item
   * another way: another paid order, a code, or access they had before this order.
   */
  access?: {
    kept: boolean;
    because: "requested" | "other_paid_order" | "code" | "other_access" | null;
  };
}> {
  return apiFetch(`/api/courses/orders/${id}/refund`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function cancelCourseOrder(
  id: string,
): Promise<{ ok: boolean; order: CourseOrderRow }> {
  return apiFetch(`/api/courses/orders/${id}/cancel`, { method: "POST" });
}

export interface LmsPaymentMethod {
  /** Null until the slot has been saved once — the editor always shows all four. */
  id: string | null;
  type: PaymentMethodType;
  label: string | null;
  account_name: string | null;
  account_number: string | null;
  bank_name: string | null;
  instructions: string | null;
  is_active: boolean;
  position: number;
}

export interface LmsPaymentMethodsResult {
  methods: LmsPaymentMethod[];
  currency: string;
  active_count: number;
  /**
   * Published courses sold at checkout only while no method is live: they stay published but are
   * off sale until a method is switched on or codes are turned on for them. Optional: older API.
   */
  off_sale_courses?: { id: string; title: string }[];
}

export function getLmsPaymentMethods(): Promise<LmsPaymentMethodsResult> {
  return apiFetch("/api/courses/payment-methods");
}

/** Saves all four slots in one write — no half-configured method can exist. */
export function saveLmsPaymentMethods(
  methods: LmsPaymentMethod[],
): Promise<LmsPaymentMethodsResult> {
  return apiFetch("/api/courses/payment-methods", {
    method: "PUT",
    body: JSON.stringify({ methods }),
  });
}

/**
 * Refused (422 `currency_has_sales` / `currency_has_open_orders`) once a sale exists or while an
 * order is still open: prices are stored bare, so this re-denominates rather than converts.
 */
export function setLmsCurrency(
  currency: string,
): Promise<{ ok: boolean; currency: string }> {
  return apiFetch("/api/courses/payment-currency", {
    method: "PUT",
    body: JSON.stringify({ currency }),
  });
}

// ── Marketing demo requests (Super Admin, platform.manage) ───────────────────

/** The status a lead is worked through, in the order the Super Admin screen shows them. */
export const DEMO_REQUEST_STATUSES = [
  "NEW",
  "CONTACTED",
  "QUALIFIED",
  "WON",
  "LOST",
] as const;

export type DemoRequestStatus = (typeof DEMO_REQUEST_STATUSES)[number];

export type DemoRequestProduct =
  | "COURSE_PLATFORM"
  | "ACADEMY_MANAGEMENT"
  | "CUSTOM_BUILD"
  | "UNDECIDED";

/** One submission of the public form on acadmyq.com. */
export interface DemoRequestRow {
  id: string;
  name: string;
  email: string | null;
  phone: string;
  country: string | null;
  product: DemoRequestProduct;
  role: string | null;
  message: string | null;
  consent: boolean;
  locale: string | null;
  /** The page the form was submitted from — which campaign the lead came in on. */
  source: string | null;
  status: DemoRequestStatus;
  note: string | null;
  ip: string | null;
  user_agent: string | null;
  created_at: string;
  updated_at: string;
}

/** Counts over the WHOLE queue (not the visible page), plus `total`. */
export type DemoRequestCounts = Record<DemoRequestStatus | "total", number>;

export function listDemoRequests(
  q: DataTableQuery = {},
): Promise<ListResult<DemoRequestRow> & { counts: DemoRequestCounts }> {
  return apiFetch(`/api/admin/demo-requests${toQueryString(q)}`);
}

export function updateDemoRequest(
  id: string,
  patch: { status?: DemoRequestStatus; note?: string | null },
): Promise<{ request: DemoRequestRow; counts: DemoRequestCounts }> {
  return apiFetch(`/api/admin/demo-requests/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

// ── Accounts (Super Admin, platform.manage) ──────────────────────────────────
// The platform's ONE money book (since 2026-11-08): every client that pays the owner — a platform
// client links to its academy (`academy_id`), a client off our servers does not — its AGREEMENT
// (how it pays), the deals that carry the money (a one-time sale in installments, or a recurring
// line), the payments, and the transfer proofs clients upload from their pay link. Money is integer
// minor units in the deal's currency; the book never converts. (API paths keep `/admin/finance`.)

export const FINANCE_SERVICES = [
  "COURSE_SITE",
  "MANAGEMENT_SYSTEM",
  "VIDEO_PLATFORM",
  "WHATSAPP_SERVICE",
  "CUSTOM_WORK",
  "HOSTING",
  "SUPPORT",
  "OTHER",
] as const;
export type FinanceService = (typeof FINANCE_SERVICES)[number];

export const FINANCE_KINDS = ["ONE_TIME", "SUBSCRIPTION"] as const;
export type FinanceKind = (typeof FINANCE_KINDS)[number];

export const FINANCE_INTERVALS = [
  "MONTHLY",
  "QUARTERLY",
  "SEMI_ANNUAL",
  "YEARLY",
] as const;
export type FinanceInterval = (typeof FINANCE_INTERVALS)[number];

export const FINANCE_DEAL_STATUSES = [
  "ACTIVE",
  "COMPLETED",
  "CANCELLED",
] as const;
export type FinanceDealStatus = (typeof FINANCE_DEAL_STATUSES)[number];

export const FINANCE_METHODS = [
  "CASH",
  "BANK_TRANSFER",
  "INSTAPAY",
  "VODAFONE_CASH",
  "PAYPAL",
  "CARD",
  "OTHER",
] as const;
export type FinanceMethod = (typeof FINANCE_METHODS)[number];

export const FINANCE_CURRENCIES = [
  "EGP",
  "USD",
  "SAR",
  "AED",
  "EUR",
  "GBP",
] as const;

/** Derived per installment by the waterfall: PAID, PARTIAL, OVERDUE (owed past its date), PENDING. */
export type FinanceInstallmentStatus =
  | "PAID"
  | "PARTIAL"
  | "OVERDUE"
  | "PENDING";

/**
 * How a client pays (the agreement the owner picked): every 1 / 3 / 6 / 12 months, one payment for
 * the system + yearly support and server, or the whole system bought outright (on their servers,
 * yearly support optional). CUSTOM = a mix typed deal by deal.
 */
export const ACCOUNT_PLANS = [
  "MONTHLY",
  "QUARTERLY",
  "SEMI_ANNUAL",
  "YEARLY",
  "ONE_TIME_SUPPORT",
  "OUTRIGHT",
] as const;
export type AccountPlan = (typeof ACCOUNT_PLANS)[number] | "CUSTOM";

export interface FinanceClientRow {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
  /** The platform client this account belongs to; null for a client off our servers. */
  academy_id: string | null;
  academy_name: string | null;
  academy_status: string | null;
  client_type: ClientType | null;
  plan: AccountPlan | null;
  pay_token: string | null;
  /** The recurring line the agreement runs (null without one). */
  rec_deal_id: string | null;
  rec_amount_minor: number | null;
  /** The cycle's price before the discount (yearly at 15% off …). */
  rec_list_amount_minor: number | null;
  rec_interval: FinanceInterval | null;
  rec_currency: string | null;
  rec_service: FinanceService | null;
  /** The soonest money still owed on any active deal. */
  next_due_on: string | null;
  next_due_minor: number | null;
  next_due_currency: string | null;
  has_overdue: boolean;
  /** currency → minor units owed past their date. */
  overdue: Record<string, number>;
  pending_proofs: number;
  deals_count: number;
  active_deals: number;
  /** currency → minor units received from this client, all time. */
  received: Record<string, number>;
  /** currency → minor units still owed on this client's ACTIVE deals. */
  outstanding: Record<string, number>;
  last_paid_on: string | null;
}

export interface FinanceClientOption {
  id: string;
  name: string;
  phone: string | null;
}

export interface FinanceClientInput {
  name: string;
  phone?: string | null;
  email?: string | null;
  notes?: string | null;
}

export interface FinanceDealRow {
  id: string;
  client_id: string;
  client_name: string;
  academy_id?: string | null;
  plan?: AccountPlan | null;
  title: string;
  service: FinanceService;
  kind: FinanceKind;
  billing_interval: FinanceInterval | null;
  /** ONE_TIME: the agreed total (= the schedule's sum). SUBSCRIPTION: the price of one cycle. */
  amount_minor: number;
  /** SUBSCRIPTION: the cycle's price before the discount, when there is one. */
  list_amount_minor?: number | null;
  currency: string;
  started_on: string;
  /** SUBSCRIPTION winding down: no cycle from this day on is owed (an agreement change). */
  ends_on?: string | null;
  status: FinanceDealStatus;
  notes: string | null;
  created_at: string;
  updated_at: string;
  /** Sum of the schedule as it stands (a subscription's rolled cycles included). */
  scheduled_minor: number;
  paid_minor: number;
  outstanding_minor: number;
  /** The part of `outstanding_minor` whose due date has passed. */
  overdue_minor: number;
  next_due_on: string | null;
  /** What is still owed on the next open installment (0 when nothing is due). */
  next_due_minor: number;
  /** How many installments the schedule holds, and how many of them the money already covers. */
  installments_count: number;
  installments_paid: number;
  last_paid_on: string | null;
}

export interface FinanceInstallment {
  id: string;
  deal_id: string;
  seq: number;
  due_on: string;
  amount_minor: number;
  paid_minor: number;
  remaining_minor: number;
  note: string | null;
  status: FinanceInstallmentStatus;
}

export interface FinancePayment {
  id: string;
  deal_id: string;
  paid_on: string;
  amount_minor: number;
  method: FinanceMethod;
  reference: string | null;
  note: string | null;
  created_at: string;
}

/** A payment as the cross-deal ledger lists it — with its deal and client alongside. */
export interface FinanceLedgerRow extends FinancePayment {
  deal_title: string;
  service: FinanceService;
  kind: FinanceKind;
  currency: string;
  client_id: string;
  client_name: string;
  /** "YYYY-MM" of `paid_on`, for the month filter. */
  month: string;
}

export interface FinanceDealPayload {
  deal: FinanceDealRow;
  client: FinanceClientRow | null;
  schedule: FinanceInstallment[];
  payments: FinancePayment[];
}

export type FinanceDealCounts = Record<
  FinanceDealStatus | "total" | "overdue",
  number
>;

export interface FinanceSum {
  currency: string;
  amount_minor: number;
  payments: number;
}

export interface FinanceInstallmentInput {
  due_on: string;
  amount_minor: number;
  note?: string | null;
}

export interface FinancePaymentInput {
  paid_on: string;
  amount_minor: number;
  method: FinanceMethod;
  reference?: string | null;
  note?: string | null;
}

export interface FinanceDealInput {
  client_id?: string | null;
  /** Inline new client — an existing name lands on that client rather than a twin. */
  client?: {
    name: string;
    phone?: string | null;
    email?: string | null;
  } | null;
  title: string;
  service: FinanceService;
  kind: FinanceKind;
  billing_interval?: FinanceInterval | null;
  /** ONE_TIME without a plan: the whole amount, due on the start date. SUBSCRIPTION: per cycle. */
  amount_minor?: number | null;
  currency: string;
  started_on: string;
  notes?: string | null;
  /** ONE_TIME only; the deal total becomes their sum. */
  installments?: FinanceInstallmentInput[];
  /** Money that arrived with the deal (a sale paid on the spot). */
  payment?: FinancePaymentInput | null;
}

export interface FinanceDealPatch {
  client_id?: string;
  title?: string;
  service?: FinanceService;
  /** SUBSCRIPTION only — applies to cycles rolled from now on. */
  billing_interval?: FinanceInterval;
  /** SUBSCRIPTION only — the price of the next cycles; the open one keeps its amount. */
  amount_minor?: number;
  /** Only while nothing has been received on the deal. */
  currency?: string;
  started_on?: string;
  status?: FinanceDealStatus;
  notes?: string | null;
}

export interface FinanceTotals {
  currency: string;
  month_minor: number;
  year_minor: number;
  total_minor: number;
  outstanding_minor: number;
  overdue_minor: number;
  /** Owed on ACTIVE deals with a due date inside the next 30 days. */
  upcoming_minor: number;
  /** Active subscriptions normalised to a month. */
  mrr_minor: number;
  subscriptions: number;
}

export interface FinanceUpcomingDue {
  id: string;
  deal_id: string;
  due_on: string;
  amount_minor: number;
  remaining_minor: number;
  title: string;
  service: FinanceService;
  kind: FinanceKind;
  currency: string;
  client_name: string;
  overdue: boolean;
}

export function listFinanceClients(
  q: DataTableQuery = {},
): Promise<ListResult<FinanceClientRow>> {
  return apiFetch(`/api/admin/finance/clients${toQueryString(q)}`);
}

export function listFinanceClientOptions(): Promise<{
  clients: FinanceClientOption[];
}> {
  return apiFetch("/api/admin/finance/clients/all");
}

export function createFinanceClient(
  input: FinanceClientInput,
): Promise<{ client: FinanceClientRow }> {
  return apiFetch("/api/admin/finance/clients", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateFinanceClient(
  id: string,
  patch: Partial<FinanceClientInput>,
): Promise<{ client: FinanceClientRow }> {
  return apiFetch(`/api/admin/finance/clients/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteFinanceClient(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/finance/clients/${id}`, { method: "DELETE" });
}

export function listFinanceDeals(
  q: DataTableQuery = {},
): Promise<ListResult<FinanceDealRow> & { counts: FinanceDealCounts }> {
  return apiFetch(`/api/admin/finance/deals${toQueryString(q)}`);
}

export function getFinanceDeal(id: string): Promise<FinanceDealPayload> {
  return apiFetch(`/api/admin/finance/deals/${id}`);
}

export function createFinanceDeal(
  input: FinanceDealInput,
): Promise<FinanceDealPayload> {
  return apiFetch("/api/admin/finance/deals", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function updateFinanceDeal(
  id: string,
  patch: FinanceDealPatch,
): Promise<FinanceDealPayload> {
  return apiFetch(`/api/admin/finance/deals/${id}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteFinanceDeal(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/finance/deals/${id}`, { method: "DELETE" });
}

/** Replace the installment plan wholesale; payments stay and re-flow over the new plan. */
export function replaceFinanceSchedule(
  id: string,
  installments: FinanceInstallmentInput[],
): Promise<FinanceDealPayload> {
  return apiFetch(`/api/admin/finance/deals/${id}/schedule`, {
    method: "PUT",
    body: JSON.stringify({ installments }),
  });
}

export function recordFinancePayment(
  dealId: string,
  input: FinancePaymentInput,
): Promise<FinanceDealPayload> {
  return apiFetch(`/api/admin/finance/deals/${dealId}/payments`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function listFinancePayments(
  q: DataTableQuery = {},
): Promise<ListResult<FinanceLedgerRow> & { sums: FinanceSum[] }> {
  return apiFetch(`/api/admin/finance/payments${toQueryString(q)}`);
}

export function deleteFinancePayment(
  id: string,
): Promise<{ ok: boolean; deal_id: string | null }> {
  return apiFetch(`/api/admin/finance/payments/${id}`, { method: "DELETE" });
}

// ── Accounts: agreements, dues, proofs ──────────────────────────────────────

/** The compact account facts the client roster and the client page read. */
export interface AccountSummary {
  id: string;
  plan: AccountPlan | null;
  pay_token: string | null;
  recurring: {
    deal_id: string;
    amount_minor: number;
    list_amount_minor: number | null;
    interval: FinanceInterval;
    currency: string;
  } | null;
  /** All that recurs, one figure per cycle and currency; `recurring` is only the line the agreement manages. */
  cycles?: { interval: FinanceInterval; currency: string; amount_minor: number }[];
  next_due_on: string | null;
  next_due_minor: number | null;
  next_due_currency: string | null;
  has_overdue: boolean;
  overdue: Record<string, number>;
  outstanding: Record<string, number>;
  pending_proofs: number;
  active_deals: number;
}

/** A transfer screenshot a client uploaded from its pay link. */
export interface PaymentProof {
  id: string;
  client_id: string;
  client_name: string;
  academy_id: string | null;
  academy_name: string | null;
  method: "INSTAPAY" | "VODAFONE_CASH";
  amount_minor: number | null;
  currency: string;
  note: string | null;
  status: "PENDING" | "APPROVED" | "REJECTED";
  reviewed_at: string | null;
  created_at: string;
}

/** One account's page: the row, every deal with its schedule, the money, the proofs, the link. */
export interface AccountPayload {
  account: FinanceClientRow;
  deals: Array<FinanceDealRow & { schedule: FinanceInstallment[] }>;
  payments: FinanceLedgerRow[];
  submissions: PaymentProof[];
  pay_url: string;
}

export interface AgreementInput {
  plan: (typeof ACCOUNT_PLANS)[number];
  currency: string;
  service?: FinanceService | null;
  notes?: string | null;
  /** A platform client in trial starts paying now (its trials end). */
  activate?: boolean;
  recurring?: {
    amount_minor: number;
    list_amount_minor?: number | null;
    first_due_on: string;
    title?: string | null;
  } | null;
  one_time?: {
    title?: string | null;
    installments: FinanceInstallmentInput[];
  } | null;
  /** Money received on the spot (a down payment, the first cycle). */
  paid_now?: {
    amount_minor: number;
    paid_on: string;
    method: FinanceMethod;
    reference?: string | null;
  } | null;
}

/** An open due on an active deal, with who owes it (the Dues screen). */
export interface OpenDue {
  id: string;
  deal_id: string;
  seq: number;
  due_on: string;
  amount_minor: number;
  remaining_minor: number;
  title: string;
  service: FinanceService;
  kind: FinanceKind;
  billing_interval: FinanceInterval | null;
  currency: string;
  client_id: string;
  client_name: string;
  academy_id: string | null;
  academy_name: string | null;
  plan: AccountPlan | null;
  phone: string | null;
  pay_token: string | null;
  /** Days past the due date; negative = days still to go. */
  days_late: number;
}

export interface DuesPayload {
  today: string;
  totals: FinanceTotals[];
  late: OpenDue[];
  week: OpenDue[];
  month: OpenDue[];
  proofs: PaymentProof[];
  /** Platform trials ending within a week — the moment to agree a price. */
  trials: Array<{
    academy_id: string;
    name: string;
    trial_end: string;
    days: number;
    owner_phone: string | null;
  }>;
  /** Platform clients running paid modules with no agreement in the book. */
  unagreed: Array<{
    academy_id: string;
    name: string;
    client_type: ClientType | null;
    suggested_minor: number;
    currency: string;
    interval: "MONTHLY" | "YEARLY";
  }>;
  reminders: { enabled: boolean; ready: boolean; owner_digest: boolean };
}

/** Accounts → Settings: who sends the WhatsApp reminders and where the owner's digest goes. */
export interface AccountReminderSettings {
  enabled: boolean;
  sender_academy_id: string | null;
  owner_phone: string | null;
}

export function getDues(): Promise<DuesPayload> {
  return apiFetch("/api/admin/finance/dues");
}

export function getAccount(clientId: string): Promise<AccountPayload> {
  return apiFetch(`/api/admin/finance/clients/${clientId}`);
}

/** A platform client's account, or `{account: null}` before it has an agreement. */
export function getClientAccount(
  academyId: string,
): Promise<AccountPayload | { account: null }> {
  return apiFetch(`/api/admin/clients/${academyId}/account`);
}

export function setAccountAgreement(
  clientId: string,
  input: AgreementInput,
): Promise<AccountPayload> {
  return apiFetch(`/api/admin/finance/clients/${clientId}/agreement`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

/** Set a platform client's agreement (opens its account on first use). */
export function setClientAgreement(
  academyId: string,
  input: AgreementInput,
): Promise<AccountPayload> {
  return apiFetch(`/api/admin/clients/${academyId}/agreement`, {
    method: "PUT",
    body: JSON.stringify(input),
  });
}

/** A client off our servers, optionally with its agreement in the same step. */
export function createAccount(
  input: FinanceClientInput & { agreement?: AgreementInput },
): Promise<AccountPayload & { client: FinanceClientRow }> {
  return apiFetch("/api/admin/finance/clients", {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Money from a client (not one deal): it pays the oldest dues first. */
export function receiveFromClient(
  clientId: string,
  input: FinancePaymentInput & { currency: string },
): Promise<AccountPayload> {
  return apiFetch(`/api/admin/finance/clients/${clientId}/payments`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function approveProof(
  id: string,
  input: { amount_minor: number; paid_on?: string; currency?: string },
): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/finance/submissions/${id}/approve`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function rejectProof(id: string): Promise<{ ok: boolean }> {
  return apiFetch(`/api/admin/finance/submissions/${id}/reject`, {
    method: "POST",
  });
}

/** Fetch a proof's private screenshot as an object URL (works in cookie + token modes). */
export async function fetchProofScreenshot(id: string): Promise<string> {
  const headers = new Headers({ Accept: "image/*" });
  if (AUTH_MODE === "token") {
    const token = getAuthToken();
    if (token) headers.set("Authorization", `Bearer ${token}`);
  }
  const res = await fetch(
    `${apiBase()}/api/admin/finance/submissions/${id}/screenshot`,
    {
      headers,
      credentials: AUTH_MODE === "cookie" ? "include" : "same-origin",
    },
  );
  if (!res.ok) throw new ApiError(res.status, "Screenshot fetch failed");
  return URL.createObjectURL(await res.blob());
}

export function testAccountReminder(): Promise<{ sent: boolean }> {
  return apiFetch("/api/admin/finance/reminders/test", { method: "POST" });
}

/**
 * PATCH /api/academy with the classification's word alone (Settings → Levels): the levels card's
 * three-way choice. Allowed to whoever keeps the course catalogue; nothing else of the academy moves.
 */
export function updateAcademyLevelLabel(levelLabel: "LEVEL" | "GRADE" | "YEAR"): Promise<{ ok: boolean }> {
  return apiFetch("/api/academy", {
    method: "PATCH",
    body: JSON.stringify({ level_label: levelLabel }),
  });
}

/** Switch a Quran academy's levels list on or off (Settings → Levels); a centre always has it. */
export function updateAcademyLevelsEnabled(on: boolean): Promise<{ ok: boolean }> {
  return apiFetch("/api/academy", {
    method: "PATCH",
    body: JSON.stringify({ levels_enabled: on }),
  });
}
