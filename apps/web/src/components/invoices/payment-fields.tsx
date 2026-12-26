"use client";

import { Banknote, FileImage, Landmark, Pencil, Wallet, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useState } from "react";
import type { HandPayment, HandPaymentMethod } from "@/lib/api";
import { cn } from "@/lib/utils";

const METHODS: ReadonlyArray<{ value: HandPaymentMethod; label: string; icon: typeof Banknote }> = [
  { value: "CASH", label: "methodCash", icon: Banknote },
  { value: "BANK_TRANSFER", label: "methodBankTransfer", icon: Landmark },
  { value: "OTHER", label: "methodOther", icon: Wallet },
];

export const PAY_INPUT =
  "border-input bg-background placeholder:text-muted-foreground focus:border-primary focus:ring-primary/15 h-10 w-full rounded-lg border px-3 text-sm outline-none transition-colors focus:ring-3 disabled:opacity-50";
export const PAY_LABEL = "mb-1.5 block text-sm font-medium";

/** How money recorded by hand came in: the state behind {@link PaymentFields}. */
export function useHandPayment() {
  const [method, setMethod] = useState<HandPaymentMethod>("CASH");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [proof, setProof] = useState<File | null>(null);
  const reset = useCallback(() => {
    setMethod("CASH");
    setReference("");
    setNote("");
    setProof(null);
  }, []);
  const value: HandPayment = { method, reference, note, proof };
  return { value, method, setMethod, reference, setReference, note, setNote, proof, setProof, reset };
}

/**
 * The method, the transfer's number and its picture, and a note on request: the same few fields
 * whether one bill is being paid or a whole family's packages. The method is one tap, not a list.
 */
export function PaymentFields({
  state,
  disabled,
  idPrefix,
}: {
  state: ReturnType<typeof useHandPayment>;
  disabled: boolean;
  idPrefix: string;
}) {
  const t = useTranslations("invoices");
  const [noteOpen, setNoteOpen] = useState(false);
  const optional = <span className="text-muted-foreground font-normal">({t("optional")})</span>;

  return (
    <div className="space-y-4">
      <fieldset disabled={disabled}>
        <legend className={PAY_LABEL}>{t("paymentMethod")}</legend>
        <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t("paymentMethod")}>
          {METHODS.map(({ value, label, icon: Icon }) => {
            const on = state.method === value;
            return (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={on}
                onClick={() => state.setMethod(value)}
                data-testid={`pay-method-${value}`}
                className={cn(
                  "flex min-h-10 items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-xs font-semibold transition-colors",
                  on ? "border-primary bg-primary/10 text-primary" : "border-input hover:bg-muted/60 text-foreground/80",
                )}
              >
                <Icon className="size-4 shrink-0" aria-hidden />
                {t(label)}
              </button>
            );
          })}
        </div>
      </fieldset>

      <div>
        <label htmlFor={`${idPrefix}-reference`} className={PAY_LABEL}>
          {t("paymentReference")} {optional}
        </label>
        <input
          id={`${idPrefix}-reference`}
          type="text"
          maxLength={255}
          value={state.reference}
          onChange={(e) => state.setReference(e.target.value)}
          disabled={disabled}
          className={PAY_INPUT}
          placeholder={t("paymentReferencePlaceholder")}
        />
      </div>

      <div>
        <span id={`${idPrefix}-proof-label`} className={PAY_LABEL}>
          {t("paymentProof")} {optional}
        </span>
        <div className="flex items-center gap-2">
          <label
            htmlFor={`${idPrefix}-proof`}
            className={cn(
              "border-input hover:bg-muted/60 flex min-h-10 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-lg border border-dashed px-3 py-2 text-sm transition-colors",
              state.proof && "border-emerald-500/50 bg-emerald-500/[0.06] border-solid",
              disabled && "pointer-events-none opacity-50",
            )}
          >
            <FileImage className={cn("size-4 shrink-0", state.proof ? "text-emerald-600" : "text-muted-foreground")} aria-hidden />
            <span className={cn("min-w-0 truncate", !state.proof && "text-muted-foreground")}>{state.proof?.name ?? t("paymentProofPick")}</span>
          </label>
          <input
            // A new input after the picture is taken off: the same file can then be chosen again.
            key={state.proof === null ? "none" : "picked"}
            id={`${idPrefix}-proof`}
            type="file"
            aria-labelledby={`${idPrefix}-proof-label`}
            accept="image/jpeg,image/png,image/webp"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) state.setProof(file);
            }}
            disabled={disabled}
            className="sr-only"
          />
          {state.proof && (
            <button
              type="button"
              onClick={() => state.setProof(null)}
              disabled={disabled}
              aria-label={t("paymentProofRemove")}
              title={t("paymentProofRemove")}
              className="border-input text-muted-foreground hover:text-foreground hover:bg-muted/60 flex size-10 shrink-0 items-center justify-center rounded-lg border"
            >
              <X className="size-4" aria-hidden />
            </button>
          )}
        </div>
      </div>

      {noteOpen || state.note !== "" ? (
        <div>
          <label htmlFor={`${idPrefix}-note`} className={PAY_LABEL}>
            {t("paymentNote")}
          </label>
          <textarea
            id={`${idPrefix}-note`}
            rows={2}
            maxLength={1000}
            value={state.note}
            onChange={(e) => state.setNote(e.target.value)}
            disabled={disabled}
            className={cn(PAY_INPUT, "h-auto py-2")}
          />
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setNoteOpen(true)}
          disabled={disabled}
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-xs font-medium"
        >
          <Pencil className="size-3.5" aria-hidden />
          {t("paymentNoteAdd")}
        </button>
      )}
    </div>
  );
}
