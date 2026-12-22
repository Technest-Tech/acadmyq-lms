import { LearnApiError } from "@/lib/learn-api";

/**
 * What the learner reads when the course site refuses something (docs/lms/v1 BACKLOG V1-08).
 *
 * The API answers a refusal with a stable `code` and an English sentence. The sentence is for logs:
 * an Arabic site that printed it would be showing a developer's words to a student. So every code
 * the learner can meet between the course link and the first lesson has a line here, in both
 * languages, that says what happened and what to do next; and anything without a line (an unknown
 * code, a dropped connection, a server error page) falls back to a translated one. Nothing in this
 * file ever returns the server's own message.
 *
 * The trainer's side has the same thing in `components/courses/course-errors.ts`.
 */

/** `code` from the API → the message key under `learn`. */
const BY_CODE = {
  // the site itself
  site_lapsed: "errors.siteLapsed",
  sign_in_required: "errors.signInRequired",
  signed_out_device_limit: "errors.signedOutDeviceLimit",
  signed_out_by_trainer: "errors.signedOutByTrainer",
  // an account
  learner_limit_reached: "auth.registrationFull",
  email_taken: "errors.emailTaken",
  invalid_credentials: "auth.loginFailed",
  account_blocked: "errors.accountBlocked",
  reset_link_invalid: "errors.resetLinkInvalid",
  // a code
  code_invalid: "errors.codeInvalid",
  code_inactive: "errors.codeInactive",
  code_expired: "errors.codeExpired",
  code_used_up: "errors.codeUsedUp",
  code_no_courses: "errors.codeNoCourses",
  code_course_unavailable: "redeem.notOpenYet",
  // a course
  course_not_found: "errors.courseNotFound",
  course_not_on_sale: "course.notForSale",
  course_is_free: "errors.courseIsFree",
  course_not_free: "errors.courseNotFree",
  access_revoked: "errors.accessRevoked",
  not_enrolled: "errors.notEnrolled",
  already_enrolled: "errors.alreadyEnrolled",
  // a book
  item_not_found: "errors.itemNotFound",
  item_not_free: "errors.itemNotFree",
  item_not_ready: "errors.itemNotReady",
  item_not_on_sale: "errors.itemNotOnSale",
  item_is_free: "errors.itemIsFree",
  book_access_revoked: "errors.bookAccessRevoked",
  already_owned: "errors.alreadyOwned",
  // a coupon
  coupon_invalid: "errors.couponInvalid",
  coupon_expired: "errors.couponExpired",
  coupon_other_course: "errors.couponOtherCourse",
  coupon_already_used: "errors.couponAlreadyUsed",
  coupon_used_up: "errors.couponUsedUp",
  coupon_order_open: "errors.couponOrderOpen",
  // an order
  no_payment_method: "errors.noPaymentMethod",
  payment_method_unavailable: "errors.paymentMethodUnavailable",
  order_not_found: "errors.orderNotFound",
  order_under_review: "errors.orderUnderReview",
  order_closed: "errors.orderClosed",
  order_not_cancellable: "errors.orderNotCancellable",
  order_replaced: "orders.replaced",
  item_already_paid: "orders.alreadyPaid",
  // a receipt
  receipt_too_large: "errors.receiptTooLarge",
  receipt_wrong_type: "errors.receiptWrongType",
  receipt_missing: "errors.receiptMissing",
  receipt_upload_failed: "orders.uploadFailed",
  // watching
  lesson_not_found: "errors.lessonNotFound",
  media_processing: "player.processing",
  media_failed: "player.failed",
  quiz_attempts_used: "errors.quizAttemptsUsed",
  quiz_changed: "errors.quizChanged",
  quiz_attempt_closed: "errors.quizAttemptClosed",
  quiz_not_passed: "errors.quizNotPassed",
  quiz_empty: "quiz.empty",
  quiz_answers_hidden: "errors.quizAnswersHidden",
  quiz_time_over: "errors.quizTimeOver",
  quiz_not_open_yet: "errors.quizNotOpenYet",
  quiz_closed: "errors.quizClosed",
  quiz_wait: "errors.quizWait",
  quiz_in_grading: "errors.quizInGrading",
  quiz_file_too_large: "errors.quizFileTooLarge",
  quiz_file_failed: "errors.quizFileFailed",
  quiz_file_type: "errors.quizFileType",
  quiz_files_full: "errors.quizFilesFull",
  quiz_file_no_room: "errors.quizFileNoRoom",
} as const;

