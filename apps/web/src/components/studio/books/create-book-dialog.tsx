"use client";

import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { StudioButton } from "../button";
import { fieldClass, StudioField } from "../courses/fields";
import { PriceInput } from "../courses/price-field";
import { StudioDialog } from "../dialog";
import { StudioNote } from "../feedback";
import { useUnsavedDialog } from "../unsaved";

/** A new book: its name and its price. The files, the cover and the description come next, on its own page. */
export function CreateBookDialog({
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
  onCreate: (input: { title: string; price_minor: number }) => void;
}) {
  const t = useTranslations("studio.books");
  const tForm = useTranslations("books.form");
  const formId = useId();
  const [title, setTitle] = useState("");
  const [priceMinor, setPriceMinor] = useState(0);
  const unsaved = useUnsavedDialog(title.trim() !== "" || priceMinor > 0, onClose);
  const ready = !busy && title.trim() !== "";

  return (
    <StudioDialog
      open
      onClose={unsaved.close}
      title={tForm("newTitle")}
      description={t("createHint")}
      footer={
        unsaved.asking ? (
          unsaved.actions
        ) : (
          <>
            <StudioButton kind="quiet" onClick={unsaved.close} disabled={busy}>
              {tForm("cancel")}
            </StudioButton>
            <StudioButton
              kind="primary"
              type="submit"
              form={formId}
              disabled={!ready}
              data-testid="create-book"
            >
              {tForm("create")}
            </StudioButton>
          </>
        )
      }
    >
      <form
        id={formId}
        className="grid grid-cols-1 gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onCreate({ title, price_minor: priceMinor });
        }}
      >
        {unsaved.note}
        {error !== null && <StudioNote tone="bad">{error}</StudioNote>}
        <StudioField label={t("name")}>
          {(field) => (
            <input
              {...field}
              autoFocus
              required
              maxLength={255}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={tForm("titlePlaceholder")}
              className={fieldClass}
            />
          )}
        </StudioField>
        {currency !== null && (
          <PriceInput
            defaultMinor={0}
            currency={currency}
            hint={t("priceHint")}
            onChange={setPriceMinor}
          />
        )}
      </form>
    </StudioDialog>
  );
}
