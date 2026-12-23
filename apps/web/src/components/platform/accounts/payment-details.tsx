"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useToast } from "@/components/ui/toast";
import { deleteFinancePayment } from "@/lib/api";
import { PfFormDialog } from "../form-dialog";
import { apart, longDay, moneyText } from "../format";
import { PfDetail, PfDialog } from "../parts";
import type { FinanceLedgerRow } from "../types";

/** One payment, looked at: what it was for and how it came, the way to its client, and taking it back if it was a mistake. */
export function PaymentDetails({
  payment,
  name,
  href,
  onClose,
  onDeleted,
}: {
  payment: FinanceLedgerRow;
  name: string;
  /** The payer's account, when this is not opened from it. */
  href?: string;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const t = useTranslations("platform.accounts");
  const tMoney = useTranslations("platform.file.money");
  const tFile = useTranslations("platform.file");
  const tForm = useTranslations("platform.form");
  const tMethod = useTranslations("finance.method");
  const tService = useTranslations("finance.service");
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const [deleting, setDeleting] = useState(false);
  const amount = moneyText([{ currency: payment.currency, minor: payment.amount_minor }], locale);

  if (deleting) {
    return (
      <PfFormDialog
        title={t("deletePayment")}
        explain={
          <>
            <b>{[apart(name), amount, longDay(payment.paid_on, locale)].join(" · ")}</b>
            <br />
            {t("deletePaymentExplain")}
          </>
        }
        submit={t("deletePayment")}
        danger
        onSubmit={async () => {
          await deleteFinancePayment(payment.id);
          toast.success(t("paymentDeleted"));
          onDeleted();
        }}
        onClose={onClose}
        data-testid="payment-delete"
      />
    );
  }

  return (
    <PfDialog title={tMoney("paymentTitle")} onClose={onClose} data-testid="payment-details">
      <div className="pf-fields">
        <div className="pf-explain">
          <PfDetail label={tMoney("client")}>{name}</PfDetail>
          <PfDetail label={tMoney("amount")}>{amount}</PfDetail>
          <PfDetail label={tMoney("method")}>{tMethod(payment.method)}</PfDetail>
          <PfDetail label={tMoney("date")}>{longDay(payment.paid_on, locale)}</PfDetail>
          <PfDetail label={tMoney("reference")}>{payment.reference || "—"}</PfDetail>
          {payment.note && <PfDetail label={tMoney("note")}>{payment.note}</PfDetail>}
          <PfDetail
            label={tMoney("payment")}
            hint={payment.deal_title}
            action={
              <Link href={`/admin/accounts/deals/${payment.deal_id}`} className="pf-btn" data-testid="payment-line">
                {tFile("open")}
              </Link>
            }
          >
            {tService(payment.service)}
          </PfDetail>
        </div>
      </div>
      <div className="pf-foot">
        <button type="button" className="pf-btn" onClick={onClose}>
          {tForm("cancel")}
        </button>
        <button type="button" className="pf-btn pf-danger" onClick={() => setDeleting(true)} data-testid="payment-delete-open">
          {t("deletePayment")}
        </button>
        {href !== undefined && (
          <button type="button" className="pf-btn pf-primary" onClick={() => router.push(href)} data-testid="payment-client">
            {t("openAccount")}
          </button>
        )}
      </div>
    </PfDialog>
  );
}
