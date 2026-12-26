"use client";

import { Receipt } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { raisedDay } from "@/components/invoices/bill-twins";
import { listStudentHandBills, type PaidBill } from "@/lib/api";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

/** "No, that bill is for something else": the package raises its own. */
const OTHER = "other";

/**
 * A family often pays a hand-made bill first and the package is opened after, which raised a second
 * bill for the same money and left the package on the Due page. So, before a package opens for a
 * student who has such a bill, the form asks. Answering is required; if the bills cannot be read
 * there is nothing to ask and the package opens as always.
 */
export function useHandBillQuestion({ studentId, currency, enabled }: { studentId: string; currency: string; enabled: boolean }) {
  const [found, setFound] = useState<{ studentId: string; bills: PaidBill[] } | null>(null);
  const [choice, setChoice] = useState("");
  const asks = enabled && studentId !== "";

  useEffect(() => {
    setChoice("");
    if (!asks) return;
    let live = true;
    listStudentHandBills(studentId)
      .then((r) => live && setFound({ studentId, bills: r.bills }))
      .catch(() => live && setFound({ studentId, bills: [] }));
    return () => {
      live = false;
    };
  }, [asks, studentId]);

  const loading = asks && found?.studentId !== studentId;
  const bills = asks && !loading ? (found?.bills ?? []).filter((b) => b.currency === currency) : [];
  const linked = bills.find((b) => b.id === choice) ?? null;

  return {
    bills,
    choice,
    setChoice,
    /** The bill the package will open on, or null for a new one. */
    linked,
    /** Saving waits for the look-up and for the answer. */
    ready: !loading && (bills.length === 0 || linked !== null || choice === OTHER),
  };
}

export function HandBillQuestion({
  state,
  studentName,
  priceMinor,
  disabled,
}: {
  state: ReturnType<typeof useHandBillQuestion>;
  studentName: string;
  priceMinor: number;
  disabled: boolean;
}) {
  const t = useTranslations("packages.handBill");
  const locale = useLocale();
  const { bills, choice, setChoice, linked } = state;
  if (bills.length === 0) return null;

  const money = (bill: PaidBill, amount = bill.total_minor) => formatMoney({ amount, currency: bill.currency }, locale);
  const isPaid = (bill: PaidBill) => bill.amount_paid_minor >= bill.total_minor;
  const option = "flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2.5 text-sm transition-colors";

  return (
    <fieldset className="space-y-2 rounded-xl border border-amber-400/60 bg-amber-500/[0.08] p-3" disabled={disabled} data-testid="hand-bill-question">
      <legend className="sr-only">{t("title", { name: studentName, count: bills.length })}</legend>
      <p className="flex items-start gap-2 text-sm font-semibold text-amber-900 dark:text-amber-200" aria-hidden>
        <Receipt className="mt-0.5 size-4 shrink-0" />
        {t("title", { name: studentName, count: bills.length })}
      </p>
      {bills.map((bill) => (
        <label key={bill.id} className={cn(option, "bg-card", choice === bill.id ? "border-primary ring-primary/30 ring-1" : "hover:bg-muted/50")}>
          <input
            type="radio"
            name="hand-bill"
            className="accent-primary mt-0.5 size-4 shrink-0"
            checked={choice === bill.id}
            onChange={() => setChoice(bill.id)}
            data-testid={`hand-bill-${bill.id}`}
          />
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-baseline justify-between gap-x-3">
              <span className="font-semibold">{t("same", { date: raisedDay(bill.raised_on, locale) })}</span>
              <span className="font-bold tabular-nums">{money(bill)}</span>
            </span>
            <span className="text-muted-foreground block text-xs break-words">
              {[t(isPaid(bill) ? "paid" : "unpaid"), bill.payer_name, bill.description].filter(Boolean).join(" · ")}
            </span>
          </span>
        </label>
      ))}
      <label className={cn(option, "bg-card", choice === OTHER ? "border-primary ring-primary/30 ring-1" : "hover:bg-muted/50")}>
        <input
          type="radio"
          name="hand-bill"
          className="accent-primary mt-0.5 size-4 shrink-0"
          checked={choice === OTHER}
          onChange={() => setChoice(OTHER)}
          data-testid="hand-bill-other"
        />
        <span className="font-semibold">{t("other")}</span>
      </label>
      {linked !== null && (
        <p className="text-xs text-amber-900 dark:text-amber-200" data-testid="hand-bill-outcome">
          {t(isPaid(linked) ? "outcomePaid" : "outcomeUnpaid")}
          {priceMinor !== linked.total_minor && ` ${t("differs", { bill: money(linked), price: money(linked, priceMinor) })}`}
        </p>
      )}
    </fieldset>
  );
}
