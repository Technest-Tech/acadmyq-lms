"use client";

import { ChevronLeft, ChevronRight, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { academyNow } from "@/lib/academy-clock";
import {
  listSalesCommissions,
  voidSalesCommission,
  type SalesCommissions as Report,
} from "@/lib/api";
import { formatMoney } from "@/lib/money";
import { formatLocalDateTime } from "@/lib/time";
import styles from "./workspace.module.css";

/**
 * A month of sales commissions: what each rep earned and the leads behind it. A rep opens it on her
 * own; the manager sees everybody's and can take one back.
 */
export function Commissions() {
  const t = useTranslations("crm.work.commission");
  const locale = useLocale();
  const [period, setPeriod] = useState(() => {
    const now = academyNow();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  });
  const [report, setReport] = useState<Report | null>(null);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState("");

  useEffect(() => {
    let live = true;
    listSalesCommissions(period.year, period.month)
      .then((r) => {
        if (!live) return;
        setReport(r);
        setFailed(false);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, [period, reload]);

  function move(by: number) {
    setReport(null);
    setPeriod(({ year, month }) => {
      const next = new Date(year, month - 1 + by, 1);
      return { year: next.getFullYear(), month: next.getMonth() + 1 };
    });
  }
  async function takeBack(id: string) {
    setBusy(id);
    try {
      await voidSalesCommission(id);
      setReload((n) => n + 1);
    } catch {
      setFailed(true);
    } finally {
      setBusy("");
    }
  }

  const label = new Intl.DateTimeFormat(locale, {
    month: "long",
    year: "numeric",
  }).format(new Date(period.year, period.month - 1, 1));
  const money = (amount: number, currency: string) =>
    formatMoney({ amount, currency }, locale, { trimZeroDecimals: true });

  return (
    <div className={styles.form}>
      <div className={styles.monthBar}>
        <button type="button" aria-label={t("prev")} onClick={() => move(-1)}>
          <ChevronRight className="ltr:rotate-180" size={18} />
        </button>
        <strong>{label}</strong>
        <button type="button" aria-label={t("next")} onClick={() => move(1)}>
          <ChevronLeft className="ltr:rotate-180" size={18} />
        </button>
      </div>
      {failed && (
        <p role="alert" className="text-destructive text-sm">
          {t("error")}
        </p>
      )}
      {!report && !failed && <p role="status">{t("loading")}</p>}
      {report && report.rows.length === 0 && <p>{t("empty")}</p>}
      {report && report.totals.length > 0 && (
        <ul className={styles.commissionTotals}>
          {report.totals.map((row) => (
            <li key={row.user_id + row.currency}>
              <span>{row.rep_name}</span>
              <small>{t("leads", { count: row.leads })}</small>
              <strong>{money(row.amount_minor, row.currency)}</strong>
            </li>
          ))}
        </ul>
      )}
      {report && report.rows.length > 0 && (
        <ul className={styles.commissionRows}>
          {report.rows.map((row) => (
            <li key={row.id}>
              <div>
                <strong>{row.lead_name}</strong>
                <small>
                  {row.rep_name} · {formatLocalDateTime(row.earned_at, locale)}
                  {!row.on_salary && " · " + t("offSalary")}
                </small>
              </div>
              <bdi>{money(row.amount_minor, row.currency)}</bdi>
              {report.can_void && (
                <button
                  type="button"
                  disabled={busy === row.id}
                  aria-label={t("void", { name: row.lead_name })}
                  title={t("void", { name: row.lead_name })}
                  onClick={() => void takeBack(row.id)}
                >
                  <Trash2 size={16} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      <small>{t("hint")}</small>
    </div>
  );
}
