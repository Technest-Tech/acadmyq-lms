"use client";

import { Loader2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState } from "react";
import { BillTwinsNotice, useBillTwins } from "@/components/invoices/bill-twins";
import { PaymentFields, useHandPayment } from "@/components/invoices/payment-fields";
import { owed, type DueFamily } from "@/components/packages/family-card";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { ApiError, payPackagesTogether, type LessonPackageRow } from "@/lib/api";
import { formatMoney, formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";

/** The family's packages with a bill money is owed on, each bill once. */
export function payableRows(rows: LessonPackageRow[]): LessonPackageRow[] {
  return rows.filter((r, i) => r.invoice_id !== null && r.outstanding_minor > 0 && rows.findIndex((x) => x.invoice_id === r.invoice_id) === i);
}

/**
 * "The family paid it all": one transfer for every child's package, recorded in one go. Each package
 * keeps its own bill, so it is still that package that is paid, and any one of them can be taken back
 * by itself. Only for an academy without receipts; one kept by receipts collects from the family's
 * account, which already takes everything at once.
 */
export function FamilyPaidModal({ family, onClose, onDone }: { family: DueFamily; onClose: () => void; onDone: (message: string) => void }) {
  const t = useTranslations("packages.familyPaid");
  const tInv = useTranslations("invoices");
  const locale = useLocale();
  const payment = useHandPayment();
  const rows = useMemo(() => payableRows(family.rows), [family]);
  const [picked, setPicked] = useState<string[]>(() => rows.map((r) => r.id));
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chosen = rows.filter((r) => picked.includes(r.id));
  const twins = useBillTwins(
    chosen.map((r) => r.invoice_id as string),
    true,
  );
  const total = owed(chosen)
    .map((o) => formatMoney({ amount: o.amount_minor, currency: o.currency }, locale))
    .join(" + ");

  useEffect(() => setPicked(rows.map((r) => r.id)), [rows]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (chosen.length === 0 || twins.blocked || submitting) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await payPackagesTogether(
        chosen.map((r) => ({ invoice_id: r.invoice_id as string, due_minor: r.outstanding_minor })),
        payment.value,
      );
      onDone(t("done", { name: family.name, count: result.count, n: formatNumber(result.count, locale) }));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Modal
      open
      onClose={() => {
        if (!submitting) onClose();
      }}
      title={t("title")}
      description={family.name}
      size="sm"
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
            {tInv("cancel")}
          </Button>
          <Button type="submit" form="family-paid-form" disabled={submitting || chosen.length === 0 || twins.blocked} data-testid="family-paid-confirm">
            {submitting && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
            {submitting ? tInv("saving") : chosen.length === 0 ? tInv("confirmMarkPaid") : tInv("confirmAmount", { amount: total })}
          </Button>
        </>
      }
    >
      <form id="family-paid-form" onSubmit={(e) => void submit(e)} className="space-y-4" data-testid="family-paid">
        <BillTwinsNotice state={twins} onLinked={() => onDone(t("linked"))} disabled={submitting} />

        <ul className="divide-border/60 divide-y overflow-hidden rounded-xl border">
          {rows.map((row) => {
            const on = picked.includes(row.id);
            return (
              <li key={row.id}>
                <label className={cn("flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm transition-colors", on ? "bg-emerald-500/[0.06]" : "hover:bg-muted/50")}>
                  <input
                    type="checkbox"
                    className="accent-primary size-4 shrink-0"
                    checked={on}
                    onChange={() => setPicked((ids) => (on ? ids.filter((id) => id !== row.id) : [...ids, row.id]))}
                    disabled={submitting}
                    data-testid={`family-paid-row-${row.id}`}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{row.student_name}</span>
                    <span className="text-muted-foreground block truncate text-xs">
                      #{row.sequence_no} · {row.label}
                    </span>
                  </span>
                  <span className={cn("shrink-0 font-bold tabular-nums", !on && "text-muted-foreground")}>
                    {formatMoney({ amount: row.outstanding_minor, currency: row.currency }, locale)}
                  </span>
                </label>
              </li>
            );
          })}
          <li className="bg-muted/40 flex items-baseline justify-between gap-3 px-3 py-2.5">
            <span className="text-xs font-semibold">{t("total")}</span>
            <span className="text-end text-lg leading-tight font-bold text-emerald-700 tabular-nums dark:text-emerald-300" data-testid="family-paid-total">
              {total || "—"}
            </span>
          </li>
        </ul>

        <PaymentFields state={payment} disabled={submitting} idPrefix="fp" />
        <p className="text-muted-foreground text-xs">{t("hint")}</p>

        {error && <AlertBanner variant="error" message={error} onDismiss={() => setError(null)} />}
      </form>
    </Modal>
  );
}
