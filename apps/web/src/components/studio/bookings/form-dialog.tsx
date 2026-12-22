"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import {
  typedSlug,
  useBookingFormDraft,
  type BookingFormDraft,
} from "@/components/courses/use-bookings";
import type { BookingForm, BookingFormInput } from "@/lib/api";
import { StudioButton } from "../button";
import {
  fieldClass,
  StudioField,
  StudioLines,
  StudioSwitch,
  textareaFieldClass,
} from "../courses/fields";
import { StudioDialog } from "../dialog";
import { StudioNote } from "../feedback";
import { useUnsavedDialog } from "../unsaved";

/** As the server allows: how many answers one question can offer, and how long each is. */
const MAX_CHOICES = 12;

type Switches =
  | "ask_course"
  | "ask_date"
  | "ask_email"
  | "ask_message"
  | "show_in_nav"
  | "show_on_home";

/**
 * A booking form: its name, what it asks the visitor, and where on the site it shows. Closing it with
 * something changed asks first.
 */
export function BookingFormDialog({
  form,
  preset,
  siteUrl,
  busy,
  error,
  onClose,
  onSave,
}: {
  /** Null for a new form. */
  form: BookingForm | null;
  preset: BookingFormInput | null;
  siteUrl: string | null;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (input: BookingFormInput) => void;
}) {
  const t = useTranslations("studio.bookings.editor");
  const tOld = useTranslations("bookings");
  const formId = useId();
  const {
    draft,
    patch,
    slugValid,
    ready: complete,
    dirty,
    input,
  } = useBookingFormDraft(form, preset);
  const unsaved = useUnsavedDialog(dirty && !busy, onClose);
  const ready = complete && !busy && (form === null || dirty);
  const optional = t("optional");

  const toggle = (key: Switches, label: string, hint?: string) => (
    <StudioSwitch
      checked={draft[key]}
      onChange={(on) => patch({ [key]: on } as Partial<BookingFormDraft>)}
      label={label}
      hint={hint}
    />
  );

  return (
    <StudioDialog
      open
      onClose={unsaved.close}
      size="lg"
      title={form ? tOld("editor.editTitle") : tOld("editor.newTitle")}
      footer={
        unsaved.asking ? (
          unsaved.actions
        ) : (
          <>
            <StudioButton kind="quiet" onClick={unsaved.close} disabled={busy}>
              {tOld("cancel")}
            </StudioButton>
            <StudioButton
              kind="primary"
              type="submit"
              form={formId}
              disabled={!ready}
              data-testid="save-booking-form"
            >
              {form ? tOld("editor.save") : tOld("editor.create")}
            </StudioButton>
          </>
        )
      }
    >
      <form
        id={formId}
        className="grid grid-cols-1 gap-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onSave(input());
        }}
      >
        {unsaved.note}
        {error !== null && <StudioNote tone="bad">{error}</StudioNote>}

        <div className="grid grid-cols-1 gap-5">
          <StudioField label={t("name")} hint={t("nameHint")}>
            {(field) => (
              <input
                {...field}
                autoFocus
                required
                dir="auto"
                maxLength={120}
                value={draft.title}
                placeholder={t("namePlaceholder")}
                onChange={(e) => patch({ title: e.target.value })}
                className={fieldClass}
              />
            )}
          </StudioField>
          <StudioField label={t("description")} optional={optional} hint={t("descriptionHint")}>
            {(field) => (
              <textarea
                {...field}
                rows={2}
                dir="auto"
                maxLength={2000}
                value={draft.description}
                onChange={(e) => patch({ description: e.target.value })}
                className={textareaFieldClass}
              />
            )}
          </StudioField>
        </div>

        <Section title={tOld("editor.questions")} hint={tOld("editor.alwaysAsked")}>
          <div className="divide-studio-rule border-studio-rule rounded-studio-control grid grid-cols-1 divide-y border px-4">
            {toggle("ask_course", t("askCourse"), t("askCourseHint"))}
            {toggle("ask_date", t("askDate"), t("askDateHint"))}
            {toggle("ask_email", tOld("editor.askEmail"), t("askEmailHint"))}
            {toggle("ask_message", t("askMessage"), t("askMessageHint"))}
          </div>
          <StudioField label={t("question")} optional={optional} hint={t("questionHint")}>
            {(field) => (
              <input
                {...field}
                dir="auto"
                maxLength={80}
                value={draft.choice_label}
                placeholder={tOld("editor.choiceLabelPlaceholder")}
                onChange={(e) => patch({ choice_label: e.target.value })}
                className={fieldClass}
              />
            )}
          </StudioField>
          <StudioLines
            label={t("choices")}
            items={draft.choices}
            onChange={(choices) => patch({ choices })}
            placeholder={tOld("editor.choicePlaceholder")}
            addLabel={tOld("editor.addChoice")}
            removeLabel={(n) => t("removeChoice", { n })}
            max={MAX_CHOICES}
            maxLabel={tOld("editor.maxChoices")}
          />
          {/* A question nobody can answer is not shown on the site: say so while it is being written. */}
          {draft.choice_label.trim() !== "" && draft.choices.every((c) => c.trim() === "") && (
            <StudioNote tone="info">{t("needsChoices")}</StudioNote>
          )}
        </Section>

        <Section title={tOld("editor.placement")}>
          <div className="divide-studio-rule border-studio-rule rounded-studio-control grid grid-cols-1 divide-y border px-4">
            <StudioSwitch
              checked={draft.live}
              onChange={(live) => patch({ live })}
              label={t("live")}
              hint={t("liveHint")}
            />
            {toggle("show_in_nav", t("inNav"))}
            {toggle("show_on_home", t("onHome"))}
          </div>
          <StudioField
            label={t("slug")}
            optional={form ? undefined : optional}
            hint={slugValid ? t(form ? "slugHint" : "slugHintNew") : undefined}
          >
            {(field) => (
              <input
                {...field}
                dir="ltr"
                maxLength={80}
                aria-invalid={!slugValid}
                value={draft.slug}
                // Left empty on a form that exists, its address stays what it was.
                placeholder={form ? form.slug : "consultation"}
                onChange={(e) => patch({ slug: typedSlug(e.target.value) })}
                className={fieldClass}
              />
            )}
          </StudioField>
          {!slugValid && <StudioNote tone="bad">{t("slugInvalid")}</StudioNote>}
          {siteUrl !== null && draft.slug !== "" && slugValid && (
            <p
              dir="ltr"
              className="text-studio-muted text-start text-[13px] [overflow-wrap:anywhere]"
            >
              {`${siteUrl.replace(/^https?:\/\//, "").replace(/\/+$/, "")}/book/${draft.slug}`}
            </p>
          )}
          {form !== null && draft.slug !== "" && draft.slug !== form.slug && (
            <StudioNote tone="wait">{t("slugWarning")}</StudioNote>
          )}
        </Section>

        <Section title={t("words")}>
          <StudioField label={t("submitLabel")} optional={optional} hint={t("submitLabelHint")}>
            {(field) => (
              <input
                {...field}
                dir="auto"
                maxLength={60}
                value={draft.submit_label}
                onChange={(e) => patch({ submit_label: e.target.value })}
                className={fieldClass}
              />
            )}
          </StudioField>
          <StudioField label={t("success")} optional={optional} hint={t("successHint")}>
            {(field) => (
              <textarea
                {...field}
                rows={2}
                dir="auto"
                maxLength={1000}
                value={draft.success_message}
                onChange={(e) => patch({ success_message: e.target.value })}
                className={textareaFieldClass}
              />
            )}
          </StudioField>
        </Section>
      </form>
    </StudioDialog>
  );
}

function Section({
  title,
  hint,
  children,
}: {
  title: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <section className="grid grid-cols-1 gap-4">
      <div>
        <h3 className="font-studio text-studio-ink text-base font-[650]">{title}</h3>
        {hint && <p className="text-studio-muted text-[13px] leading-[1.7]">{hint}</p>}
      </div>
      {children}
    </section>
  );
}
