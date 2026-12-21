"use client";

import { CircleAlert, CircleCheck } from "lucide-react";
import { usePathname } from "next/navigation";
import { trialPost } from "./trial-post";
import { TrialAccess, trialUrl } from "./trial-access";
import { TrialReturn } from "./trial-return";
import {
  clearTrial,
  CODE_MS,
  readTrial,
  saveTrial,
  type SavedTrial,
} from "./trial-saved";
import { useId, useState, useEffect } from "react";
import {
  PRODUCTS,
  type MarketingContent,
  type ProductInterest,
} from "@/content/marketing";
import { market } from "@/content/marketing/market";
import { DemoSlots, NO_TIME, slotLabel } from "./demo-slots";
import type { Locale } from "@/i18n/config";
import { apiBase } from "@/lib/api-base";
import { cn } from "@/lib/utils";
import {
  displayHost,
  SUBDOMAIN_RE,
  subdomainUrl,
} from "@/components/clients/client-summary";

/**
 * The demo-request form — the site's one conversion action, and a real one: it posts to
 * `POST /api/public/demo-requests`, which writes a row a Super Admin works from
 * (`/admin/demo-requests`). Nothing here is decorative.
 *
 * Notes on the shape of it:
 *
 *  - LABELS ARE PERSISTENT. Every field has a visible `<label>` that stays put; placeholders are
 *    examples, never the label. A placeholder-as-label form is unusable the moment someone starts
 *    typing, and worse on a phone where the field is half-covered by the keyboard.
 *  - The HONEYPOT is a real input, positioned off-screen rather than `display:none` (some bots skip
 *    what is not rendered), taken out of the tab order and hidden from assistive tech.
 *  - VALIDATION IS THE SERVER'S. `noValidate` turns off the browser's own bubbles so there is one
 *    error presentation, and per-field messages come back from Laravel and are mapped to localised
 *    strings here — the API's English validation text is never shown to an Arabic reader.
 *  - The submitted state REPLACES the form. Leaving a filled form under a success banner invites a
 *    second identical submission.
 */

/** A booked time, with the private link to change it and whether WhatsApp will confirm it. */
type Booked = { at: number; token?: string; whatsapp?: boolean };

type Status = "idle" | "submitting" | "done";

type FieldName = "name" | "phone" | "email" | "product" | "consent";

const FIELD_NAMES: FieldName[] = [
  "name",
  "phone",
  "email",
  "product",
  "consent",
];

/** How the visitor wants to talk. The office reads the Arabic label on the request. */
const MEETING_WAYS = [
  { id: "CALL", ar: "مكالمة تليفون", en: "Phone call" },
  { id: "MEETING", ar: "ميتنج أونلاين", en: "Online meeting" },
] as const;

