"use client";

import { ChevronDown, MessageCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, type ReactNode } from "react";
import { useLearnHref } from "@/components/learn/context";
import {
  LearnButton,
  LearnChoice,
  LearnContainer,
  LearnNote,
  LearnPageHeader,
  learnFieldClass,
} from "@/components/learn/new/ui";
import { useBooking, type BookingCourse } from "@/components/learn/use-booking";
import type { LearnBookingForm } from "@/lib/learn-api";
import { cn } from "@/lib/utils";

/**
 * A booking form in the new look: the questions this trainer asks, and beside them what happens
 * after it is sent. What is asked, checked and refused: ../use-booking.ts.
 */
export function LearnBookingPage({
  form,
  courses,
}: {
  form: LearnBookingForm;
  courses: BookingCourse[];
}) {
  const t = useTranslations("learn.booking");
  const booking = useBooking(form, courses);

  return (
    <>
      <LearnPageHeader
        title={form.title}
        hint={booking.done ? undefined : form.description || t("defaultIntro")}
      />
      <LearnContainer className="py-10 sm:py-14 lg:pb-20">
        {booking.done ? (
          <Sent form={form} onAgain={booking.again} />
        ) : (
          <div className="grid grid-cols-1 gap-x-16 gap-y-12 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <Form form={form} courses={courses} booking={booking} />
            <Next whatsapp={booking.whatsapp} />
          </div>
        )}
      </LearnContainer>
    </>
  );
}

type Booking = ReturnType<typeof useBooking>;

function Form({
  form,
  courses,
  booking,
}: {
  form: LearnBookingForm;
  courses: BookingCourse[];
  booking: Booking;
}) {
  const t = useTranslations("learn.booking");
  const id = useId();
  const node = useRef<HTMLFormElement>(null);
  const { values, set, today, busy, errors, submit } = booking;

  // A refused form can be longer than a phone's screen: go to the first thing to put right.
  useEffect(() => {
    if (Object.keys(errors).length === 0) return;
    const first = node.current?.querySelector<HTMLElement>("[aria-invalid=true], [data-invalid]");
    first?.focus();
  }, [errors]);

  const field = (name: keyof typeof errors) => ({
    id: `${id}-${name}`,
    "aria-invalid": errors[name] !== undefined,
    "aria-describedby": errors[name] !== undefined ? `${id}-${name}-error` : undefined,
    className: cn(learnFieldClass, errors[name] !== undefined && "border-learn-bad"),
  });
  const frame = (name: keyof typeof errors) => ({ id: `${id}-${name}`, error: errors[name] });

  return (
    <form
      ref={node}
      onSubmit={(e) => void submit(e)}
      noValidate
      className="relative min-w-0 space-y-6"
    >
      {/* The honeypot: off-screen, unlabelled for people, irresistible to form-filling bots. */}
      <div aria-hidden className="absolute -start-[9999px] h-px w-px overflow-hidden">
        <label>
          Website
          <input
            type="text"
            tabIndex={-1}
            autoComplete="off"
            value={values.honeypot}
            onChange={(e) => set.honeypot(e.target.value)}
          />
        </label>
      </div>

      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <Field {...frame("full_name")} label={t("name")}>
          <input
            {...field("full_name")}
            value={values.fullName}
            dir="auto"
            autoComplete="name"
            maxLength={120}
            onChange={(e) => set.fullName(e.target.value)}
            required
          />
        </Field>
        <Field {...frame("phone")} label={t("phone")} hint={t("phoneHint")}>
          <input
            {...field("phone")}
            type="tel"
            inputMode="tel"
            dir="ltr"
            value={values.phone}
            autoComplete="tel"
            maxLength={32}
            placeholder={t("phonePlaceholder")}
            onChange={(e) => set.phone(e.target.value)}
            required
          />
        </Field>
      </div>

      {form.ask_email && (
        <Field {...frame("email")} label={t("email")} optional>
          <input
            {...field("email")}
            type="email"
            dir="ltr"
            value={values.email}
            autoComplete="email"
            maxLength={255}
            onChange={(e) => set.email(e.target.value)}
          />
        </Field>
      )}

      {form.ask_course && courses.length > 0 && (
        <Field {...frame("course_id")} label={t("course")}>
          <span className="relative block">
            <select
              {...field("course_id")}
              className={cn(field("course_id").className, "appearance-none truncate pe-11")}
              value={values.courseId}
              onChange={(e) => set.courseId(e.target.value)}
            >
              <option value="">{t("courseUnsure")}</option>
              {courses.map((course) => (
                <option key={course.id} value={course.id}>
                  {course.title}
                </option>
              ))}
            </select>
            <ChevronDown
              className="pointer-events-none absolute end-4 top-1/2 size-4 -translate-y-1/2"
              aria-hidden
            />
          </span>
        </Field>
      )}

      {form.choices.length > 0 && (
        <fieldset
          tabIndex={-1}
          data-invalid={errors.choice !== undefined || undefined}
          aria-describedby={errors.choice !== undefined ? `${id}-choice-error` : undefined}
          className="outline-none"
        >
          <legend dir="auto" className="text-[0.9375rem] font-bold break-words">
            {form.choice_label || t("choice")}
          </legend>
          <div className="mt-2.5 flex flex-wrap gap-2.5">
            {form.choices.map((choice) => (
              <LearnChoice
                key={choice}
                on={values.choice === choice}
                onPick={() => set.choice(choice)}
              >
                <span dir="auto" className="break-words">
                  {choice}
                </span>
              </LearnChoice>
            ))}
          </div>
          <Problem id={`${id}-choice`}>{errors.choice}</Problem>
        </fieldset>
      )}

      {form.ask_date && (
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
          <Field {...frame("preferred_date")} label={t("date")} optional>
            <input
              {...field("preferred_date")}
              type="date"
              min={today}
              value={values.date}
              onChange={(e) => set.date(e.target.value)}
            />
          </Field>
          <Field {...frame("preferred_time")} label={t("time")} optional>
            <input
              {...field("preferred_time")}
              type="time"
              step={900}
              value={values.time}
              onChange={(e) => set.time(e.target.value)}
            />
          </Field>
        </div>
      )}

      {form.ask_message && (
        <Field {...frame("message")} label={t("message")} optional>
          <textarea
            {...field("message")}
            rows={4}
            dir="auto"
            maxLength={2000}
            className={cn(field("message").className, "h-auto min-h-32 py-3 leading-[1.85]")}
            value={values.message}
            onChange={(e) => set.message(e.target.value)}
          />
        </Field>
      )}

      {errors.form && <LearnNote tone="bad">{errors.form}</LearnNote>}

      <div>
        <LearnButton type="submit" loading={busy} className="w-full sm:w-auto sm:min-w-60">
          {busy ? t("sending") : <span dir="auto">{form.submit_label || t("submit")}</span>}
        </LearnButton>
        <p className="text-learn-muted mt-3 text-sm leading-relaxed">{t("privacy")}</p>
      </div>
    </form>
  );
}

