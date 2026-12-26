"use client";

import { Loader2, Undo2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { PAY_INPUT, PAY_LABEL } from "@/components/invoices/payment-fields";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { ApiError, undoBillPayment } from "@/lib/api";
import { formatMoney } from "@/lib/money";

/**
 * "Take back the payment" on a bill marked paid by mistake (POST /api/invoices/{id}/undo-payment).
 * Offered only where the server says so (`can_undo_payment`): recorded by hand, no receipt, not a
 * card payment. Everything recorded on the bill goes, so it owes its whole total again; why is asked
 * and kept in the log.
 */
export function UndoPaymentModal({
  open,
  invoiceId,
  payerName,
  paidMinor,
  currency,
  onClose,
  onDone,
}: {
  open: boolean;
  invoiceId: string;
  payerName: string;
  paidMinor: number;
  currency: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations("invoices.undo");
  const locale = useLocale();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setReason("");
    setError(null);
  }, [open, invoiceId]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (reason.trim().length < 2 || busy) return;
    setBusy(true);
    setError(null);
    try {
      await undoBillPayment(invoiceId, reason.trim());
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!busy) onClose();
      }}
      title={t("title")}
      description={payerName}
      size="sm"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            {t("cancel")}
          </Button>
          <Button type="submit" form="undo-payment-form" variant="destructive" disabled={busy || reason.trim().length < 2} data-testid="undo-payment-confirm">
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Undo2 className="size-4" aria-hidden />}
            {t("confirm")}
          </Button>
        </>
      }
    >
      <form id="undo-payment-form" onSubmit={(e) => void submit(e)} className="space-y-4" data-testid="undo-payment">
        <p className="text-sm">{t("body", { amount: formatMoney({ amount: paidMinor, currency }, locale) })}</p>
        <div>
          <label htmlFor="undo-reason" className={PAY_LABEL}>
            {t("reason")}
          </label>
          <input
            id="undo-reason"
            type="text"
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            disabled={busy}
            placeholder={t("reasonPlaceholder")}
            className={PAY_INPUT}
          />
        </div>
        {error && <AlertBanner variant="error" message={error} onDismiss={() => setError(null)} />}
      </form>
    </Modal>
  );
}
