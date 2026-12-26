"use client";

import { Loader2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { CollectModal } from "@/components/accounting/collect-modal";
import { BillTwinsNotice, useBillTwins } from "@/components/invoices/bill-twins";
import { PAY_INPUT, PAY_LABEL, PaymentFields, useHandPayment } from "@/components/invoices/payment-fields";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { ApiError, recordBillPayment } from "@/lib/api";
import { useCapability } from "@/lib/capabilities";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

export interface MarkPaidModalProps {
  open: boolean;
  invoiceId: string;
  totalMinor: number;
  /** What was paid on it before (a part payment). */
  paidMinor?: number;
  /** Whose bill it is, under the title. */
  payerName?: string;
  currency: string;
  onClose: () => void;
  onSuccess: () => void;
}

/**
 * "Mark paid" on an invoice. An academy on receipts (`accounting`, docs/groups/01-ACCOUNTING.md)
 * collects through the Collect screen — a numbered receipt, this invoice's charges ticked — and
 * every other academy keeps the classic form below.
 */
export function MarkPaidModal(props: MarkPaidModalProps) {
  const accounting = useCapability("accounting");
  return accounting ? <CollectForInvoice {...props} /> : <ClassicMarkPaidModal {...props} />;
}

function CollectForInvoice({ open, invoiceId, onClose, onSuccess }: MarkPaidModalProps) {
  // Stable while open: the Collect screen reloads the account whenever its target changes.
  const target = useMemo(() => (open ? { invoice_id: invoiceId } : null), [open, invoiceId]);
  const [recorded, setRecorded] = useState(false);

  return (
    <CollectModal
      open={open}
      target={target}
      onRecorded={() => setRecorded(true)}
      onClose={() => {
        // The parent closes + refreshes on success; it waits until the receipt has been seen.
        if (recorded) {
          setRecorded(false);
          onSuccess();
        } else {
          onClose();
        }
      }}
    />
  );
}

/**
 * Records money that came in outside the system (POST /api/invoices/{id}/mark-paid). Families almost
 * always pay the whole amount at once (Ahmed 2026-12-26), so the full amount is what this records and
 * no amount is asked; "part of the amount" opens the field. A part adds to what was paid before, and
 * can never be more than what is left.
 */
function ClassicMarkPaidModal({ open, invoiceId, totalMinor, paidMinor = 0, payerName, currency, onClose, onSuccess }: MarkPaidModalProps) {
  const t = useTranslations("invoices");
  const locale = useLocale();
  const payment = useHandPayment();
  const twins = useBillTwins([invoiceId], open);

  const [part, setPart] = useState(false);
  const [amountInput, setAmountInput] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const money = (amount: number) => formatMoney({ amount, currency }, locale);
  const left = Math.max(0, totalMinor - paidMinor);
  const typed = Number.parseFloat(amountInput);
  const typedMinor = Number.isFinite(typed) ? Math.round(typed * 100) : null;
  const tooMuch = part && typedMinor !== null && typedMinor > left;
  const receiving = part ? typedMinor : left;
  const valid = receiving !== null && receiving > 0 && !tooMuch;
  const { reset } = payment;

  // A fresh form each time it opens: last time's transfer picture must not go on this bill.
  useEffect(() => {
    if (!open) return;
    reset();
    setPart(false);
    setAmountInput("");
    setError(null);
  }, [open, invoiceId, reset]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid || twins.blocked || submitting) return;
    setError(null);
    setSubmitting(true);
    try {
      await recordBillPayment(invoiceId, payment.value, {
        receivedMinor: part && receiving !== null ? receiving : undefined,
        seenPaidMinor: paidMinor,
      });
      onSuccess();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  function handleClose() {
    if (!submitting) onClose();
  }

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={t("markPaidTitle")}
      description={payerName}
      size="sm"
      footer={
        <>
          <Button type="button" variant="outline" onClick={handleClose} disabled={submitting}>
            {t("cancel")}
          </Button>
          <Button type="submit" form="mark-paid-form" disabled={submitting || !valid || twins.blocked} data-testid="mark-paid-confirm">
            {submitting && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
            {submitting ? t("saving") : valid && receiving !== null ? t("confirmAmount", { amount: money(receiving) }) : t("confirmMarkPaid")}
          </Button>
        </>
      }
    >
      <form id="mark-paid-form" onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
        <BillTwinsNotice state={twins} onLinked={onSuccess} disabled={submitting} />

        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.07] p-3">
          {part ? (
            <>
              <label htmlFor="mp-amount" className={PAY_LABEL}>
                {t("amountReceivedNow")}
              </label>
              <input
                id="mp-amount"
                type="number"
                inputMode="decimal"
                min={0.01}
                step={0.01}
                autoFocus
                value={amountInput}
                onChange={(e) => setAmountInput(e.target.value)}
                disabled={submitting}
                className={cn(PAY_INPUT, "text-base font-semibold", tooMuch && "border-destructive")}
                aria-invalid={tooMuch || undefined}
                aria-describedby="mp-amount-note"
              />
              <p id="mp-amount-note" className={cn("mt-1.5 text-xs", tooMuch ? "text-destructive font-medium" : "text-muted-foreground")} data-testid="mark-paid-note">
                {tooMuch
                  ? t("amountTooMuch", { amount: money(left) })
                  : typedMinor !== null && typedMinor > 0
                    ? typedMinor === left
                      ? t("amountCompletes")
                      : t("amountLeaves", { amount: money(left - typedMinor) })
                    : t("amountLeft", { amount: money(left) })}
              </p>
            </>
          ) : (
            <>
              <p className="text-muted-foreground text-xs font-medium">{t(paidMinor > 0 ? "amountRest" : "amountFull")}</p>
              <p className="mt-0.5 text-2xl leading-tight font-bold break-words text-emerald-700 tabular-nums dark:text-emerald-300" data-testid="mark-paid-amount">
                {money(left)}
              </p>
            </>
          )}
          {paidMinor > 0 && (
            <p className="text-muted-foreground mt-1.5 text-xs tabular-nums" data-testid="mark-paid-before">
              {t("amountBefore", { paid: money(paidMinor), total: money(totalMinor) })}
            </p>
          )}
          <button
            type="button"
            onClick={() => {
              setPart((v) => !v);
              setAmountInput("");
            }}
            disabled={submitting}
            className="text-primary mt-2 text-xs font-semibold underline-offset-2 hover:underline"
            data-testid="mark-paid-part"
          >
            {t(part ? "payAll" : "payPart")}
          </button>
        </div>

        <PaymentFields state={payment} disabled={submitting} idPrefix="mp" />

        {error && <AlertBanner variant="error" message={error} onDismiss={() => setError(null)} />}
      </form>
    </Modal>
  );
}
