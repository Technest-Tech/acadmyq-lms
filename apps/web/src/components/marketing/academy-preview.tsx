"use client";

import { useEffect, useRef, useState } from "react";
import {
  BookOpen,
  School,
  ArrowLeft,
  ArrowRight,
  LoaderCircle,
} from "lucide-react";
import { apiFetch } from "@/lib/api";

const POLL_MS = 3000;
// The pool makes a new academy in under a minute; past this the visitor is better served by a person.
const WAIT_MS = 120_000;

/** Signs the visitor in to a ready-made academy, waiting for the next one when none is left. */
async function openAcademy(kind: string, signal: AbortSignal) {
  const until = Date.now() + WAIT_MS;
  for (;;) {
    const res = await apiFetch<{ status?: string } | null>(
      "/api/public/showcase",
      { method: "POST", body: JSON.stringify({ kind }), signal },
    );
    if (res?.status !== "preparing") return;
    let ready = false;
    while (!ready) {
      if (Date.now() > until) throw new Error("No demo academy in time");
      await new Promise((done) => setTimeout(done, POLL_MS));
      signal.throwIfAborted();
      ready = (
        await apiFetch<{ ready: boolean }>(`/api/public/showcase/${kind}`, {
          cache: "no-store",
          signal,
        })
      ).ready;
    }
  }
}

export function AcademyPreview({
  ar,
  tour = false,
}: {
  ar: boolean;
  tour?: boolean;
}) {
  const [pending, setPending] = useState("");
  const [error, setError] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  const Arrow = ar ? ArrowLeft : ArrowRight;
  async function enter(kind: string) {
    if (pending) return;
    setPending(kind);
    setError(false);
    const { signal } = (request.current = new AbortController());
    try {
      await openAcademy(kind, signal);
      window.location.assign("/dashboard");
    } catch {
      if (signal.aborted) return;
      setError(true);
      setPending("");
    }
  }
  return (
    <section id={tour ? "tour" : "explore"} className="aq-frame aq-launch">
      <h2>{ar ? "استكشف النظام بنفسك" : "Explore the workspace"}</h2>
      <p>
        {ar
          ? "ادخل كمدير من غير تسجيل. البيانات للتجربة بس، فبلاش تدخل بيانات حقيقية."
          : "Explore as an owner without signing up. Use sample data only."}
      </p>
      <div className="aq-doors">
        {[
          {
            kind: "quran",
            Icon: BookOpen,
            title: ar ? "أكاديمية قرآن" : "Quran academy",
            desc: ar
              ? "جدول المعلّم، حضور الطلاب، والتقارير ورصيد الحصص."
              : "Teacher schedules, attendance, reports and lesson balances.",
          },
          {
            kind: "centre",
            Icon: School,
            title: ar ? "سنتر تعليمي" : "Learning centre",
            desc: ar
              ? "المجموعات، كشوف الحضور، والاشتراكات وإيصالات الدفع."
              : "Groups, attendance sheets, subscriptions and receipts.",
          },
        ].map(({ kind, Icon, title, desc }) => (
          <button key={kind} disabled={!!pending} onClick={() => enter(kind)}>
            <Icon size={27} />
            <strong>{title}</strong>
            <span>{desc}</span>
            <b>
              {pending === kind ? (
                <>
                  <LoaderCircle className="animate-spin" size={18} />
                  {ar ? "بنجهّز مساحة العمل…" : "Preparing workspace…"}
                </>
              ) : (
                <>
                  {ar ? "ادخل النظام" : "Open workspace"}
                  <Arrow size={18} />
                </>
              )}
            </b>
          </button>
        ))}
      </div>
      <div role="status">
        {pending &&
          (ar
            ? "أول دخول ممكن ياخد شوية وقت. الصفحة هتفتح تلقائيًا."
            : "The first visit can take a moment. Your dashboard will open automatically.")}
        {error && (
          <>
            {ar
              ? "تعذّر فتح التجربة. جرّب بعد شوية أو "
              : "Couldn’t open the workspace. Try again later or "}
            <a href="/contact?product=management">
              {ar ? "كلّمنا نوريهولك" : "ask us to show you"}
            </a>
          </>
        )}
      </div>
    </section>
  );
}
