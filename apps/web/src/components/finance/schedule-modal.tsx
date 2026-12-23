"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { replaceFinanceSchedule, type FinanceDealPayload } from "@/lib/api";
import { errorMessage, fromMinor } from "./finance-format";
import { InstallmentsEditor, draftsToInput, newDraft, type InstallmentDraft } from "./installments-editor";

/** Rewrite the installment plan; payments stay and re-flow over the new plan. */
export function ScheduleModal({
  open,
  payload,
  onClose,
  onSaved,
}: {
  open: boolean;
  payload: FinanceDealPayload;
  onClose: () => void;
  onSaved: (payload: FinanceDealPayload) => void;
}) {
  const t = useTranslations("finance");
  const [rows, setRows] = useState<InstallmentDraft[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setRows(
      payload.schedule.map((s) =>
        newDraft(s.due_on, fromMinor(s.amount_minor), s.note ?? ""),
      ),
    );
    setError(null);
    setSaving(false);
  }, [open, payload]);

  async function save() {
    const input = draftsToInput(rows);
    if (!input || input.length === 0) {
      setError(t("form.errors.plan"));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      onSaved(await replaceFinanceSchedule(payload.deal.id, input));
    } catch (e) {
      setError(errorMessage(e, t("form.errors.generic")));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("schedule.title")}
      description={t("schedule.hint")}
      size="lg"
      closeLabel={t("actions.close")}
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={save} disabled={saving}>
            {saving ? t("actions.saving") : t("actions.save")}
          </Button>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            {t("actions.cancel")}
          </Button>
          {error ? (
            <span role="alert" className="text-destructive basis-full text-xs">
              {error}
            </span>
          ) : null}
        </div>
      }
    >
      <InstallmentsEditor
        rows={rows}
        onChange={setRows}
        currency={payload.deal.currency}
        startedOn={payload.deal.started_on}
        totalMinor={
          payload.deal.kind === "ONE_TIME" ? payload.deal.amount_minor : null
        }
      />
    </Modal>
  );
}
