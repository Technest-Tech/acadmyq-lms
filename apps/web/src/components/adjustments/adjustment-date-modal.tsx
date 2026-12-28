"use client";

import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { ApiError, redateTeacherAdjustment, type TeacherAdjustmentRow } from "@/lib/api";

/**
 * Change the day a reward or a deduction is for (`salary_rewards`, 2026-12-26). One typed after
 * its salary window closed was counted in the next one; a new day puts it back, the month's statement
 * included when the day is in another month.
 */
export function AdjustmentDateModal({
  row,
  onClose,
  onSaved,
}: {
  row: TeacherAdjustmentRow | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const t = useTranslations("adjustments");
  const [date, setDate] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDate(row?.counts_on ?? "");
    setError(null);
  }, [row]);

  async function save() {
    if (row === null || date === "") return;
    setBusy(true);
    setError(null);
    try {
      await redateTeacherAdjustment(row.id, date);
      onSaved();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={row !== null}
      onClose={() => !busy && onClose()}
      title={t("redate.title")}
      description={row === null ? undefined : `${row.teacher_name ?? "—"} · ${row.reason}`}
      size="sm"
      footer={
        <>
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button type="button" size="sm" disabled={busy || date === ""} onClick={() => void save()} data-testid="redate-save">
            {busy && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
            {t("redate.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <input
          type="date"
          value={date}
          disabled={busy}
          onChange={(e) => setDate(e.target.value)}
          aria-label={t("composer.date")}
          className="border-input bg-background focus:border-primary focus:ring-primary/15 w-full rounded-xl border px-3 py-2 text-sm tabular-nums outline-none focus:ring-3 disabled:opacity-50"
          data-testid="redate-date"
        />
        <p className="text-muted-foreground text-xs">{t("redate.hint")}</p>
        {error && <AlertBanner variant="error" message={error} onDismiss={() => setError(null)} />}
      </div>
    </Modal>
  );
}
