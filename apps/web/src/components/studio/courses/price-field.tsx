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
 * What a course or a book costs, as one number: zero, or nothing, is free (or, for a price that may
 * be left out, none: `optional`). Reports integer minor units. Fills
 * itself once from `defaultMinor`; give it a new `key` after it was read again.
 */
export function PriceInput({
  defaultMinor,
  currency,
  onChange,
  disabled = false,
  hint,
  label,
  optional,
}: {
  defaultMinor: number;
  currency: string;
  onChange: (minor: number) => void;
  disabled?: boolean;
  /** Said under the field; the course's own line when left out. */
  hint?: string;
  /** The field's name; "Price (Egyptian Pound)" when left out. */
  label?: string;
  /** The word beside the name of a price that may stay empty. */
  optional?: string;
}) {
  const t = useTranslations("studio.courses.price");
  const locale = useLocale();
  const [text, setText] = useState(optional !== undefined && defaultMinor === 0 ? "" : String(defaultMinor / 100));

  return (
    <StudioField
      label={label ?? t("label", { currency: currencyName(currency, locale) })}
      optional={optional}
      hint={hint ?? t("hint")}
    >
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

/**
 * The price before the discount, crossed out on the site beside the price. The site leaves it out
 * while it is not above the price, so the line under it says so instead of letting it vanish.
 */
export function PriceBeforeInput({
  defaultMinor,
  priceMinor,
  currency,
  onChange,
  disabled,
}: {
  defaultMinor: number;
  priceMinor: number;
  currency: string;
  onChange: (minor: number | null) => void;
  disabled?: boolean;
}) {
  const t = useTranslations("studio.courses.price");
  const tCourses = useTranslations("courses");
  const locale = useLocale();
  const [minor, setMinor] = useState(defaultMinor);

  return (
    <PriceInput
      defaultMinor={defaultMinor}
      currency={currency}
      disabled={disabled}
      label={t("beforeLabel", { currency: currencyName(currency, locale) })}
      optional={tCourses("form.optional")}
      hint={t(minor > 0 && minor <= priceMinor ? "beforeTooLow" : "beforeHint")}
      onChange={(next) => {
        setMinor(next);
        onChange(next > 0 ? next : null);
      }}
    />
  );
}
