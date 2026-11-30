"use client";

import { Check, Copy } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import type { PayoutMethod } from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * A one-tap copy inside a clickable row: it stops the click from opening the row, and says
 * "copied" for a moment so nobody pastes twice wondering if it worked.
 */
export function CopyValueButton({ value, label, copiedLabel }: { value: string; label: string; copiedLabel: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        void navigator.clipboard
          ?.writeText(value)
          .then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          })
          .catch(() => {});
      }}
      title={copied ? copiedLabel : label}
      aria-label={copied ? copiedLabel : label}
      data-testid="copy-payout"
      className="text-muted-foreground hover:bg-muted hover:text-foreground inline-flex size-7 shrink-0 items-center justify-center rounded-lg transition-colors"
    >
      {copied ? <Check className="size-3.5 text-emerald-600" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
    </button>
  );
}

/**
 * Where someone's pay is sent — the InstaPay address or wallet number, what kind it is, and a copy
 * button — read beside the amount on payday (teachers list, salaries page, team salaries).
 */
export function PayoutHandle({
  method,
  handle,
  className,
}: {
  method: PayoutMethod | null | undefined;
  handle: string | null | undefined;
  className?: string;
}) {
  const t = useTranslations("teachers");
  if (!handle) return <span className="text-muted-foreground/40">—</span>;
  return (
    <div className={cn("flex min-w-0 items-center gap-1.5", className)} data-testid="payout-handle">
      <div className="min-w-0">
        <div dir="ltr" className="truncate text-sm tabular-nums" title={handle}>
          {handle}
        </div>
        <div className="text-muted-foreground text-[11px]">
          {t(method === "WALLET" ? "form.payoutWallet" : "form.payoutInstapay")}
        </div>
      </div>
      <CopyValueButton value={handle} label={t("copyPayout")} copiedLabel={t("payoutCopied")} />
    </div>
  );
}
