"use client";

import { Link2, Loader2, TriangleAlert } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { ApiError, linkPackageBill, listBillTwins, type BillTwin } from "@/lib/api";
import { useCapability } from "@/lib/capabilities";
import { formatMoney } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";

/** "3 June": the day a bill was raised, a calendar day no zone may move. */
export function raisedDay(day: string, locale: string): string {
  return new Intl.DateTimeFormat(numeralLocale(locale), { day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
}

/**
 * The bills that may already hold the money about to be recorded (App\Services\PackageBillTwins):
 * a hand-made bill beside a package's own, or the other way round. A question, never a block on
 * its own: if it cannot be read, the payment is recorded as always.
 */
export function useBillTwins(invoiceIds: string[], open: boolean) {
  const packages = useCapability("packages");
  const centre = useCapability("centre");
  const [twins, setTwins] = useState<BillTwin[]>([]);
  const [different, setDifferent] = useState(false);
  const key = invoiceIds.join(",");
  const asks = open && packages && !centre && key !== "";

  useEffect(() => {
    setTwins([]);
    setDifferent(false);
    if (!asks) return;
    let live = true;
    listBillTwins(key.split(","))
      .then((r) => live && setTwins(r.twins))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [asks, key]);

  // The other bill is already paid for this very amount: say it is different money before recording.
  const mustConfirm = twins.some((twin) => twin.already_paid);
  return { twins, different, setDifferent, mustConfirm, blocked: mustConfirm && !different };
}

export function BillTwinsNotice({
  state,
  onLinked,
  disabled,
}: {
  state: ReturnType<typeof useBillTwins>;
  /** The hand-made bill took the package's place: close and refresh. */
  onLinked: () => void;
  disabled: boolean;
}) {
  const t = useTranslations("invoices.twins");
  const locale = useLocale();
  const [linking, setLinking] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  if (state.twins.length === 0) return null;

  async function link(twin: BillTwin) {
    setLinking(twin.hand_made.id + twin.package.id);
    setError(null);
    try {
      await linkPackageBill(twin.package.id, twin.hand_made.id);
      onLinked();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setLinking(null);
    }
  }

  return (
    <div className="space-y-3 rounded-xl border border-amber-400/60 bg-amber-500/[0.08] p-3 text-sm" role="alert" data-testid="bill-twins">
      {state.twins.map((twin) => {
        const onPackage = twin.asked_on === "PACKAGE";
        const other = onPackage ? twin.hand_made : twin.package;
        const amount = formatMoney({ amount: other.total_minor, currency: twin.currency }, locale);
        const paid = other.amount_paid_minor >= other.total_minor;
        const busy = linking === twin.hand_made.id + twin.package.id;
        return (
          <div key={twin.hand_made.id + twin.package.id} className="space-y-2">
            <p className="flex items-start gap-2 text-amber-900 dark:text-amber-200">
              <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span className="min-w-0">
                <span className="block font-semibold break-words">
                  {onPackage
                    ? t(paid ? "handPaid" : "handUnpaid", { amount, date: raisedDay(twin.hand_made.raised_on, locale) })
                    : t(paid ? "packagePaid" : "packageUnpaid", { amount, no: twin.package.no, name: twin.package.student_name })}
                </span>
                <span className="block text-xs opacity-90">{t(twin.can_link ? "linkHint" : onPackage ? "onceHint" : "deleteHint")}</span>
              </span>
            </p>
            {twin.can_link && (
              <Button type="button" size="sm" variant="outline" className="bg-card w-full gap-1.5" onClick={() => void link(twin)} disabled={disabled || linking !== null} data-testid="bill-twin-link">
                {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Link2 className="size-3.5" aria-hidden />}
                {t("link")}
              </Button>
            )}
          </div>
        );
      })}
      {error && <p className="text-destructive text-xs font-medium">{error}</p>}
      {state.mustConfirm && (
        <label className="flex cursor-pointer items-start gap-2 border-t border-amber-400/40 pt-2.5 text-xs font-semibold text-amber-900 dark:text-amber-200">
          <input
            type="checkbox"
            className="accent-primary mt-px size-4 shrink-0"
            checked={state.different}
            onChange={(e) => state.setDifferent(e.target.checked)}
            disabled={disabled}
            data-testid="bill-twin-different"
          />
          {t("different")}
        </label>
      )}
    </div>
  );
}
