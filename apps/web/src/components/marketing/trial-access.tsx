"use client";
import { useEffect, useState } from "react";
import { apiBase } from "@/lib/api-base";
import { WHATSAPP } from "@/content/marketing/site";
import { market } from "@/content/marketing/market";

export const trialUrl = () => apiBase() + "/api/public/self-trial";
type Result = { url: string; user: string; password: string; expires: string };
export function TrialAccess({
  nonce,
  ar,
  restart,
}: {
  nonce: string;
  ar: boolean;
  restart: () => void;
}) {
  const [ticket, setTicket] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<Result | null>(null);
  const fail = ar
    ? "تعذّر تجهيز التجربة. تواصل معنا على واتساب."
    : "We couldn’t prepare your trial. Contact us on WhatsApp.";
  useEffect(() => {
    if (!ticket) return;
    const c = new AbortController();
    let attempts = 0,
      timer: ReturnType<typeof setTimeout>;
    async function poll() {
      try {
        const res = await fetch(trialUrl() + "/progress", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({ ticket }),
          signal: c.signal,
          cache: "no-store",
        });
        if (!res.ok) throw Error();
        const data = await res.json();
        if (data.status === "READY") {
          setResult(data);
          return;
        }
        if (data.status !== "BUILDING" || ++attempts >= 120) throw Error();
        timer = setTimeout(poll, 5000);
      } catch {
        if (!c.signal.aborted) setError(fail);
      }
    }
    void poll();
    return () => {
      c.abort();
      clearTimeout(timer);
    };
  }, [ticket, fail]);
  return (
    <div className="mk-card rounded-3xl p-8" aria-live="polite">
      {result ? (
        <>
          <h2 className="text-2xl font-bold">
            {ar ? "حسابك جاهز" : "Your trial is ready"}
          </h2>
          <p>
            {ar
              ? "احفظ بيانات الدخول قبل مغادرة الصفحة. التجربة مستمرة حتى "
              : "Save these details before leaving. Trial ends "}
            {new Date(result.expires).toLocaleDateString(ar ? "ar" : "en", {
              timeZone: market.zone,
            })}
          </p>
          <p>
            {ar ? "البريد" : "Email"} <bdi>{result.user}</bdi>
          </p>
          <p>
            {ar ? "كلمة المرور" : "Password"} <bdi>{result.password}</bdi>
          </p>
          <a
            className="aq-btn primary mt-5"
            href={result.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {ar ? "افتح أكاديميتك" : "Open academy"}
          </a>
        </>
      ) : ticket ? (
        !error && (
          <p>
            {ar
              ? "بنجهز أكاديميتك، خلي الصفحة مفتوحة."
              : "Preparing your academy. Keep this page open."}
          </p>
        )
      ) : (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            const code = new FormData(e.currentTarget).get("code");
            setPending(true);
            setError("");
            try {
              const res = await fetch(trialUrl() + "/verify", {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  Accept: "application/json",
                },
                body: JSON.stringify({ nonce, code }),
              });
              if (res.ok) setTicket((await res.json()).ticket);
              else
                setError(
                  res.status === 422
                    ? ar
                      ? "الرمز غير صحيح أو انتهت صلاحيته."
                      : "Invalid or expired code."
                    : fail,
                );
            } catch {
              setError(fail);
            } finally {
              setPending(false);
            }
          }}
        >
          <label>
            {ar
              ? "اكتب الرمز المرسل إلى بريدك خلال ١٠ دقائق"
              : "Enter your email code within 10 minutes"}
            <input
              className="my-4 w-full rounded-lg border p-3"
              dir="ltr"
              autoComplete="one-time-code"
              name="code"
              required
              inputMode="numeric"
              pattern="[0-9]{6}"
              maxLength={6}
            />
          </label>
          <button disabled={pending} className="aq-btn primary">
            {ar ? "تأكيد وفتح التجربة" : "Verify and start"}
          </button>
          <button
            type="button"
            disabled={pending}
            className="aq-text"
            onClick={restart}
          >
            {ar ? "تغيير البريد" : "Change email"}
          </button>
        </form>
      )}
      {error && (
        <p role="alert">
          {error}{" "}
          <a href={WHATSAPP.url} className="underline">
            WhatsApp
          </a>
        </p>
      )}
    </div>
  );
}
