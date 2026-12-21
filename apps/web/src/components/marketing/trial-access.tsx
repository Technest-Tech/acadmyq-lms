"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { apiBase } from "@/lib/api-base";
import { WHATSAPP } from "@/content/marketing/site";
import { market } from "@/content/marketing/market";
import { trialPost } from "./trial-post";
import { clearTrial, saveTrial, TICKET_MS } from "./trial-saved";

export const trialUrl = () => apiBase() + "/api/public/self-trial";
type Result = {
  url: string;
  user: string;
  /** Null once they have chosen their own: the one we kept no longer opens the account. */
  password: string | null;
  /** Null for an academy that is no longer on trial. */
  expires: string | null;
};
type Poll = "wait" | "offline" | "stalled" | "failed" | "gone" | "over";

const CODE_TTL = 600;
const POLL_MS = 5000;
const POLL_LIMIT_MS = 15 * 60_000;
const MAX_MISSES = 6;

// Accepts Arabic-Indic (٠-٩) and Persian (۰-۹) digits; drops spaces/dashes.
const toDigits = (v: string) =>
  v
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, "")
    .slice(0, 6);

function parseResult(d: unknown): Result | null {
  if (!d || typeof d !== "object") return null;
  const { url, user, password, expires } = d as Record<string, unknown>;
  if (
    typeof url !== "string" ||
    typeof user !== "string" ||
    (password !== null && typeof password !== "string") ||
    (expires !== null &&
      (typeof expires !== "string" || Number.isNaN(Date.parse(expires))))
  )
    return null;
  try {
    const u = new URL(url, window.location.origin);
    return /^https?:$/.test(u.protocol)
      ? { url: u.href, user, password, expires }
      : null;
  } catch {
    return null;
  }
}

const retryAfter = (res: Response) => {
  const s = Number(res.headers.get("Retry-After"));
  return s > 0 ? Math.min(s * 1000, 60_000) : undefined;
};

