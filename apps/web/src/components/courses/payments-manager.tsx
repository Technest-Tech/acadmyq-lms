"use client";

import {
  Banknote,
  Building2,
  CircleDollarSign,
  Info,
  Landmark,
  Save,
  Smartphone,
  Wallet,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Field, inputClass, selectClass, textareaClass } from "@/components/courses/form-bits";
import { PageHeader, Panel, SectionTitle } from "@/components/courses/lms-ui";
import {
  currencyChoices,
  offSaleValues,
  PAYMENT_METHOD_NEEDS,
  usePaymentMethods,
} from "@/components/courses/use-payment-methods";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type { LmsPaymentMethod, PaymentMethodType } from "@/lib/api";
import { cn } from "@/lib/utils";

/**
 * Where the client's money lands (docs/lms/10 §2, brief §6) — the InstaPay handle, the wallet number,
 * the bank account, and the instructions the checkout screen prints above the upload box.
 *
 * All four methods are always on screen, switched off rather than absent: a client should be able to
 * SEE that bank transfer is supported without discovering it through an "add method" wizard. The API
 * refuses to switch on a method with no account number, so a live method always has somewhere to
 * send the money.
 */

const METHOD_ICON: Record<PaymentMethodType, typeof Wallet> = {
  INSTAPAY: Smartphone,
  VODAFONE_CASH: Wallet,
  BANK_TRANSFER: Landmark,
  OTHER: Banknote,
};

export function PaymentsManager() {
  const t = useTranslations("courses");
  const locale = useLocale();
  const {
    canManage,
    canSetCurrency,
    methods,
    offSale,
    currency,
    loading,
    saving,
    dirty,
    alert,
    dismissAlert,
    patch,
    save,
    changeCurrency,
    noneActive,
  } = usePaymentMethods();

  return (
    <div className="space-y-5">
      <PageHeader
        Icon={Wallet}
        color="emerald"
        title={t("payments.title")}
        subtitle={t("payments.subtitle")}
        actions={
          canManage ? (
            <Button onClick={() => void save()} disabled={saving || !dirty || loading}>
              <Save className="size-4" />
              {saving ? t("payments.saving") : t("payments.save")}
            </Button>
          ) : undefined
        }
      />

      {alert && <AlertBanner variant={alert.variant} message={alert.message} onDismiss={dismissAlert} />}

      {!loading && noneActive && <AlertBanner variant="info" message={t("payments.noneActiveWarning")} />}

      {!loading && offSale.length > 0 && (
        <AlertBanner variant="info" message={t("payments.offSaleCourses", offSaleValues(offSale, locale))} />
      )}

      <Panel Icon={CircleDollarSign} color="amber" title={t("payments.currency")}>
        <div className="flex flex-wrap items-end gap-4">
          <Field label={t("payments.currencyLabel")} hint={t("payments.currencyHint")}>
            <select
              value={currency}
              disabled={!canSetCurrency}
              onChange={(e) => void changeCurrency(e.target.value)}
              className={cn(selectClass, "w-40")}
            >
              {currencyChoices(currency).map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </Field>
        </div>
      </Panel>

      <SectionTitle
        Icon={Building2}
        color="emerald"
        title={t("payments.accounts")}
        desc={t("payments.accountsHint")}
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        {methods.map((m) => (
          <MethodCard
            key={m.type}
            method={m}
            disabled={!canManage}
            onChange={(changes) => patch(m.type, changes)}
          />
        ))}
      </div>

      <p className="text-muted-foreground flex items-start gap-2 text-xs">
        <Info className="mt-0.5 size-3.5 shrink-0" />
        {t("payments.gatewayLater")}
      </p>
    </div>
  );
}

function MethodCard({
  method,
  disabled,
  onChange,
}: {
  method: LmsPaymentMethod;
  disabled: boolean;
  onChange: (changes: Partial<LmsPaymentMethod>) => void;
}) {
  const t = useTranslations("courses");
  const needs = PAYMENT_METHOD_NEEDS[method.type];
  const Icon = METHOD_ICON[method.type];

  return (
    <div
      className={cn(
        "bg-card space-y-3 rounded-2xl p-5 shadow-sm ring-1 transition-colors",
        method.is_active ? "ring-primary/30" : "ring-foreground/[0.06]",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="bg-muted flex size-10 items-center justify-center rounded-xl">
            <Icon className="size-5" />
          </span>
          <div>
            <h3 className="text-sm font-bold">{t(`sales.method.${method.type}`)}</h3>
            <p className="text-muted-foreground text-xs">{t(`payments.hint.${method.type}`)}</p>
          </div>
        </div>
        <label className="inline-flex cursor-pointer items-center gap-2">
          <input
            type="checkbox"
            checked={method.is_active}
            disabled={disabled}
            onChange={(e) => onChange({ is_active: e.target.checked })}
            className="accent-primary size-4"
          />
          <span className="text-xs font-medium">{t("payments.active")}</span>
        </label>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {needs.number && (
          <Field label={t(`payments.number.${method.type}`)}>
            <input
              dir="ltr"
              value={method.account_number ?? ""}
              disabled={disabled}
              onChange={(e) => onChange({ account_number: e.target.value })}
              className={inputClass}
              placeholder={t(`payments.numberPlaceholder.${method.type}`)}
            />
          </Field>
        )}
        <Field label={t("payments.accountName")} hint={t("payments.accountNameHint")}>
          <input
            value={method.account_name ?? ""}
            disabled={disabled}
            onChange={(e) => onChange({ account_name: e.target.value })}
            className={inputClass}
          />
        </Field>
        {needs.bank && (
          <Field label={t("payments.bankName")}>
            <input
              value={method.bank_name ?? ""}
              disabled={disabled}
              onChange={(e) => onChange({ bank_name: e.target.value })}
              className={inputClass}
            />
          </Field>
        )}
        <Field label={t("payments.label")} optional={t("payments.optional")}>
          <input
            value={method.label ?? ""}
            disabled={disabled}
            onChange={(e) => onChange({ label: e.target.value })}
            className={inputClass}
          />
        </Field>
      </div>

      <Field label={t("payments.instructions")} hint={t("payments.instructionsHint")}>
        <textarea
          rows={3}
          value={method.instructions ?? ""}
          disabled={disabled}
          onChange={(e) => onChange({ instructions: e.target.value })}
          className={textareaClass}
        />
      </Field>
    </div>
  );
}
