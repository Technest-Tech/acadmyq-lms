"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import type { NewCourse } from "@/components/courses/use-courses-list";
import { StudioButton } from "../button";
import { StudioDialog } from "../dialog";
import { StudioNote } from "../feedback";
import { fieldClass, StudioField, textareaFieldClass } from "./fields";
import { PriceInput } from "./price-field";

/**
 * A new course: its name, and if they like, a description and a price. The cover, the lessons and
 * the rest belong to the editor, which opens as soon as this is saved.
 */
export function CreateCourseDialog({
  busy,
  currency,
  error,
  onClose,
  onCreate,
}: {
  busy: boolean;
  /** `null` until the server has said which currency this account sells in. */
  currency: string | null;
  error: string | null;
  onClose: () => void;
  onCreate: (input: NewCourse) => void;
}) {
  const t = useTranslations("courses");
  const tStudio = useTranslations("studio.courses");
  const formId = useId();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priceMinor, setPriceMinor] = useState(0);

  return (
    <StudioDialog
      open
      onClose={onClose}
      title={t("new")}
      description={tStudio("createHint")}
      footer={
        <>
          <StudioButton kind="quiet" onClick={onClose} disabled={busy}>
            {t("form.cancel")}
          </StudioButton>
          <StudioButton kind="primary" type="submit" form={formId} disabled={busy || title.trim() === ""} data-testid="create-course">
            {t("form.create")}
          </StudioButton>
        </>
      }
    >
      <form
        id={formId}
        className="grid grid-cols-1 gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (busy || title.trim() === "") return;
          onCreate({ title, subtitle: "", description, price_minor: priceMinor, cover_media_asset_id: null });
        }}
      >
        {error !== null && <StudioNote tone="bad">{error}</StudioNote>}
        <StudioField label={tStudio("name")}>
          {(field) => (
            <input
              {...field}
              autoFocus
              required
              maxLength={255}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("form.titlePlaceholder")}
              className={fieldClass}
            />
          )}
        </StudioField>
        <StudioField label={tStudio("description")} optional={t("form.optional")}>
          {(field) => (
            <textarea
              {...field}
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={t("form.descriptionPlaceholder")}
              className={textareaFieldClass}
            />
          )}
        </StudioField>
        {currency !== null && <PriceInput defaultMinor={0} currency={currency} onChange={setPriceMinor} />}
      </form>
    </StudioDialog>
  );
}
