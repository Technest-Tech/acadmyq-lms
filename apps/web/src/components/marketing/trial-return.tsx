"use client";
import { useState, type FormEvent } from "react";
import { trialPost } from "./trial-post";

/** Back to a trial opened earlier: the email it was opened with, then the code sent to it. */
export function TrialReturn({
  ar,
  courses = false,
  sent,
  cancel,
}: {
  ar: boolean;
  /** Back to a course platform, not to an academy trial. */
  courses?: boolean;
  sent: (nonce: string, email: string) => void;
  cancel: () => void;
}) {
  const t = (a: string, e: string) => (ar ? a : e);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (pending) return;
    const email = String(new FormData(e.currentTarget).get("email")).trim();
    if (!/^\S+@\S+\.\S+$/.test(email))
      return setError(
        t("اكتب البريد بشكل صحيح.", "Enter a valid email address."),
      );
    setPending(true);
    setError("");
    try {
      const res = await trialPost(
        "back",
        courses ? { email, intent: "courses" } : { email },
      );
      if (res.ok) return sent((await res.json()).nonce, email);
      setError(
        res.status === 429
          ? t(
              "بعتنالك كود من شوية. استنى دقيقتين وجرّب تاني.",
              "We sent a code a moment ago. Wait two minutes and try again.",
            )
          : t(
              "معرفناش نبعت الكود. جرّب تاني بعد شوية أو كلّمنا على واتساب.",
              "We couldn’t send the code. Try again shortly or message us on WhatsApp.",
            ),
      );
    } catch {
      setError(
        t(
          "مش قادرين نوصل للسيرفر. اتأكد من النت وجرّب تاني.",
          "We couldn’t reach the server. Check your connection and try again.",
        ),
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <form
      className="mk-card space-y-4 rounded-3xl p-6 sm:p-8"
      onSubmit={submit}
      noValidate
    >
      <h2 className="text-2xl font-bold">
        {courses
          ? t("ارجع لمنصتك", "Return to your course platform")
          : t("ارجع لتجربتك", "Return to your trial")}
      </h2>
      <p>
        {courses
          ? t(
              "اكتب البريد اللي فتحت بيه حسابك وهنبعتلك كود، وبعده يظهرلك رابط الدخول.",
              "Enter the email you opened your account with. We’ll send a code, then show your sign-in link.",
            )
          : t(
              "اكتب البريد اللي فتحت بيه التجربة وهنبعتلك كود، وبعده تظهرلك بيانات الدخول.",
              "Enter the email you opened the trial with. We’ll send a code, then show your sign-in details.",
            )}
      </p>
      <div>
        <label htmlFor="trial-back-email" className="font-semibold">
          {t("البريد الإلكتروني", "Email")}
        </label>
        <input
          id="trial-back-email"
          name="email"
          type="email"
          inputMode="email"
          autoComplete="email"
          dir="ltr"
          aria-invalid={!!error || undefined}
          aria-describedby={error ? "trial-back-error" : undefined}
          className="mt-1 w-full rounded-lg border p-3"
        />
      </div>
      {error && (
        <p role="alert" id="trial-back-error">
          {error}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button disabled={pending} className="aq-btn primary">
          {pending ? t("بنبعت…", "Sending…") : t("ابعت الكود", "Send code")}
        </button>
        <button
          type="button"
          className="aq-text"
          disabled={pending}
          onClick={cancel}
        >
          {courses
            ? t("حساب جديد", "New account")
            : t("تجربة جديدة", "New trial")}
        </button>
      </div>
    </form>
  );
}