export function DemoForm({
  t,
  locale,
  subscribe = false,
  trial = false,
  courses = false,
  offer = "",
  className,
  defaultProduct,
}: {
  t: MarketingContent;
  locale: Locale;
  subscribe?: boolean;
  trial?: boolean;
  /**
   * With `trial`: the visitor came to open their own course platform, not an academy trial. The
   * server is asked for that product by name, and makes nothing else of the request.
   */
  courses?: boolean;
  offer?: string;
  className?: string;
  /** What is ticked when the form opens. Left out, the visitor has to say what they came for. */
  defaultProduct?: ProductInterest;
}) {
  const ar = locale === "ar";
  const [retry, setRetry] = useState(0);
  const [noTime, setNoTime] = useState(false);
  const [booked, setBooked] = useState<Booked | null>(null);
  const [enabled, setAuto] = useState<boolean | null>(null);
  const auto = trial && enabled === true;
  const checking = trial && enabled === null;
  const [access, setAccess] = useState<SavedTrial | null>(null);
  const [back, setBack] = useState(false);
  const [handle, setHandle] = useState("");
  const [signupErrors, setSignupErrors] = useState<{
    subdomain?: string;
    password?: string;
  }>({});
  useEffect(() => {
    if (!trial) return;
    const resume = () => {
      const saved = readTrial();
      // A sign-up left half-way on the other product's page is not this page's to pick up.
      if (saved && (saved.product === "courses") === courses) setAccess(saved);
    };
    resume();
    // The email's link, opened in a tab that is already on this page, only changes the hash.
    window.addEventListener("hashchange", resume);
    return () => window.removeEventListener("hashchange", resume);
  }, [trial, courses]);
  const codeSent = (nonce: string, email: string) => {
    const next: SavedTrial = {
      nonce,
      email,
      until: Date.now() + CODE_MS,
      ...(courses ? { product: "courses" } : {}),
    };
    saveTrial(next);
    setAccess(next);
    setBack(false);
  };
  const leave = (toReturn: boolean) => {
    clearTrial();
    setAccess(null);
    setBack(toReturn);
  };
  useEffect(() => {
    if (!trial) return;
    const c = new AbortController();
    const timeout = setTimeout(() => {
      c.abort();
      setAuto(false);
    }, 8000);
    fetch(trialUrl() + (courses ? "?intent=courses" : ""), {
      signal: c.signal,
      cache: "no-store",
    })
      .then((r) => r.json())
      .then((data) => setAuto(data.enabled === true))
      .catch(() => {
        if (!c.signal.aborted) setAuto(false);
      })
      .finally(() => clearTimeout(timeout));
    return () => {
      clearTimeout(timeout);
      c.abort();
    };
  }, [trial, courses]);
  const f = t.form;
  const pathname = usePathname();
  const uid = useId();

  const [status, setStatus] = useState<Status>("idle");
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<
    Partial<Record<FieldName, string>>
  >({});
  const [product, setProduct] = useState<ProductInterest | undefined>(
    defaultProduct,
  );

  const custom = product === "CUSTOM_BUILD";
  const academy = trial || subscribe || product === "ACADEMY_MANAGEMENT";
  /** Opening the account here and now: the address and the password are asked for. */
  const signup = auto && courses;
  const students =
    !offer && !signup && (academy || product === "COURSE_PLATFORM");
  const address = subdomainUrl(handle);
  const signupText = {
    subdomain: ar
      ? "اكتب عنوان من ٣ حروف على الأقل: حروف إنجليزي صغيرة وأرقام وشرطة (-)."
      : "Enter an address of at least 3 characters: lowercase letters, numbers and hyphens.",
    taken: ar
      ? "العنوان ده محجوز. اختار عنوان تاني."
      : "That address is taken. Choose another.",
    refused: ar
      ? "العنوان ده مش متاح. جرّب عنوان تاني."
      : "That address isn’t available. Try another.",
    password: ar
      ? "كلمة المرور ٨ حروف على الأقل."
      : "The password needs at least 8 characters.",
  };

  const id = (name: string) => `${uid}-${name}`;
  const errorId = (name: FieldName) => `${uid}-${name}-error`;

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (checking || status === "submitting") return;

    const form = event.currentTarget;
    const data = new FormData(form);
    const value = (key: string) => String(data.get(key) ?? "").trim();

    // A first pass in the browser so the obvious misses are caught without a round trip. The server
    // repeats all of it — this is a courtesy, not the gate.
    const local: Partial<Record<FieldName, string>> = {};
    if (!product) local.product = f.errors.product;
    if (value("name").length < 2) local.name = f.errors.name;
    if (value("phone").length < 6) local.phone = f.errors.phone;
    if (auto && !value("email")) local.email = f.errors.email;
    if (auto && value("academy").length < 2) {
      setFormError(
        courses
          ? ar
            ? "اكتب اسم منصتك."
            : "Enter your platform name."
          : ar
            ? "اكتب اسم الأكاديمية."
            : "Enter the academy name.",
      );
      return;
    }
    if (!data.get("consent")) local.consent = f.errors.consent;
    // Not trimmed: a password is what was typed.
    const password = String(data.get("password") ?? "");
    const mine: typeof signupErrors = {};
    if (signup && (handle.length < 3 || !SUBDOMAIN_RE.test(handle)))
      mine.subdomain = signupText.subdomain;
    if (signup && password.length < 8) mine.password = signupText.password;
    setSignupErrors(mine);

    // Open times were on offer and none was answered for: without one nothing gets booked.
    const times = form.elements.namedItem("slot") as HTMLSelectElement | null;
    const unanswered = times !== null && times.value === "";
    setNoTime(unanswered);

    if (Object.keys(local).length > 0 || unanswered) {
      setFieldErrors(local);
      setFormError(null);
      const first = Object.keys(local)[0];
      (first ? document.getElementById(id(first)) : times)?.focus();

      return;
    }
    if (Object.keys(mine).length > 0) {
      setFieldErrors({});
      setFormError(null);
      document.getElementById(id(Object.keys(mine)[0]!))?.focus();

      return;
    }

    setStatus("submitting");
    setFormError(null);
    setFieldErrors({});

    const slot = value("slot") === NO_TIME ? 0 : Number(value("slot"));

    try {
      const payload = {
        name: value("name"),
        phone: value("phone"),
        email: value("email") || null,
        country: market.country,
        slot: slot || null,
        way: MEETING_WAYS.find((way) => way.ar === value("way"))?.id,
        product,
        academy: value("academy"),
        kind: value("kind"),
        offer: offer || value("size"),
        message: [
          subscribe
            ? "[Subscription] " + offer
            : trial
              ? "[Trial] " + offer
              : custom
                ? "[Custom]"
                : "[Demo]",
          value("way"),
          value("academy"),
          value("size"),
          value("message"),
        ]
          .filter(Boolean)
          .join(" · "),
        consent: true,
        locale,
        source:
          pathname +
          (subscribe
            ? "?intent=subscribe"
            : trial
              ? "?intent=trial"
              : "?intent=demo"),
        website: value("website"),
      };
      const res = auto
        ? await trialPost(
            "start",
            // The product is named, and only then: without it this is the academy trial.
            signup
              ? { ...payload, intent: "courses", subdomain: handle, password }
              : payload,
          )
        : await fetch(`${apiBase()}/api/public/demo-requests`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
            },
            body: JSON.stringify(payload),
          });
      if (auto && (res.status === 503 || res.status === 404)) {
        setAuto(false);
        setStatus("idle");
        setFormError(
          ar
            ? "تعذّر إرسال الرمز. تقدر تبعت طلب التجربة بنفس البيانات وهنكلمك."
            : "We couldn’t send a code. Submit a request below and we’ll contact you.",
        );
        return;
      }
      if (res.ok) {
        if (auto) {
          codeSent((await res.json()).nonce, value("email"));
          setStatus("idle");
          return;
        }
        const { booking } = (await res.json().catch(() => ({}))) as {
          booking?: Omit<Booked, "at">;
        };
        setBooked(slot ? { at: slot, ...booking } : null);
        setStatus("done");

        return;
      }

      if (res.status === 429) {
        setStatus("idle");
        setFormError(
          auto
            ? ar
              ? "بعتنالك كود من شوية. استنى دقيقتين وجرّب تاني."
              : "We sent a code a moment ago. Wait two minutes and try again."
            : f.errors.rateLimited,
        );

        return;
      }

      if (res.status === 422) {
        const body = (await res.json().catch(() => null)) as {
          errors?: Record<string, string[]>;
        } | null;
        const returned = body?.errors ?? {};
        if (returned.slot) {
          setRetry((x) => x + 1);
          setStatus("idle");
          return;
        }
        if (returned.booked) {
          setStatus("idle");
          setFormError(
            ar
              ? "الرقم ده محجوزله ميعاد بالفعل. تقدر تغيّره من لينك الحجز اللي وصلك، أو كلّمنا على واتساب."
              : "This number already has a booking. Change it from your booking link, or message us on WhatsApp.",
          );
          return;
        }
        const mapped: Partial<Record<FieldName, string>> = {};
        for (const name of FIELD_NAMES) {
          if (returned[name]) mapped[name] = f.errors[name];
        }
        const refused: typeof signupErrors = {};
        if (signup && returned.subdomain)
          refused.subdomain =
            returned.subdomain[0] === "taken"
              ? signupText.taken
              : signupText.refused;
        if (signup && returned.password)
          refused.password = signupText.password;
        setSignupErrors(refused);
        if (Object.keys(mapped).length === 0 && Object.keys(refused).length) {
          setStatus("idle");
          setFieldErrors({});
          document.getElementById(id(Object.keys(refused)[0]!))?.focus();

          return;
        }
        // A booking is confirmed on WhatsApp, so a local number from outside Egypt is not enough.
        if (returned.phone && payload.slot)
          mapped.phone = ar
            ? "اكتب الرقم بكود الدولة، زي ‎+966501234567"
            : "Enter the number with its country code, like +966501234567";

        setStatus("idle");
        setFieldErrors(mapped);
        setFormError(Object.keys(mapped).length > 0 ? null : f.errors.generic);
        const first = Object.keys(mapped)[0];
        if (first) document.getElementById(id(first))?.focus();

        return;
      }

      setStatus("idle");
      setFormError(f.errors.generic);
    } catch {
      setStatus("idle");
      setFormError(f.errors.network);
    }
  }

  if (status === "done") {
    return (
      <div
        className={cn(
          // `text-foreground` is not redundant: this card is dropped into the closing INK band on
          // the product pages, which sets a near-white text colour for the section. Without the
          // reset, every heading and label inside the white card inherits it and disappears.
          "mk-card text-foreground rounded-3xl p-6 sm:p-8",
          className,
        )}
      >
        <div role="status" className="flex items-start gap-3">
          <CircleCheck
            aria-hidden
            className="text-primary mt-0.5 size-6 shrink-0"
          />
          <div>
            <h3 className="text-xl font-bold">
              {booked
                ? ar
                  ? "ميعادك اتحجز"
                  : "You’re booked"
                : f.success.title}
            </h3>
            <p className="text-muted-foreground mt-2 leading-relaxed">
              {subscribe
                ? ar
                  ? "استلمنا طلب الاشتراك. هنتواصل معاك لتأكيد التفاصيل قبل الدفع والتفعيل."
                  : "Request received. We’ll contact you to confirm the details before payment and activation."
                : booked
                  ? slotLabel(booked.at, ar) +
                    (ar ? " بتوقيت القاهرة. " : ", Cairo time. ") +
                    (booked.whatsapp
                      ? ar
                        ? "هنبعتلك التأكيد على واتساب، وهنفكرك قبل الميعاد."
                        : "We’ll confirm on WhatsApp and remind you beforehand."
                      : ar
                        ? "هنكلمك في ميعادنا."
                        : "We’ll contact you at that time.")
                  : trial
                    ? ar
                      ? "هنكلمك لتجهيز التجربة."
                      : "We’ll contact you to set up your trial."
                    : f.success.body}
            </p>
            {booked?.token && (
              <a className="aq-text mt-3" href={"/booking/" + booked.token}>
                {ar ? "غيّر الميعاد أو ألغيه" : "Change or cancel your booking"}
              </a>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setStatus("idle")}
          className="border-border hover:bg-muted focus-visible:outline-ring mt-6 inline-flex h-11 items-center rounded-xl border px-5 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2"
        >
          {f.success.again}
        </button>
      </div>
    );
  }

  return (
    <>
      {trial && access && (
        <TrialAccess
          key={access.ticket ?? access.nonce}
          email={access.email}
          nonce={access.nonce}
          ticket={access.ticket}
          until={access.until}
          ar={ar}
          courses={courses}
          restart={() => leave(false)}
          back={() => leave(true)}
        />
      )}
      {auto && back && !access && (
        <TrialReturn
          ar={ar}
          courses={courses}
          sent={codeSent}
          cancel={() => setBack(false)}
        />
      )}
      <div
        hidden={trial && (!!access || (auto && back))}
        className={cn(
          "mk-card text-foreground rounded-3xl p-6 sm:p-8",
          className,
        )}
      >
        <h3 className="text-2xl font-extrabold">
          {subscribe
            ? ar
              ? "بيانات التواصل"
              : "Contact details"
            : signup
              ? ar
                ? "افتح حسابك"
                : "Open your account"
              : trial
                ? ar
                  ? "طلب حساب تجريبي"
                  : "Trial request"
                : f.title}
        </h3>
        <p className="text-muted-foreground mt-2 text-sm leading-relaxed">
          {!trial
            ? f.body
            : checking
              ? ar
                ? "بنتأكد من إمكانية التفعيل التلقائي…"
                : "Checking availability…"
              : signup
                ? ar
                  ? "هنبعت رمز تأكيد لبريدك. بعد التأكيد حسابك يتفتح فاضي وجاهز لأول كورس."
                  : "We’ll email you a code. Once you confirm it, your account opens empty and ready for your first course."
                : auto
                  ? ar
                    ? "هنبعت رمز تأكيد لبريدك. بعد التأكيد هنجهّز أكاديميتك تلقائيًا ببيانات للتجربة."
                    : "Verify your email with a code and we’ll automatically set up your academy with sample data."
                  : ar
                    ? "سيب بياناتك وهنكلمك عشان نفعّل التجربة."
                    : "Leave your details and we’ll contact you to set up your trial."}
        </p>

        {auto && (
          <button
            type="button"
            className="aq-text"
            onClick={() => setBack(true)}
          >
            {courses
              ? ar
                ? "عندك حساب؟ ارجع لمنصتك"
                : "Already have an account? Return to it"
              : ar
                ? "عندك تجربة مفتوحة؟ ارجع لتجربتك"
                : "Already have a trial? Return to your trial"}
          </button>
        )}

        {/* aria-live so the message is announced when it appears, not only seen. */}
        <div aria-live="polite">
          {formError ? (
            <p className="border-destructive/30 bg-destructive/5 text-destructive mt-5 flex items-start gap-2 rounded-xl border p-3 text-sm">
              <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
              <span>{formError}</span>
            </p>
          ) : null}
        </div>

        <form
          noValidate
          onSubmit={onSubmit}
          className="relative mt-6 flex flex-col gap-5"
        >
          {!subscribe && !trial && (
            <fieldset>
              <legend className="text-sm font-semibold">
                {f.fields.product}
                <span className="text-destructive ms-1" aria-hidden>
                  *
                </span>
              </legend>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {PRODUCTS.map((value, index) => {
                  const active = product === value;

                  return (
                    <label
                      key={value}
                      className={cn(
                        "flex cursor-pointer items-center gap-2.5 rounded-xl border p-3 text-sm font-medium transition-colors",
                        "has-focus-visible:outline-ring has-focus-visible:outline-2 has-focus-visible:outline-offset-2",
                        active
                          ? "border-primary bg-primary/5 text-foreground"
                          : "border-border hover:bg-muted text-muted-foreground",
                      )}
                    >
                      <input
                        id={index === 0 ? id("product") : undefined}
                        type="radio"
                        name="product"
                        value={value}
                        checked={active}
                        onChange={() => {
                          setProduct(value);
                          setFieldErrors((errors) => ({
                            ...errors,
                            product: undefined,
                          }));
                        }}
                        aria-describedby={
                          fieldErrors.product ? errorId("product") : undefined
                        }
                        className="accent-primary size-4 shrink-0"
                      />
                      <span>{f.fields.productOptions[value]}</span>
                    </label>
                  );
                })}
              </div>
              {fieldErrors.product ? (
                <p
                  id={errorId("product")}
                  className="text-destructive mt-2 text-sm"
                >
                  {fieldErrors.product}
                </p>
              ) : null}
            </fieldset>
          )}
          <Field
            id={id("name")}
            label={f.fields.name}
            required
            error={fieldErrors.name}
            errorId={errorId("name")}
          >
            <input
              id={id("name")}
              name="name"
              type="text"
              autoComplete="name"
              placeholder={f.fields.namePlaceholder}
              aria-invalid={Boolean(fieldErrors.name)}
              aria-describedby={fieldErrors.name ? errorId("name") : undefined}
              className={inputClass(Boolean(fieldErrors.name))}
            />
          </Field>

          <div className="grid gap-5 sm:grid-cols-2">
            <Field
              id={id("phone")}
              label={f.fields.phone}
              required
              error={fieldErrors.phone}
              errorId={errorId("phone")}
            >
              <input
                id={id("phone")}
                name="phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                dir="ltr"
                placeholder={f.fields.phonePlaceholder}
                aria-invalid={Boolean(fieldErrors.phone)}
                aria-describedby={
                  fieldErrors.phone ? errorId("phone") : undefined
                }
                className={cn(
                  inputClass(Boolean(fieldErrors.phone)),
                  "text-start",
                )}
              />
            </Field>

            <Field
              id={id("email")}
              label={f.fields.email}
              required={auto}
              optional={auto ? undefined : f.fields.optional}
              hint={
                auto
                  ? ar
                    ? "هنبعت لك رمز تأكيد"
                    : "We’ll email a code"
                  : f.fields.emailHint
              }
              hintId={`${uid}-email-hint`}
              error={fieldErrors.email}
              errorId={errorId("email")}
            >
              <input
                id={id("email")}
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                dir="ltr"
                aria-invalid={Boolean(fieldErrors.email)}
                aria-describedby={
                  fieldErrors.email ? errorId("email") : `${uid}-email-hint`
                }
                className={cn(
                  inputClass(Boolean(fieldErrors.email)),
                  "text-start",
                )}
              />
            </Field>
          </div>

          <div
            className={students ? "grid gap-5 sm:grid-cols-2" : "grid gap-5"}
          >
            <Field
              id={id("academy")}
              label={
                trial && courses
                  ? ar
                    ? "اسم منصتك"
                    : "Platform name"
                  : academy
                    ? ar
                      ? "اسم الأكاديمية"
                      : "Academy"
                    : ar
                      ? "اسم شغلك أو مشروعك"
                      : "Business or project name"
              }
              required={auto}
              optional={auto ? undefined : f.fields.optional}
            >
              <input
                id={id("academy")}
                name="academy"
                maxLength={120}
                className={inputClass(false)}
              />
            </Field>
            {students && (
              <Field
                id={id("size")}
                label={ar ? "عدد الطلاب" : "Student count"}
                optional={f.fields.optional}
              >
                <input
                  type="number"
                  min={1}
                  max={1000000}
                  id={id("size")}
                  name="size"
                  className={inputClass(false)}
                />
              </Field>
            )}
          </div>
          {signup && (
            <div className="grid gap-5 sm:grid-cols-2">
              <Field
                id={id("subdomain")}
                label={ar ? "عنوان موقعك" : "Your site address"}
                required
                hint={
                  address?.startsWith("http")
                    ? (ar ? "طلابك هيدخلوا على " : "Your learners will open ") +
                      displayHost(address)
                    : ar
                      ? "حروف إنجليزي صغيرة وأرقام وشرطة (-)."
                      : "Lowercase letters, numbers and hyphens."
                }
                hintId={`${uid}-subdomain-hint`}
                error={signupErrors.subdomain}
                errorId={`${uid}-subdomain-error`}
              >
                <input
                  id={id("subdomain")}
                  name="subdomain"
                  type="text"
                  dir="ltr"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  maxLength={63}
                  value={handle}
                  onChange={(e) => {
                    setHandle(
                      e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""),
                    );
                    setSignupErrors((errors) => ({
                      ...errors,
                      subdomain: undefined,
                    }));
                  }}
                  aria-invalid={Boolean(signupErrors.subdomain)}
                  aria-describedby={
                    signupErrors.subdomain
                      ? `${uid}-subdomain-error`
                      : `${uid}-subdomain-hint`
                  }
                  className={cn(
                    inputClass(Boolean(signupErrors.subdomain)),
                    "text-start",
                  )}
                />
              </Field>
              <Field
                id={id("password")}
                label={ar ? "كلمة المرور" : "Password"}
                required
                hint={
                  ar
                    ? "٨ حروف على الأقل. هتدخل بيها على منصتك."
                    : "At least 8 characters. You’ll sign in with it."
                }
                hintId={`${uid}-password-hint`}
                error={signupErrors.password}
                errorId={`${uid}-password-error`}
              >
                <input
                  id={id("password")}
                  name="password"
                  type="password"
                  dir="ltr"
                  autoComplete="new-password"
                  maxLength={255}
                  aria-invalid={Boolean(signupErrors.password)}
                  aria-describedby={
                    signupErrors.password
                      ? `${uid}-password-error`
                      : `${uid}-password-hint`
                  }
                  className={cn(
                    inputClass(Boolean(signupErrors.password)),
                    "text-start",
                  )}
                />
              </Field>
            </div>
          )}
          {auto && !courses && (
            <label>
              {ar ? "نوع الأكاديمية" : "Academy type"}
              <select
                name="kind"
                className="mt-2 w-full rounded-lg border bg-white p-3"
              >
                <option value="quran">
                  {ar ? "قرآن ولغة عربية" : "Quran and Arabic"}
                </option>
                <option value="centre">
                  {ar ? "لغات ومناهج وكورسات" : "Languages and courses"}
                </option>
              </select>
            </label>
          )}
          {!subscribe && !trial && (
            <fieldset>
              <legend className="text-sm font-semibold">
                {ar ? "مكالمة ولا ميتنج؟" : "Call or meeting?"}
              </legend>
              <div className="mt-3 grid grid-cols-2 gap-2">
                {MEETING_WAYS.map((way, index) => (
                  <label
                    key={way.ar}
                    className="border-border has-checked:border-primary has-checked:bg-primary/5 has-focus-visible:outline-ring flex cursor-pointer items-center gap-2.5 rounded-xl border p-3 text-sm font-medium transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2"
                  >
                    <input
                      type="radio"
                      name="way"
                      value={way.ar}
                      defaultChecked={index === 0}
                      className="accent-primary size-4 shrink-0"
                    />
                    <span>{ar ? way.ar : way.en}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {!subscribe && !trial && (
            <div onChange={() => setNoTime(false)}>
              <DemoSlots ar={ar} retry={retry} missing={noTime} />
            </div>
          )}
          {!subscribe && !auto && (
            <Field
              id={id("message")}
              label={
                custom
                  ? ar
                    ? "إيه اللي في بالك؟"
                    : "What do you have in mind?"
                  : f.fields.message
              }
              optional={f.fields.optional}
            >
              <textarea
                id={id("message")}
                name="message"
                rows={custom ? 4 : 2}
                maxLength={1450}
                placeholder={
                  custom
                    ? ar
                      ? "الموقع أو المنصة لإيه؟ ومحتاج الناس تعمل عليها إيه؟ لو فيه موقع عاجبك ابعت الرابط."
                      : "What is it for, and what should people be able to do on it? If there’s a site you like, add the link."
                    : f.fields.messagePlaceholder
                }
                className={cn(
                  inputClass(false),
                  "h-auto min-h-16 resize-y py-3",
                )}
              />
            </Field>
          )}

          {/*
          Honeypot. Off-screen rather than `display:none`, out of the tab order, hidden from
          assistive tech, and never autofilled. A human cannot reach it; a form-filling bot will.
        */}
          <div
            aria-hidden
            className="pointer-events-none absolute -left-[9999px] h-0 w-0 overflow-hidden"
          >
            <label htmlFor={id("website")}>Website</label>
            <input
              id={id("website")}
              name="website"
              type="text"
              tabIndex={-1}
              autoComplete="off"
            />
          </div>

          <div>
            <label
              className={cn(
                "flex cursor-pointer items-start gap-3 text-sm leading-relaxed",
                fieldErrors.consent
                  ? "text-destructive"
                  : "text-muted-foreground",
              )}
            >
              <input
                id={id("consent")}
                name="consent"
                type="checkbox"
                value="1"
                aria-invalid={Boolean(fieldErrors.consent)}
                aria-describedby={
                  fieldErrors.consent ? errorId("consent") : undefined
                }
                className="accent-primary mt-0.5 size-4 shrink-0"
              />
              <span>
                {f.fields.consent}
                <span className="text-destructive ms-1" aria-hidden>
                  *
                </span>
              </span>
            </label>
            {fieldErrors.consent ? (
              <p
                id={errorId("consent")}
                className="text-destructive mt-2 text-sm"
              >
                {fieldErrors.consent}
              </p>
            ) : null}
          </div>

          <button
            type="submit"
            disabled={checking || status === "submitting"}
            className="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:outline-ring inline-flex h-12 items-center justify-center rounded-xl px-6 text-base font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-70"
          >
            {status === "submitting"
              ? f.submitting
              : subscribe
                ? ar
                  ? "إرسال طلب الاشتراك"
                  : "Send subscription request"
                : trial
                  ? auto
                    ? ar
                      ? "أرسل رمز التحقق"
                      : "Send verification code"
                    : ar
                      ? "إرسال طلب التجربة"
                      : "Request trial"
                  : f.submit}
          </button>
        </form>
      </div>
    </>
  );
}

function inputClass(invalid: boolean): string {
  return cn(
    "border-input bg-background focus:border-primary focus:ring-primary/20 h-12 w-full rounded-xl border px-3.5 text-base transition-colors focus:ring-2 focus:outline-none",
    invalid &&
      "border-destructive focus:border-destructive focus:ring-destructive/20",
  );
}

function Field({
  id,
  label,
  required,
  optional,
  hint,
  hintId,
  error,
  errorId,
  children,
}: {
  id: string;
  label: string;
  required?: boolean;
  optional?: string;
  hint?: string;
  hintId?: string;
  error?: string;
  errorId?: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
        {required ? (
          <span className="text-destructive ms-1" aria-hidden>
            *
          </span>
        ) : null}
        {optional ? (
          <span className="text-muted-foreground ms-2 font-normal">
            ({optional})
          </span>
        ) : null}
      </label>
      <div className="mt-2">{children}</div>
      {hint ? (
        <p id={hintId} className="text-muted-foreground mt-1.5 text-xs">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="text-destructive mt-2 text-sm">
          {error}
        </p>
      ) : null}
    </div>
  );
}
