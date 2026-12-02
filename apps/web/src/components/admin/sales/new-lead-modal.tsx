"use client";

import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { ApiError } from "@/lib/api";
import { createSalesLead, type SalesLead, type SalesLeadPatch } from "@/lib/sales-api";
import { EMPTY_DRAFT, LeadFields, patchOf, type LeadDraft } from "./lead-fields";

/** Enter someone who just wrote to us. Only the name is asked for; the rest is filled in as we learn it. */
export function NewLeadModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (lead: SalesLead) => void;
}) {
  const t = useTranslations("adminSales");
  const [draft, setDraft] = useState<LeadDraft>(EMPTY_DRAFT);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraft(EMPTY_DRAFT);
    setError(null);
  }, [open]);

  async function save() {
    const input = patchOf(draft);
    if (input.name === "") {
      setError(t("form.nameRequired"));

      return;
    }
    setSaving(true);
    setError(null);
    try {
      // A new lead has not been lost yet: the reason is not one of the create fields.
      const body: SalesLeadPatch & { name: string } = { ...input };
      delete body.lost_reason;
      const res = await createSalesLead(body);
      onCreated(res.lead);
    } catch (e) {
      setError(e instanceof ApiError && e.status === 422 ? e.message : t("form.error"));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={t("form.title")}
      size="lg"
      closeLabel={t("form.cancel")}
      footer={
        <div className="flex flex-wrap items-center gap-2">
          <Button onClick={save} disabled={saving} data-testid="new-lead-save">
            {saving ? t("form.creating") : t("form.create")}
          </Button>
          <Button variant="outline" onClick={onClose}>
            {t("form.cancel")}
          </Button>
          {error ? (
            <span role="alert" className="text-destructive text-xs">
              {error}
            </span>
          ) : null}
        </div>
      }
    >
      <LeadFields draft={draft} onChange={setDraft} idPrefix="new-lead" />
    </Modal>
  );
}