export function TrialAccess({
  nonce = "",
  ticket: opened = "",
  until,
  ar,
  courses = false,
  restart,
  back,
  email,
}: {
  nonce?: string;
  /** Picking up a trial already verified, from this device or from the email's link. */
  ticket?: string;
  /** When the code stops working, for a page that was closed and reopened. */
  until?: number;
  ar: boolean;
  /** A trainer's own course platform, not an academy trial: same steps, its own words. */
  courses?: boolean;
  restart: () => void;
  /** Ask for a code to an email that already has a trial. */
  back: () => void;
  email: string;
}) {
  const t = (a: string, e: string) => (ar ? a : e);
  const [code, setCode] = useState("");
  const [left, setLeft] = useState(CODE_TTL);
  const [deadNonce, setDeadNonce] = useState("");
  const [ticket, setTicket] = useState(opened);
  const [existing, setExisting] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [poll, setPoll] = useState<Poll>("wait");
  const [run, setRun] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [show, setShow] = useState(false);
  const [copied, setCopied] = useState("");
  const verifyAbort = useRef<AbortController | null>(null);

  const expired = left === 0 || deadNonce === nonce;
  const fail = t(
    "حصلت مشكلة. جرّب تاني بعد شوية أو كلّمنا على واتساب.",
    "Something went wrong. Try again shortly or message us on WhatsApp.",
  );
  const duplicate = t(
    "البريد ده اتسجّل بيه طلب تجربة قبل كده. لو محتاج بيانات الدخول تواصل معانا.",
    "A trial was already requested with this email. Contact us if you need help signing in.",
  );
  const none = courses
    ? t(
        "مفيش منصة كورسات مفتوحة بالبريد ده. ارجع وافتح حساب جديد، أو جرّب بريد تاني.",
        "There’s no course platform on this email. Go back to open one, or try another address.",
      )
    : t(
        "مفيش تجربة مفتوحة بالبريد ده. ارجع وابدأ تجربة جديدة، أو جرّب بريد تاني.",
        "There’s no trial on this email. Go back to start one, or try another address.",
      );
  const over = courses
    ? t(
        "تجربة منصتك خلصت، وكل اللي عليها محفوظ. كلّمنا نفعّل اشتراكك وتكمّل على نفس الحساب.",
        "Your platform’s trial has ended and everything on it is kept. Message us to activate your subscription and carry on with the same account.",
      )
    : t(
        "تجربتك بالبريد ده خلصت. كلّمنا ونكمّل معاك على نفس الأكاديمية.",
        "The trial on this email has ended. Message us to carry on with the same academy.",
      );
  const hasAccount = t(
    "البريد ده عليه حساب في Acadmyq بالفعل. ادخل بيه من صفحة الدخول، أو ارجع واستخدم بريد تاني.",
    "This email already has an Acadmyq account. Sign in with it, or go back and use another email.",
  );
  const addressTaken = t(
    "العنوان اللي اخترته اتحجز من شوية. ارجع واختار عنوان تاني.",
    "The address you chose has just been taken. Go back and choose another.",
  );
  /** Answers that end this code: there is nothing more to type. */
  const final = [none, over, hasAccount, addressTaken];
  const offline = t(
    "إنت مش متصل بالإنترنت. اتأكد من الاتصال وجرّب تاني.",
    "You’re offline. Check your connection and try again.",
  );

  useEffect(() => {
    const end = until ?? Date.now() + CODE_TTL * 1000;
    const tick = () =>
      setLeft(Math.max(0, Math.ceil((end - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [nonce, until]);

  useEffect(() => () => verifyAbort.current?.abort(), []);

  useEffect(() => {
    if (!ticket) return;
    const c = new AbortController();
    const stopAt = Date.now() + POLL_LIMIT_MS;
    const end = (how: Poll) => {
      clearTrial();
      setPoll(how);
    };
    let misses = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const resume = () => {
      misses = 0;
      setPoll("wait");
      void check();
    };
    const retry = (ms?: number) => {
      if (c.signal.aborted) return;
      if (!navigator.onLine) {
        setPoll("offline");
        window.addEventListener("online", resume, { once: true });
        return;
      }
      if (++misses > MAX_MISSES) return setPoll("stalled");
      timer = setTimeout(check, ms ?? Math.min(POLL_MS * 2 ** misses, 30_000));
    };
    async function check() {
      if (Date.now() > stopAt) return setPoll("stalled");
      try {
        const res = await trialPost("progress", { ticket }, c.signal);
        if (res.status === 404) return end("gone");
        if (res.status === 408 || res.status === 429 || res.status >= 500)
          return retry(retryAfter(res));
        if (!res.ok) return setPoll("failed");
        const data: unknown = await res.json();
        const status = (data as { status?: unknown } | null)?.status;
        if (status === "READY") {
          const r = parseResult(data);
          return r ? setResult(r) : setPoll("failed");
        }
        if (status === "EXPIRED") return end("over");
        if (status !== "BUILDING") return end("failed");
        misses = 0;
        setPoll("wait");
        timer = setTimeout(check, POLL_MS);
      } catch {
        retry();
      }
    }
    void check();
    return () => {
      c.abort();
      clearTimeout(timer);
      window.removeEventListener("online", resume);
    };
  }, [ticket, run]);

  async function verify(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (code.length !== 6 || expired || pending) return;
    verifyAbort.current?.abort();
    const c = (verifyAbort.current = new AbortController());
    setPending(true);
    setError("");
    try {
      const res = await trialPost("verify", { nonce, code }, c.signal);
      if (res.ok) {
        const data: unknown = await res.json();
        const reply = data as {
          ticket?: unknown;
          status?: unknown;
          existing?: unknown;
        } | null;
        const tk = reply?.ticket;
        if (reply?.status === "NONE" || reply?.status === "EXPIRED") {
          clearTrial();
          setDeadNonce(nonce);
          setError(reply.status === "NONE" ? none : over);
        } else if (
          reply?.status === "ACCOUNT_EXISTS" ||
          reply?.status === "ADDRESS_TAKEN"
        ) {
          clearTrial();
          setDeadNonce(nonce);
          setError(
            reply.status === "ACCOUNT_EXISTS" ? hasAccount : addressTaken,
          );
        } else if (typeof tk === "string" && tk) {
          saveTrial({
            email,
            ticket: tk,
            until: Date.now() + TICKET_MS,
            ...(courses ? { product: "courses" as const } : {}),
          });
          setExisting(reply?.existing === true);
          setPoll("wait");
          setTicket(tk);
        } else setError(fail);
      } else if (res.status === 422) {
        setCode("");
        setError(
          t(
            "الكود غلط أو انتهت صلاحيته. راجع آخر رسالة وصلتك أو ارجع واطلب كود جديد.",
            "That code is wrong or expired. Check the latest email, or go back for a new code.",
          ),
        );
      } else if (res.status === 409) {
        setError(duplicate);
      } else if (res.status === 429) {
        setError(
          t(
            "محاولات كتير. استنى كام دقيقة وجرّب تاني، أو ارجع واطلب كود جديد.",
            "Too many attempts. Wait a few minutes and try again, or go back for a new code.",
          ),
        );
      } else if (res.status === 404) {
        setDeadNonce(nonce);
        setError(
          t(
            "جلسة التأكيد انتهت. ارجع واطلب كود جديد.",
            "This verification session has ended. Go back and request a new code.",
          ),
        );
      } else setError(fail);
    } catch {
      if (!c.signal.aborted) setError(navigator.onLine ? fail : offline);
    } finally {
      if (!c.signal.aborted) setPending(false);
    }
  }

  const copy = (key: string, value: string) =>
    navigator.clipboard?.writeText(value).then(
      () => {
        setCopied(key);
        setTimeout(() => setCopied(""), 2000);
      },
      () => setCopied(""),
    );

  const num = new Intl.NumberFormat(ar ? "ar-EG" : "en", {
    minimumIntegerDigits: 2,
  });
  const whatsapp = (
    <a href={WHATSAPP.url} className="underline">
      {t("واتساب", "WhatsApp")}
    </a>
  );
  const field = "w-full min-w-0 flex-1 rounded-lg border p-3 font-mono";
  const small = "aq-btn shrink-0";

  return (
    <div className="mk-card rounded-3xl p-6 sm:p-8" dir={ar ? "rtl" : "ltr"}>
      {result && !result.expires && result.password === null ? (
        <div className="space-y-4">
          <h2 className="text-2xl font-bold">
            {courses
              ? t("الدخول لمنصتك", "Sign in to your course platform")
              : t("الدخول لأكاديميتك", "Sign in to your academy")}
          </h2>
          <p>
            {courses
              ? t(
                  "اشتراكك مفعّل. افتح صفحة الدخول وادخل ببريدك وكلمة المرور.",
                  "Your subscription is active. Sign in with your email and password.",
                )
              : t(
                  "التجربة انتهت. افتح صفحة الدخول واستخدم بيانات حسابك الحالية.",
                  "The trial has ended. Sign in using your current account details.",
                )}
          </p>
          <a className="aq-btn primary inline-block" href={result.url}>
            {courses
              ? t("ادخل على منصتك", "Log in to your platform")
              : t("ادخل على أكاديميتك", "Log in to your academy")}
          </a>
        </div>
      ) : result ? (
        <div className="space-y-4">
          <h2 className="text-2xl font-bold">
            {courses
              ? t("منصة كورساتك جاهزة", "Your course platform is ready")
              : t("أكاديميتك جاهزة", "Your academy is ready")}
          </h2>
          {existing && (
            <p>
              {courses
                ? t(
                    "عندك منصة مفتوحة بالبريد ده، وده رابط الدخول ليها زي ما سيبتها.",
                    "You already have a course platform on this email. Here is the way in, as you left it.",
                  )
                : t(
                    "عندك أكاديمية مفتوحة بالبريد ده، ففتحناهالك زي ما سيبتها.",
                    "You already have an academy on this email, so here it is as you left it.",
                  )}
            </p>
          )}
          <p>
            {courses
              ? t(
                  "ادخل ببريدك وكلمة المرور اللي اخترتها. لو ضاع منك الرابط، افتح الصفحة دي واختار «ارجع لمنصتك» وهنبعتلك كود على بريدك.",
                  "Sign in with your email and the password you chose. If you lose the link, open this page, choose “Return to it” and we’ll email you a code.",
                )
              : t(
                  "احفظ بيانات الدخول. لو ضاعت منك، افتح صفحة التجربة واختار «ارجع لتجربتك» وهنبعتلك كود على بريدك.",
                  "Save your sign-in details. If you lose them, open the trial page, choose “Return to your trial” and we’ll email you a code.",
                )}
          </p>
          {result.expires && (
            <p>
              {courses
                ? t("تجربتك بتنتهي: ", "Your trial ends: ")
                : t(
                    "تجربتك المجانية (٥ أيام) بتنتهي: ",
                    "Your 5-day free trial ends: ",
                  )}
              <time dateTime={result.expires} className="font-semibold">
                {new Intl.DateTimeFormat(ar ? "ar-EG" : "en-GB", {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                  hour: "numeric",
                  minute: "2-digit",
                  timeZone: market.zone,
                }).format(new Date(result.expires))}{" "}
                {t("بتوقيت القاهرة", "Cairo time")}
              </time>
            </p>
          )}
          <div>
            <label htmlFor="trial-user" className="font-semibold">
              {t("اسم المستخدم", "Username")}
            </label>
            <div className="mt-1 flex flex-wrap gap-2">
              <input
                id="trial-user"
                className={field}
                dir="ltr"
                readOnly
                autoComplete="off"
                value={result.user}
              />
              <button
                type="button"
                className={small}
                onClick={() => copy("user", result.user)}
              >
                {copied === "user" ? t("اتنسخ", "Copied") : t("نسخ", "Copy")}
              </button>
            </div>
          </div>
          {result.password === null ? (
            <p>
              {t(
                "كلمة المرور هي اللي إنت اخترتها بنفسك. لو نسيتها كلّمنا على ",
                "Your password is the one you chose yourself. If you’ve forgotten it, message us on ",
              )}
              {whatsapp}.
            </p>
          ) : (
            <div>
              <label htmlFor="trial-pass" className="font-semibold">
                {t("كلمة المرور", "Password")}
              </label>
              <div className="mt-1 flex flex-wrap gap-2">
                <input
                  id="trial-pass"
                  className={field}
                  dir="ltr"
                  readOnly
                  autoComplete="off"
                  spellCheck={false}
                  type={show ? "text" : "password"}
                  value={result.password}
                />
                <button
                  type="button"
                  className={small}
                  aria-pressed={show}
                  aria-controls="trial-pass"
                  onClick={() => setShow((s) => !s)}
                >
                  {show ? t("إخفاء", "Hide") : t("إظهار", "Show")}
                </button>
                <button
                  type="button"
                  className={small}
                  onClick={() => copy("password", result.password ?? "")}
                >
                  {copied === "password"
                    ? t("اتنسخت", "Copied")
                    : t("نسخ", "Copy")}
                </button>
              </div>
            </div>
          )}
          <p role="status" className="sr-only">
            {copied && t("تم النسخ", "Copied to clipboard")}
          </p>
          <a
            className="aq-btn primary inline-block"
            href={result.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {courses
              ? t("ادخل على منصتك", "Log in to your platform")
              : t("ادخل على أكاديميتك", "Log in to your academy")}
          </a>
        </div>
      ) : ticket ? (
        <div className="space-y-4">
          <p role={poll === "wait" ? "status" : "alert"}>
            {
              {
                wait: courses
                  ? t("بنفتح منصتك…", "Opening your course platform…")
                  : t(
                      "بنجهز أكاديميتك… ده عادةً بياخد كام دقيقة. تقدر تقفل الصفحة، هنبعتلك على بريدك أول ما تجهز.",
                      "Preparing your academy… this usually takes a few minutes. You can close this page, we’ll email you when it’s ready.",
                    ),
                offline: t(
                  "النت فصل. هنكمل لوحدنا أول ما يرجع، أو دوس «حاول تاني».",
                  "You’re offline. We’ll continue when you’re back online, or press Retry.",
                ),
                stalled: t(
                  "التجهيز أخد وقت أكتر من المتوقع. طلبك لسه محفوظ، دوس «حاول تاني» أو استنى رسالتنا على بريدك.",
                  "This is taking longer than expected. Your request is saved. Press Retry, or wait for our email.",
                ),
                failed: courses
                  ? t(
                      "معرفناش نفتح منصتك. كلّمنا على واتساب وهنساعدك على طول.",
                      "We couldn’t open your course platform. Message us on WhatsApp and we’ll help right away.",
                    )
                  : t(
                      "معرفناش نجهز أكاديميتك. كلّمنا على واتساب وهنساعدك على طول.",
                      "We couldn’t set up your academy. Message us on WhatsApp and we’ll help right away.",
                    ),
                gone: courses
                  ? t(
                      "الرابط ده انتهت صلاحيته، بس حسابك محفوظ. هنبعتلك كود على بريدك وترجع له.",
                      "This link has expired, but your account is safe. We’ll email you a code to get back to it.",
                    )
                  : t(
                      "الرابط ده انتهت صلاحيته، بس تجربتك محفوظة. هنبعتلك كود على بريدك وترجع لها.",
                      "This link has expired, but your trial is safe. We’ll email you a code to get back to it.",
                    ),
                over,
              }[poll]
            }{" "}
            {(poll === "failed" || poll === "over") && whatsapp}
          </p>
          <div className="flex flex-wrap gap-3">
            {(poll === "stalled" || poll === "offline") && (
              <button
                type="button"
                className="aq-btn primary"
                onClick={() => {
                  setPoll("wait");
                  setRun((n) => n + 1);
                }}
              >
                {t("حاول تاني", "Retry")}
              </button>
            )}
            {poll === "gone" && (
              <button type="button" className="aq-btn primary" onClick={back}>
                {courses
                  ? t("ارجع لمنصتك", "Return to your course platform")
                  : t("ارجع لتجربتك", "Return to your trial")}
              </button>
            )}
            {(poll === "failed" || poll === "gone") && (
              <button type="button" className="aq-text" onClick={restart}>
                {t("ابدأ من جديد", "Start over")}
              </button>
            )}
          </div>
        </div>
      ) : (
        <form className="space-y-4" onSubmit={verify} noValidate>
          <h2 className="text-2xl font-bold">
            {t("أكّد بريدك", "Verify your email")}
          </h2>
          <p>
            {t("بعتنالك كود من ٦ أرقام على ", "We sent a 6-digit code to ")}
            <bdi dir="ltr" className="font-semibold">
              {email}
            </bdi>
            {t(". الكود صالح لمدة ١٠ دقايق.", ". It’s valid for 10 minutes.")}
          </p>
          {final.includes(error) ? null : expired ? (
            <p role="alert" className="font-semibold">
              {t(
                "الكود انتهت صلاحيته. ارجع واطلب كود جديد.",
                "This code has expired. Go back to request a new one.",
              )}
            </p>
          ) : (
            <p>
              {t("الوقت المتبقي: ", "Time left: ")}
              <span role="timer" dir="ltr" className="font-semibold">
                {num.format(Math.floor(left / 60))}:{num.format(left % 60)}
              </span>
            </p>
          )}
          <div>
            <label htmlFor="trial-code" className="font-semibold">
              {t("كود التأكيد", "Verification code")}
            </label>
            <input
              id="trial-code"
              className="mt-1 w-full rounded-lg border p-3 text-center font-mono text-xl tracking-widest"
              dir="ltr"
              name="code"
              autoComplete="one-time-code"
              inputMode="numeric"
              aria-describedby="trial-code-hint"
              aria-invalid={!!error || undefined}
              disabled={expired}
              value={code}
              onChange={(e) => setCode(toDigits(e.target.value))}
            />
            <p id="trial-code-hint" className="mt-1 text-sm opacity-80">
              {t(
                "ممكن تكتب الأرقام عربي أو إنجليزي. مش لاقي الرسالة؟ بُص في الـ Spam.",
                "Arabic or English digits both work. Can’t find the email? Check spam.",
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <button
              disabled={pending || expired || code.length !== 6}
              aria-busy={pending}
              className="aq-btn primary"
            >
              {pending
                ? t("بنتأكد…", "Verifying…")
                : t("أكّد الكود", "Verify code")}
            </button>
            <button
              type="button"
              disabled={pending}
              className="aq-text"
              onClick={restart}
            >
              {t(
                "رجوع لطلب كود جديد أو تغيير البريد",
                "Back — new code or different email",
              )}
            </button>
          </div>
          {error && (
            <p role="alert">
              {error}{" "}
              {(error === fail || error === duplicate || error === over) &&
                whatsapp}
              {error === hasAccount && (
                <a href="/login" className="underline">
                  {t("صفحة الدخول", "Sign in")}
                </a>
              )}
            </p>
          )}
        </form>
      )}
    </div>
  );
}
