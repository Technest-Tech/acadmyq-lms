"use client";

import { Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState } from "react";
import { hasAccount, lacksNumber, PAYMENT_METHOD_NEEDS } from "@/components/courses/use-payment-methods";
import type { LmsPaymentMethod } from "@/lib/api";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { fieldClass, StudioField, StudioSwitch, textareaFieldClass } from "../courses/fields";
import { StudioDialog } from "../dialog";
import { StudioNote } from "../feedback";
import { METHOD_ICON } from "./method-icon";

/**
 * One receiving account: add it (first saying how the money arrives, among the ways not used yet) or
 * change it. Nothing is stored until "save", and a refusal leaves everything typed where it is.
 */
export function MethodDialog({
  choices,
  adding,
  busy,
  error,
  complain = false,
  onClose,
  onSave,
  onRemove,
}: {
  /** The slot being changed, or the free ones when adding. Never empty. */
  choices: LmsPaymentMethod[];
  adding: boolean;
  busy: boolean;
  error: string | null;
  /** Open already saying what is missing: it was switched on from the list and could not be. */
  complain?: boolean;
  onClose: () => void;
  onSave: (method: LmsPaymentMethod) => void;
  onRemove: () => void;
}) {
  const t = useTranslations("courses.payments");
  const tMethod = useTranslations("courses.sales.method");
  const tForm = useTranslations("courses.form");
  const tStudio = useTranslations("studio.payments");
  const formId = useId();
  const [form, setForm] = useState<LmsPaymentMethod>(() => ({
    ...choices[0]!,
    is_active: adding || complain || choices[0]!.is_active,
  }));
  const [tried, setTried] = useState(complain);

  const needs = PAYMENT_METHOD_NEEDS[form.type];
  const patch = (changes: Partial<LmsPaymentMethod>) => setForm((f) => ({ ...f, ...changes }));
  const said = (value: string | null) => (value ?? "").trim() !== "";
  // Live, it must tell the buyer where to pay. Kept off, it may stay half written, though not blank.
  const missing =
    form.type === "OTHER"
      ? said(form.label) || said(form.instructions)
        ? null
        : tStudio("needsInstructions")
      : (form.is_active && lacksNumber(form)) || !hasAccount({ ...form, is_active: false })
        ? tStudio("needsNumber")
        : null;
  /** While adding, a box left behind by changing the type is not on screen, so it is not saved. */
  const shown = (): LmsPaymentMethod =>
    adding
      ? {
          ...form,
          account_number: needs.number ? form.account_number : null,
          bank_name: needs.bank ? form.bank_name : null,
        }
      : form;

  return (
    <StudioDialog
      open
      onClose={onClose}
      title={adding ? tStudio("add") : tStudio("editNamed", { name: tMethod(form.type) })}
      footer={
        <>
          {!adding && (
            <StudioButton kind="danger" icon={Trash2} disabled={busy} onClick={onRemove} className="me-auto">
              {tStudio("remove")}
            </StudioButton>
          )}
          <StudioButton kind="quiet" onClick={onClose} disabled={busy}>
            {tForm("cancel")}
          </StudioButton>
          <StudioButton kind="primary" type="submit" form={formId} disabled={busy} data-testid="save-method">
            {busy ? t("saving") : t("save")}
          </StudioButton>
        </>
      }
    >
      <form
        id={formId}
        noValidate
        className="grid grid-cols-1 gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          setTried(true);
          if (!busy && missing === null) onSave(shown());
        }}
      >
        {error !== null && <StudioNote tone="bad">{error}</StudioNote>}

        {adding && (
          <fieldset className="min-w-0">
            <legend className="text-studio-ink pb-1 text-sm font-bold">{tStudio("how")}</legend>
            <div className="divide-studio-rule divide-y">
              {choices.map((choice) => {
                const Icon = METHOD_ICON[choice.type];
                return (
                  <label key={choice.type} className="flex min-h-14 cursor-pointer items-center gap-3.5 py-3">
                    <Icon
                      className={cn("size-[22px] shrink-0", form.type === choice.type ? "text-studio-blue" : "text-studio-subtle")}
                      aria-hidden
                      strokeWidth={1.7}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="text-studio-ink block text-sm font-bold">{tMethod(choice.type)}</span>
                      <span className="text-studio-muted block text-[13px] leading-[1.7]">{t(`hint.${choice.type}`)}</span>
                    </span>
                    <input
                      type="radio"
                      name={`${formId}-type`}
                      checked={form.type === choice.type}
                      aria-label={tMethod(choice.type)}
                      // What was typed stays: only the slot it is for changes.
                      onChange={() =>
                        patch({
                          type: choice.type,
                          id: choice.id,
                          position: choice.position,
                        })
                      }
                      className="studio-focus accent-studio-blue size-5 shrink-0"
                    />
                  </label>
                );
              })}
            </div>
          </fieldset>
        )}

        {needs.number && (
          <StudioField label={t(`number.${form.type}`)}>
            {(field) => (
              <input
                {...field}
                maxLength={160}
                value={form.account_number ?? ""}
                aria-invalid={tried && missing !== null}
                onChange={(e) => patch({ account_number: e.target.value })}
                placeholder={t(`numberPlaceholder.${form.type}`)}
                className={cn(fieldClass, "[direction:ltr]")}
              />
            )}
          </StudioField>
        )}
        <StudioField label={t("accountName")} hint={tStudio("accountNameHint")}>
          {(field) => (
            <input
              {...field}
              maxLength={160}
              value={form.account_name ?? ""}
              onChange={(e) => patch({ account_name: e.target.value })}
              className={fieldClass}
            />
          )}
        </StudioField>
        {needs.bank && (
          <StudioField label={t("bankName")}>
            {(field) => (
              <input
                {...field}
                maxLength={160}
                value={form.bank_name ?? ""}
                onChange={(e) => patch({ bank_name: e.target.value })}
                className={fieldClass}
              />
            )}
          </StudioField>
        )}
        <StudioField label={t("label")} hint={tStudio("labelHint")} optional={t("optional")}>
          {(field) => (
            <input
              {...field}
              maxLength={120}
              value={form.label ?? ""}
              onChange={(e) => patch({ label: e.target.value })}
              className={fieldClass}
            />
          )}
        </StudioField>
        <StudioField label={t("instructions")} hint={t("instructionsHint")} optional={form.type === "OTHER" ? undefined : t("optional")}>
          {(field) => (
            <textarea
              {...field}
              rows={3}
              maxLength={2000}
              value={form.instructions ?? ""}
              onChange={(e) => patch({ instructions: e.target.value })}
              className={textareaFieldClass}
            />
          )}
        </StudioField>
        <div className="border-studio-rule border-t pt-1">
          <StudioSwitch
            checked={form.is_active}
            onChange={(is_active) => patch({ is_active })}
            label={t("active")}
            hint={tStudio("activeHint")}
          />
        </div>
        {tried && missing !== null && <StudioNote tone="bad">{missing}</StudioNote>}
      </form>
    </StudioDialog>
  );
}
