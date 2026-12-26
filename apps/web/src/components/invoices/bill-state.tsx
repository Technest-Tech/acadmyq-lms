"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

/** What the desk calls a bill. `none`: a bill of free lessons, nothing to pay on it. */
export type BillState = "unpaid" | "part" | "paid" | "void" | "none";

/**
 * Where a bill stands, read from the money on it. `status` alone says "open" or "waiting" for the
 * same thing — nobody paid yet — depending on whether its month was closed, and a centre's bills stay
 * OPEN even once they are paid.
 */
export function billState(bill: { status: string; total_minor: number; amount_paid_minor: number }): BillState {
  if (bill.status === "VOID") return "void";
  if (bill.status === "PAID" || (bill.total_minor > 0 && bill.amount_paid_minor >= bill.total_minor)) return "paid";
  if (bill.amount_paid_minor > 0) return "part";
  return bill.total_minor > 0 ? "unpaid" : "none";
}

const STYLES: Record<BillState, { badge: string; dot: string }> = {
  unpaid: { badge: "bg-amber-100 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300", dot: "bg-amber-500" },
  part: { badge: "bg-orange-100 text-orange-700 dark:bg-orange-950/40 dark:text-orange-300", dot: "bg-orange-500" },
  paid: { badge: "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300", dot: "bg-emerald-500" },
  void: { badge: "bg-muted text-muted-foreground", dot: "bg-muted-foreground/50" },
  none: { badge: "bg-muted text-muted-foreground", dot: "bg-muted-foreground/50" },
};

export function BillStateBadge({ bill }: { bill: Parameters<typeof billState>[0] }) {
  const t = useTranslations("invoices");
  const state = billState(bill);
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap", STYLES[state].badge)}
      data-state={state}
      data-testid="bill-state"
    >
      <span className={cn("size-1.5 shrink-0 rounded-full", STYLES[state].dot)} aria-hidden />
      {t(`state.${state}`)}
    </span>
  );
}
