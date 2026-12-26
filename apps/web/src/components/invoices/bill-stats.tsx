"use client";

import { AlarmClock, CircleCheck, Hourglass, Receipt } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { StatCard, type StatTone } from "@/components/ui/stat-card";
import type { InvoiceSummary } from "@/lib/api";
import { formatMoney, formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";

/** What the bills list is showing. The first four are the cards; every one is in the status select. */
export type BillView = "owing" | "late" | "paid" | "all" | "part" | "void";

const CARDS = [
  { view: "owing", tone: "amber", icon: Hourglass, minor: "due_minor", count: "owing" },
  { view: "late", tone: "rose", icon: AlarmClock, minor: "late_minor", count: "late" },
  { view: "paid", tone: "emerald", icon: CircleCheck, minor: "collected_minor", count: "PAID" },
  { view: "all", tone: "sky", icon: Receipt, minor: "billed_minor", count: "all" },
] as const satisfies ReadonlyArray<{ view: BillView; tone: StatTone; icon: typeof Receipt; minor: string; count: string }>;

/**
 * The bills at a glance, on one line right above the list (Ahmed 2026-12-26: the first bill used to
 * sit a screen and a half down): what is owed, what of it is late, what came in, and everything
 * billed. A card is also the list's filter. Amounts are per currency, never added across them.
 */
export function BillStats({
  summary,
  failed,
  loading,
  view,
  onView,
}: {
  summary: InvoiceSummary | null;
  /** The figures could not be read: say so instead of showing zeros. */
  failed: boolean;
  loading: boolean;
  view: BillView;
  onView: (view: BillView) => void;
}) {
  const t = useTranslations("invoices");
  const locale = useLocale();
  // The number is written in the same digits as the money beside it.
  const counted = (count: number) => ({ count, n: formatNumber(count, locale) });

  if (summary === null && !failed) {
    return (
      <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4" data-testid="bill-stats-loading" aria-hidden>
        {CARDS.map((c) => (
          <div key={c.view} className="bg-card h-[3.65rem] animate-pulse rounded-xl border shadow-sm" />
        ))}
      </div>
    );
  }

  return (
    <div className={cn("grid grid-cols-2 gap-2 transition-opacity sm:gap-3 lg:grid-cols-4", loading && "opacity-60")} data-testid="bill-stats">
      {CARDS.map(({ view: card, tone, icon, minor, count }) => {
        const amounts = (summary?.money ?? [])
          .filter((m) => (m[minor] ?? 0) > 0)
          .map((m) => formatMoney({ amount: m[minor] ?? 0, currency: m.currency }, locale));
        return (
          <StatCard
            key={card}
            tone={tone}
            icon={icon}
            label={t(`cards.${card}`)}
            values={summary === null ? ["—"] : amounts.length > 0 ? amounts : [t("cards.nothing")]}
            hint={summary === null || (amounts.length === 0 && !summary.counts[count]) ? undefined : t(card === "paid" ? "cards.paidCount" : "cards.count", counted(summary.counts[count] ?? 0))}
            onClick={() => onView(card)}
            active={view === card}
            testId={`bill-stats-${card}`}
          />
        );
      })}
    </div>
  );
}
