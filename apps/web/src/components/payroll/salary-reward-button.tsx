"use client";

import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { AdjustmentComposer } from "@/components/adjustments/adjustment-composer";
import { useAuth } from "@/components/auth-provider";
import { academyToday } from "@/lib/academy-clock";
import type { PayrollRangeTeacher } from "@/lib/api";
import { useSalaryRewards } from "@/lib/capabilities";

/**
 * "+" beside a teacher's rewards on the salary table: a reward or a deduction added to the salary
 * being built, with no month to pick (`salary_rewards`, Lingo 2026-11-29 — their salary runs over
 * a window, the 21st to the 20th, not a calendar month). Only on the window that holds today: that
 * is the salary a reward recorded now lands in, since a window reads rewards by the day recorded.
 */
export function SalaryRewardButton({
  row,
  window: salaryWindow,
  onAdded,
}: {
  row: Pick<PayrollRangeTeacher, "teacher_id" | "teacher_name" | "currency">;
  window: { from: string; to: string } | null;
  onAdded: () => void;
}) {
  const t = useTranslations("payroll");
  const { can } = useAuth();
  const on = useSalaryRewards();
  const [open, setOpen] = useState(false);

  const today = academyToday();
  if (!on || !can("payout.adjust") || salaryWindow === null || today < salaryWindow.from || today > salaryWindow.to) {
    return null;
  }

  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          // The row itself opens the lessons.
          e.stopPropagation();
          setOpen(true);
        }}
        aria-label={t("salaryRewardAdd", { name: row.teacher_name ?? "" })}
        title={t("salaryRewardAdd", { name: row.teacher_name ?? "" })}
        className="text-muted-foreground hover:text-primary hover:bg-primary/10 inline-flex size-6 shrink-0 items-center justify-center rounded-md border border-dashed transition-colors"
        data-testid={`salary-reward-${row.teacher_id}`}
      >
        <Plus className="size-3.5" aria-hidden />
      </button>
      {/* Its own click guard: a portal's clicks still bubble through the React tree to the row. */}
      <span className="contents" onClick={(e) => e.stopPropagation()}>
        <AdjustmentComposer
          open={open}
          teachers={[{ id: row.teacher_id, full_name: row.teacher_name ?? "—", currency: row.currency }]}
          presetTeacherId={row.teacher_id}
          salaryWindow={salaryWindow}
          onClose={() => setOpen(false)}
          onCreated={() => onAdded()}
        />
      </span>
    </>
  );
}
