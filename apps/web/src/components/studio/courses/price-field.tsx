"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { priceToMinor } from "@/components/courses/form-bits";
import { fieldClass, StudioField } from "./fields";

/** The currency by its name ("Egyptian Pound"), or its code where the browser has no name for it. */
export function currencyName(currency: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "currency" }).of(currency) ?? currency;
  } catch {
    return currency;
  }
}

/**
 * What a course or a book costs, as one number: zero, or nothing, is free. Reports integer minor units. Fills
 * itself once from `defaultMinor`; give it a new `key` after it was read again.
 */
export function PriceInput({
  defaultMinor,
  currency,
  onChange,
  disabled = false,
  hint,
}: {
  defaultMinor: number;
  currency: string;
  onChange: (minor: number) => void;
  disabled?: boolean;
  /** Said under the field; the course's own line when left out. */
  hint?: string;
}) {
  const t = useTranslations("studio.courses.price");
  const locale = useLocale();
  const [text, setText] = useState(String(defaultMinor / 100));

  return (
    <StudioField label={t("label", { currency: currencyName(currency, locale) })} hint={hint ?? t("hint")}>
      {(field) => (
        <input
          {...field}
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          value={text}
          disabled={disabled}
          // The wheel over a focused number field changes it: a price must only change when typed.
          onWheel={(e) => e.currentTarget.blur()}
          onChange={(e) => {
            setText(e.target.value);
            onChange(priceToMinor(e.target.value));
          }}
          className={fieldClass}
        />
      )}
    </StudioField>
  );
}
