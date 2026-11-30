"use client";

import { Briefcase } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { PayoutHandle } from "@/components/ui/payout-handle";
import { Switch } from "@/components/ui/switch";
import { ApiError, listStaffSalaries, setStaffSalaryTransferred, type StaffSalaryRow } from "@/lib/api";
import { useCapability } from "@/lib/capabilities";
import { formatMoney } from "@/lib/money";
import { roleLabel } from "@/lib/roles";

/**
 * The team's salaries on the salaries page, beside the teachers' (Ahmed 2026-11-30: "ضيفلها مرتبات
 * الفريق وبجاني كل معلم او موظف رقم التحويل بتاعه تاخده نسخ" … "وضيف تم التحويل"). Each employee on
 * a salary or with somewhere to send one: what they earn a month, the transfer number to copy, and
 * whether this month's was transferred. An employee's pay is one fixed amount a month, so the tick
 * belongs to a month — the month the picked period ends in (Lingo's 24/10 → 20/11 is November's).
 *
 * Only for whoever may see what employees are paid (`staff.set_salary`): the API redacts the pay,
 * and the number with it, for everyone else. Ticking takes `payout.adjust`, as a teacher's does.
 */
export function TeamSalaries({ period }: { period: { year: number; month: number } }) {
  const t = useTranslations("payroll");
  const tRoles = useTranslations("roles");
  const locale = useLocale();
  const { can } = useAuth();
  const visible = useCapability("staff") && can("staff.read") && can("staff.set_salary");
  const canMark = can("payout.adjust");
  const [rows, setRows] = useState<StaffSalaryRow[] | null>(null);
  const [token, setToken] = useState(0);
  const reload = useCallback(() => setToken((n) => n + 1), []);

  useEffect(() => {
    if (!visible) return;
    let cancelled = false;
    listStaffSalaries(period.year, period.month)
      .then((res) => {
        if (!cancelled) setRows(res.rows);
      })
      .catch(() => {
        if (!cancelled) setRows([]);
      });
    return () => {
      cancelled = true;
    };
  }, [visible, period.year, period.month, token]);

  if (!visible || rows === null) return null;

  const totals = new Map<string, number>();
  for (const r of rows) {
    if (r.currency && r.salary_minor > 0) totals.set(r.currency, (totals.get(r.currency) ?? 0) + r.salary_minor);
  }
  const money = (amount: number, currency: string) => formatMoney({ amount, currency }, locale);
  const monthName = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" }).format(new Date(period.year, period.month - 1, 1));
  const done = rows.filter((r) => r.transferred_at !== null).length;

  return (
    <section className="space-y-3" data-testid="team-salaries">
      <div className="flex flex-wrap items-center gap-2">
        <Briefcase className="text-primary size-4" aria-hidden />
        <h2 className="text-sm font-semibold">{t("teamTitle")}</h2>
        <span className="text-muted-foreground text-xs">{t("teamHint", { month: monthName })}</span>
      </div>

      <div className="bg-card overflow-hidden rounded-2xl border shadow-sm">
        {rows.length === 0 ? (
          <p className="text-muted-foreground px-4 py-8 text-center text-sm" data-testid="team-salaries-empty">
            {t("teamEmpty")}{" "}
            <Link href="/staff" className="text-primary font-medium hover:underline">
              {t("teamOpenStaff")}
            </Link>
          </p>
        ) : (
          <>
            <ul className="divide-border/60 divide-y">
              {rows.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3" data-testid={`team-salary-${r.id}`}>
                  <div className="min-w-0 flex-1 basis-40">
                    <Link href={`/staff/${r.id}`} className="block truncate text-sm font-medium hover:underline">
                      {r.full_name}
                    </Link>
                    {r.login_role && <p className="text-muted-foreground text-[11px]">{roleLabel(tRoles, r.login_role)}</p>}
                  </div>
                  <div className="min-w-0 basis-44">
                    <PayoutHandle method={r.payout_method} handle={r.payout_handle} />
                  </div>
                  <div className="shrink-0 text-end">
                    <p className="font-bold break-words tabular-nums">
                      {r.salary_minor > 0 && r.currency ? money(r.salary_minor, r.currency) : "—"}
                    </p>
                    <p className="text-muted-foreground text-[11px]">{t("teamPerMonth")}</p>
                  </div>
                  <div className="basis-36">
                    <StaffTransferCell row={r} period={period} canMark={canMark} onChanged={reload} />
                  </div>
                </li>
              ))}
            </ul>
            {totals.size > 0 && (
              <div className="bg-muted/25 flex flex-wrap items-center justify-between gap-3 border-t px-4 py-2.5" data-testid="team-salaries-total">
                <span className="text-muted-foreground text-xs">
                  {t("teamTotal", { count: rows.length })} · {t("teamTransferred", { done, count: rows.length })}
                </span>
                <span className="font-bold break-words tabular-nums">
                  {[...totals].map(([currency, amount]) => money(amount, currency)).join(" + ")}
                </span>
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

/** "Transferred" for one employee's month — a note, not a payment, like a teacher's tick. */
function StaffTransferCell({
  row,
  period,
  canMark,
  onChanged,
}: {
  row: StaffSalaryRow;
  period: { year: number; month: number };
  canMark: boolean;
  onChanged: () => void;
}) {
  const t = useTranslations("payroll");
  const locale = useLocale();
  const [pending, setPending] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Hold the new position until the reloaded row arrives, so the switch does not flick back.
  useEffect(() => setPending(null), [row.transferred_at]);

  const isDone = row.transferred_at !== null;
  const checked = pending ?? isDone;

  async function toggle(next: boolean) {
    setPending(next);
    setError(null);
    try {
      await setStaffSalaryTransferred(row.id, { ...period, transferred: next });
      onChanged();
    } catch (err) {
      setPending(null);
      setError(err instanceof ApiError ? err.message : String(err));
    }
  }

  const when = row.transferred_at
    ? new Intl.DateTimeFormat(locale, { day: "numeric", month: "short" }).format(new Date(row.transferred_at))
    : null;
  const sent = row.transferred_minor;

  return (
    <div className="flex flex-col items-start gap-1">
      <label className="flex items-center gap-2">
        <Switch
          checked={checked}
          disabled={!canMark || pending !== null}
          aria-label={t("transferMark", { name: row.full_name })}
          onChange={(e) => void toggle(e.target.checked)}
          data-testid={`staff-transfer-${row.id}`}
        />
        <span className={checked ? "text-xs font-medium" : "text-muted-foreground text-xs"}>
          {t(checked ? "transferDone" : "transferPending")}
        </span>
      </label>
      {isDone && when !== null && (
        <span className="text-muted-foreground text-[11px]">{[when, row.transferred_by_name].filter(Boolean).join(" · ")}</span>
      )}
      {isDone && sent !== null && row.currency && sent !== row.salary_minor && (
        <span className="text-[11px] font-medium text-amber-700 dark:text-amber-400" data-testid={`staff-transfer-differs-${row.id}`}>
          {t("transferDiffers", {
            sent: formatMoney({ amount: sent, currency: row.currency }, locale),
            total: formatMoney({ amount: row.salary_minor, currency: row.currency }, locale),
          })}
        </span>
      )}
      {error !== null && <span className="text-destructive text-[11px]">{error}</span>}
    </div>
  );
}
