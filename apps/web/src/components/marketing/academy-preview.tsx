"use client";

import { useState } from "react";
import {
  BookOpen,
  School,
  ArrowLeft,
  ArrowRight,
  LoaderCircle,
} from "lucide-react";
import { apiFetch } from "@/lib/api";

export function AcademyPreview({
  ar,
  tour = false,
}: {
  ar: boolean;
  tour?: boolean;
}) {
  const [pending, setPending] = useState("");
  const [error, setError] = useState(false);
  const Arrow = ar ? ArrowLeft : ArrowRight;
  async function enter(kind: string) {
    if (pending) return;
    setPending(kind);
    setError(false);
    try {
      await apiFetch("/api/public/showcase", {
        method: "POST",
        body: JSON.stringify({ kind }),
      });
      window.location.assign("/dashboard");
    } catch {
      setError(true);
      setPending("");
    }
  }
  return (
    <section id={tour ? "tour" : "explore"} className="aq-frame aq-launch">
      <h2>{ar ? "اختار نوع أكاديميتك" : "Choose your academy type"}</h2>
      <p>
        {ar
          ? "هتدخل بصلاحيات المدير من غير تسجيل. استخدم بيانات وهمية فقط، والتجربة منفصلة عن حسابك."
          : "Explore the workspace as an owner without signing up. Only use fictional information in this separate workspace."}
      </p>
      <div className="aq-doors">
        {[
          {
            kind: "quran",
            Icon: BookOpen,
            title: ar ? "أكاديمية قرآن" : "Quran academy",
            desc: ar
              ? "تابع جدول المعلّم، وسجّل حضور طالب، وراجع تقريره ورصيد حصصه."
              : "Open a teacher’s schedule, record attendance and check a student’s report and lesson balance.",
          },
          {
            kind: "centre",
            Icon: School,
            title: ar ? "سنتر تعليمي" : "Learning centre",
            desc: ar
              ? "افتح مجموعة، وراجع كشف الحضور، وتابع اشتراكات الطلاب وإيصالات الدفع."
              : "Open a group, review its attendance sheet, and track subscriptions and receipts.",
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
            <a href="/contact">
              {ar ? "احجز شرح معانا" : "book a walkthrough"}
            </a>
          </>
        )}
      </div>
    </section>
  );
}