function Field({
  id,
  label,
  hint,
  optional = false,
  error,
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  optional?: boolean;
  error?: string;
  children: ReactNode;
}) {
  const t = useTranslations("learn.booking");
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-2 block text-[0.9375rem] font-bold">
        {label}
        {optional && <span className="text-learn-muted font-normal"> {t("optional")}</span>}
      </label>
      {children}
      {hint && error === undefined && <p className="text-learn-muted mt-1.5 text-sm">{hint}</p>}
      <Problem id={id}>{error}</Problem>
    </div>
  );
}

function Problem({ id, children }: { id: string; children?: string }) {
  if (children === undefined) return null;
  return (
    <p id={`${id}-error`} role="alert" className="text-learn-bad mt-1.5 text-sm font-bold">
      {children}
    </p>
  );
}

/** What happens once it is sent, and the quicker way for whoever would rather just write. */
function Next({ whatsapp }: { whatsapp: string | null }) {
  const t = useTranslations("learn.booking");
  const tNew = useTranslations("learn.new.booking");
  // When they will hear back is the trainer's to promise, not this page's.
  const steps = [t("next.one"), tNew("two"), t("next.three")];
  return (
    <aside className="lg:sticky lg:top-26 lg:self-start">
      <h2 className="text-lg font-bold">{t("next.title")}</h2>
      <ol className="mt-3 space-y-3">
        {steps.map((step, i) => (
          <li key={step} className="flex gap-3 leading-relaxed">
            <span
              aria-hidden
              className="bg-learn-tint text-learn-accent font-learn flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-bold"
            >
              {i + 1}
            </span>
            <span className="min-w-0">{step}</span>
          </li>
        ))}
      </ol>
      {whatsapp && (
        <div className="border-learn-rule mt-7 border-t pt-6">
          <p className="mb-3 font-bold">{t("whatsappTitle")}</p>
          <LearnButton
            kind="outline"
            size="md"
            icon={MessageCircle}
            href={whatsapp}
            className="w-full"
          >
            {t("whatsappHint")}
          </LearnButton>
        </div>
      )}
    </aside>
  );
}

function Sent({ form, onAgain }: { form: LearnBookingForm; onAgain: () => void }) {
  const t = useTranslations("learn.booking");
  const href = useLearnHref();
  const title = useRef<HTMLHeadingElement>(null);

  // The form is gone from the page, and the keyboard's place with it: put it on the answer.
  useEffect(() => title.current?.focus({ preventScroll: true }), []);

  return (
    <div className="bg-learn-ok-tint rounded-learn mx-auto max-w-2xl px-6 py-12 text-center sm:px-12 sm:py-16">
      <h2
        ref={title}
        tabIndex={-1}
        className="text-learn-ok text-2xl leading-[1.45] font-bold outline-none sm:text-[2rem]"
      >
        {t("successTitle")}
      </h2>
      <p
        dir="auto"
        className="mx-auto mt-2 max-w-lg text-center leading-[1.85] break-words whitespace-pre-line sm:text-lg"
      >
        {form.success_message || t("successBody")}
      </p>
      <div className="mt-7 flex flex-col items-center justify-center gap-3 sm:flex-row">
        <LearnButton href={href()}>{t("backHome")}</LearnButton>
        <LearnButton kind="quiet" onClick={onAgain}>
          {t("another")}
        </LearnButton>
      </div>
    </div>
  );
}
