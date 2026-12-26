"use client";

import { useTranslations } from "next-intl";
import { useCallback } from "react";
import { ApiError } from "@/lib/api";
import { deskErrorCode, type NumberStatus } from "@/lib/whatsapp-desks-api";
import { cn } from "@/lib/utils";

export const inputClass =
  "border-input bg-background focus:border-primary focus:ring-primary/20 w-full rounded-xl border px-3 py-2 text-sm outline-none transition-all focus:ring-2 disabled:opacity-50";

/**
 * A refusal in the reader's words: the API's code when this screen knows it, "the WhatsApp
 * service is not answering" for a gateway failure, and one plain line for anything else.
 */
export function useDeskError(): (err: unknown) => string {
  const t = useTranslations("whatsappDesks");
  return useCallback(
    (err: unknown) => {
      if (!(err instanceof ApiError)) return t("errors.generic");
      const code = deskErrorCode(err.body, err.message);
      if (t.has(`errors.${code}`)) return t(`errors.${code}`);
      return err.status === 502 || err.status === 503 ? t("errors.GATEWAY_UNAVAILABLE") : t("errors.generic");
    },
    [t],
  );
}

const STATUS_TONE: Record<NumberStatus, string> = {
  CONNECTED: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-400",
  QR: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  NEW: "bg-muted text-muted-foreground",
  DISCONNECTED: "bg-amber-500/10 text-amber-700 dark:text-amber-400",
  LOGGED_OUT: "bg-destructive/10 text-destructive",
};

/** Linked, waiting for its code, or dropped: a number's state in two words. */
export function StatusBadge({ status, className }: { status: NumberStatus; className?: string }) {
  const t = useTranslations("whatsappDesks");
  return (
    <span
      className={cn("inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium", STATUS_TONE[status], className)}
      data-status={status}
    >
      {t(`status.${status}`)}
    </span>
  );
}

/** "12 minutes", "3 hours", "2 days": how long somebody has waited. */
export function useSince(): (iso: string) => string {
  const t = useTranslations("whatsappDesks");
  return useCallback(
    (iso: string) => {
      const minutes = Math.max(1, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
      if (minutes >= 1440) return t("since.days", { n: Math.floor(minutes / 1440) });
      if (minutes >= 60) return t("since.hours", { n: Math.floor(minutes / 60) });
      return t("since.minutes", { n: minutes });
    },
    [t],
  );
}