export type LearnErrorCode = keyof typeof BY_CODE;

/** Every key this file can ask a translator for. */
export type LearnErrorKey =
  | (typeof BY_CODE)[LearnErrorCode]
  | "errors.generic"
  | "errors.network"
  | "errors.tooMany";

/** The codes with a line of their own, for the test that holds both message files to this list. */
export const LEARN_ERROR_KEYS: Readonly<Record<LearnErrorCode, LearnErrorKey>> = BY_CODE;

/** The receipt rule the API enforces (CheckoutController): size in MB, and what the file may be. */
export const RECEIPT_MAX_MB = 8;
export const RECEIPT_EXTENSIONS = ["jpg", "jpeg", "png", "webp", "heic", "pdf"] as const;
const RECEIPT_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
  "application/pdf",
] as const;
/** For the file input: names the types one by one, so a phone does not offer a video. */
export const RECEIPT_ACCEPT = [
  ...RECEIPT_MIME_TYPES,
  ...RECEIPT_EXTENSIONS.map((extension) => `.${extension}`),
].join(",");

type Translate = (key: LearnErrorKey, values?: Record<string, string | number>) => string;

/**
 * The line for a failed request.
 *
 * `fallback` is what this screen says when the failure has no line of its own ("could not open the
 * payment page"), instead of the bare generic one. It must be a translated string already.
 */
export function learnError(error: unknown, t: Translate, fallback?: string): string {
  if (!(error instanceof LearnApiError)) {
    // `fetch` itself failed: offline, DNS, a blocked request. The server never answered.
    return error instanceof TypeError ? t("errors.network") : (fallback ?? t("errors.generic"));
  }

  const body = (error.body ?? {}) as {
    code?: unknown;
    order_number?: unknown;
    max_mb?: unknown;
  };
  const code = typeof body.code === "string" ? body.code : "";

  if (Object.prototype.hasOwnProperty.call(BY_CODE, code)) {
    return t(BY_CODE[code as LearnErrorCode], {
      number: typeof body.order_number === "string" ? body.order_number : "",
      max: typeof body.max_mb === "number" ? body.max_mb : RECEIPT_MAX_MB,
    });
  }

  // No code, or one this build has no line for. The status still says something useful.
  if (error.status === 401) return t("errors.signInRequired");
  // The web server or PHP refused the body before the API saw it: the upload was too big.
  if (error.status === 413) return t("errors.receiptTooLarge", { max: RECEIPT_MAX_MB });
  if (error.status === 429) return t("errors.tooMany");

  return fallback ?? t("errors.generic");
}

/**
 * Check a chosen receipt before sending it, so a phone on a slow connection is told at once and not
 * after uploading 20 MB. Returns the refusal's code, or null.
 *
 * Never stricter than the API, which reads the file's content: a file passes here by its name OR by
 * the type the browser reports, and the API still has the last word on what is inside.
 */
export function receiptProblem(file: {
  name: string;
  size: number;
  type?: string;
}): "receipt_too_large" | "receipt_wrong_type" | null {
  const extension = file.name.includes(".") ? (file.name.split(".").pop() ?? "").toLowerCase() : "";
  const known =
    (RECEIPT_EXTENSIONS as readonly string[]).includes(extension) ||
    (RECEIPT_MIME_TYPES as readonly string[]).includes((file.type ?? "").toLowerCase());
  if (!known) return "receipt_wrong_type";
  if (file.size > RECEIPT_MAX_MB * 1024 * 1024) return "receipt_too_large";
  return null;
}
