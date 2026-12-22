"use client";

import { useTranslations } from "next-intl";
import { useCallback } from "react";
import { ApiError } from "@/lib/api";

/** Why a booking form was refused, in this workspace's own language. */
export function useExplainForm(): (error: unknown) => string {
  const t = useTranslations("studio.bookings.editor");
  const tOld = useTranslations("bookings.alerts");
  return useCallback(
    (error) => {
      const errors =
        error instanceof ApiError
          ? ((error.body as { errors?: Record<string, unknown> } | undefined)?.errors ?? {})
          : {};
      // The page has already checked its letters: what is left is that another form has it.
      if ("slug" in errors) return t("slugTaken");
      if (Object.keys(errors).some((key) => key.startsWith("choices."))) return t("choiceTooLong");
      return tOld("failed");
    },
    [t, tOld],
  );
}
