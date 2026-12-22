"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent } from "react";
import { useLearn } from "@/components/learn/context";
import { whatsappHref } from "@/components/learn/site-chrome";
import {
  isSiteLapsed,
  LearnApiError,
  learnSubmitBooking,
  type LearnBookingForm,
} from "@/lib/learn-api";

export interface BookingCourse {
  id: string;
  title: string;
  slug: string;
}

type Errors = Partial<
  Record<
    | "full_name"
    | "phone"
    | "email"
    | "course_id"
    | "choice"
    | "preferred_date"
    | "preferred_time"
    | "message"
    | "form",
    string
  >
>;

/**
 * The visitor's half of a booking form (docs/lms/13), for both looks: what is asked, what must be
 * there before anything is sent, and each refusal in the visitor's own words.
 */
export function useBooking(form: LearnBookingForm, courses: BookingCourse[]) {
  const t = useTranslations("learn.booking");
  const tLearn = useTranslations("learn");
  const { academy, site, siteName, learner } = useLearn();

  const [fullName, setFullName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [courseId, setCourseId] = useState("");
  const [choice, setChoice] = useState("");
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [message, setMessage] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [done, setDone] = useState(false);

  // A signed-in learner never retypes what the site already knows — but never overwrite typing.
  useEffect(() => {
    if (!learner) return;
    setFullName((v) => v || learner.full_name);
    setPhone((v) => v || (learner.phone ?? ""));
    setEmail((v) => v || learner.email);
  }, [learner]);

  // "Book this course" on a course page links here with ?course=<slug>. Read off the location
  // rather than useSearchParams, so the page needs no Suspense boundary (same as the player).
  useEffect(() => {
    if (!form.ask_course) return;
    const wanted = new URLSearchParams(window.location.search).get("course");
    const match = wanted ? courses.find((c) => c.slug === wanted) : undefined;
    if (match) setCourseId(match.id);
  }, [form.ask_course, courses]);

  const today = localToday();

  async function submit(e: FormEvent) {
    e.preventDefault();
    const local: Errors = {};
    if (fullName.trim().length < 2) local.full_name = t("errors.name");
    if (phone.replace(/\D/g, "").length < 6) local.phone = t("errors.phone");
    if (form.choices.length > 0 && !choice) local.choice = t("errors.choice");
    if (Object.keys(local).length > 0) {
      setErrors(local);
      return;
    }

    setBusy(true);
    setErrors({});
    try {
      await learnSubmitBooking(academy, form.slug, {
        full_name: fullName.trim(),
        phone: phone.trim(),
        email: form.ask_email ? email.trim() || null : null,
        course_id: form.ask_course ? courseId || null : null,
        choice: form.choices.length > 0 ? choice : null,
        preferred_date: form.ask_date ? date || null : null,
        preferred_time: form.ask_date ? time || null : null,
        message: form.ask_message ? message.trim() || null : null,
        website: honeypot,
      });
      setDone(true);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (err) {
      // The trainer's plan lapsed: the site takes no bookings, and says so in the site's words.
      setErrors(isSiteLapsed(err) ? { form: tLearn("errors.siteLapsed") } : mapErrors(err, t));
    } finally {
      setBusy(false);
    }
  }

  /** Another request from the same person: their details stay, what it was about does not. */
  const again = () => {
    setDone(false);
    setMessage("");
    setDate("");
    setTime("");
  };

  return {
    values: { fullName, phone, email, courseId, choice, date, time, message, honeypot },
    set: {
      fullName: setFullName,
      phone: setPhone,
      email: setEmail,
      courseId: setCourseId,
      choice: setChoice,
      date: setDate,
      time: setTime,
      message: setMessage,
      honeypot: setHoneypot,
    },
    today,
    busy,
    errors,
    done,
    submit,
    again,
    whatsapp: site.contact.whatsapp
      ? whatsappHref(
          site.contact.whatsapp,
          t("whatsappPrefill", { form: form.title, name: siteName }),
        )
      : null,
  };
}

/** Today as YYYY-MM-DD in the VISITOR's own zone — what the date picker's `min` must mean. */
function localToday(): string {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The API's verdict, in the visitor's language: per field for a 422, a sentence otherwise. */
function mapErrors(err: unknown, t: ReturnType<typeof useTranslations>): Errors {
  if (err instanceof LearnApiError) {
    if (err.status === 429) return { form: t("errors.rate") };
    if (err.status === 404) return { form: t("errors.gone") };
    if (err.status === 422) {
      const fields = (err.body as { errors?: Record<string, unknown> } | undefined)?.errors ?? {};
      const out: Errors = {};
      if ("full_name" in fields) out.full_name = t("errors.name");
      if ("phone" in fields) out.phone = t("errors.phone");
      if ("email" in fields) out.email = t("errors.email");
      if ("course_id" in fields) out.course_id = t("errors.course");
      if ("choice" in fields) out.choice = t("errors.choice");
      if ("preferred_date" in fields) out.preferred_date = t("errors.date");
      if ("preferred_time" in fields) out.preferred_time = t("errors.time");
      if ("message" in fields) out.message = t("errors.message");
      return Object.keys(out).length > 0 ? out : { form: t("errors.generic") };
    }
  }
  return { form: t("errors.generic") };
}
