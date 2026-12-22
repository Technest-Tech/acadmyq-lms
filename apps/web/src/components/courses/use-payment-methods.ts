"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { courseError } from "@/components/courses/course-errors";
import { useFlash } from "@/components/courses/use-flash";
import { useAcademyDefaults } from "@/lib/academy-defaults";
import {
  getLmsPaymentMethods,
  saveLmsPaymentMethods,
  setLmsCurrency,
  type LmsPaymentMethod,
  type PaymentMethodType,
} from "@/lib/api";

/** What each way of receiving money asks for. The server enforces the number (PaymentMethodController). */
export const PAYMENT_METHOD_NEEDS: Record<PaymentMethodType, { bank: boolean; number: boolean }> = {
  INSTAPAY: { bank: false, number: true },
  VODAFONE_CASH: { bank: false, number: true },
  BANK_TRANSFER: { bank: true, number: true },
  OTHER: { bank: false, number: false },
};

/** The currencies these clients actually sell in. Free text would only invite typos. */
const CURRENCIES = ["EGP", "SAR", "AED", "USD", "EUR", "GBP", "KWD", "QAR", "JOD"];

/** The choices, with the one in use among them even when it is not a usual one. */
export const currencyChoices = (current: string) =>
  CURRENCIES.includes(current) ? CURRENCIES : [current, ...CURRENCIES];

const written = (value: string | null) => (value ?? "").trim() !== "";

/** The server always sends all four slots; one is an account once it holds anything or is live. */
export const hasAccount = (m: LmsPaymentMethod) =>
  m.is_active || [m.label, m.account_name, m.account_number, m.bank_name, m.instructions].some(written);

/** It cannot be switched on: there is no number to send the money to. */
export const lacksNumber = (m: LmsPaymentMethod) =>
  PAYMENT_METHOD_NEEDS[m.type].number && !written(m.account_number);

/** The slot with nothing in it. There is no delete: an account is removed by saving it blank. */
export const emptied = (m: LmsPaymentMethod): LmsPaymentMethod => ({
  ...m,
  label: null,
  account_name: null,
  account_number: null,
  bank_name: null,
  instructions: null,
  is_active: false,
});

/**
 * Where the client's money lands (docs/lms/10 §2), whoever draws it: the school's `PaymentsManager`
 * and the studio's `StudioPaymentsScreen` are two views of this one hook. The four slots are always
 * saved together. The school edits them in place and then saves (`patch`, `save`); the studio stores
 * one change at a time (`store`).
 */
export function usePaymentMethods() {
  const t = useTranslations("courses");
  const { can } = useAuth();
  const { flash: alert, show: showAlert, dismiss: dismissAlert } = useFlash(3500);

  const [methods, setMethods] = useState<LmsPaymentMethod[]>([]);
  // Published courses that are sold at checkout only and have just lost (or never had) a live
  // method: still published, but off sale. Named here because this page is where it is fixed.
  const [offSale, setOffSale] = useState<{ id: string; title: string }[]>([]);
  // The academy's own default (Settings → Academy) until the server has answered.
  const defaults = useAcademyDefaults();
  const [currency, setCurrency] = useState(defaults.currency || "EGP");
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const r = await getLmsPaymentMethods();
      setMethods(r.methods);
      setCurrency(r.currency);
      setOffSale(r.off_sale_courses ?? []);
    } catch {
      setLoadFailed(true);
      showAlert("error", t("alerts.failed"));
    } finally {
      setLoading(false);
    }
  }, [showAlert, t]);

  useEffect(() => void load(), [load]);

  function patch(type: PaymentMethodType, changes: Partial<LmsPaymentMethod>) {
    setMethods((ms) => ms.map((m) => (m.type === type ? { ...m, ...changes } : m)));
    setDirty(true);
  }

  /** Save these four slots. Resolves to whether they landed. */
  async function store(next: LmsPaymentMethod[]): Promise<boolean> {
    setSaving(true);
    try {
      const r = await saveLmsPaymentMethods(next);
      setMethods(r.methods);
      setOffSale(r.off_sale_courses ?? []);
      setDirty(false);
      showAlert("success", t("payments.saved"));
      return true;
    } catch (e) {
      // The API's own message is the useful one here ("add the account number first"), not a generic
      // failure line — it names exactly which rule the client tripped.
      showAlert("error", e instanceof Error ? e.message : t("alerts.failed"));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function changeCurrency(next: string) {
    const previous = currency;
    setCurrency(next);
    try {
      await setLmsCurrency(next);
      showAlert("success", t("payments.currencySaved"));
    } catch (e) {
      setCurrency(previous);
      // A refusal for existing sales or open orders comes with a code and is said in the page's
      // own language; anything else keeps the API's message.
      showAlert("error", courseError(e, t));
    }
  }

  return {
    canManage: can("payment_method.manage"),
    canSetCurrency: can("payment_settings.manage"),
    methods,
    offSale,
    currency,
    loading,
    loadFailed,
    reload: load,
    saving,
    dirty,
    alert,
    dismissAlert,
    patch,
    save: () => store(methods),
    store,
    changeCurrency,
    noneActive: !methods.some((m) => m.is_active),
  };
}

/** The first three titles and how many more, for the "off sale" line both views show. */
export function offSaleValues(courses: { title: string }[], locale: string) {
  return {
    count: courses.length,
    titles: courses
      .slice(0, 3)
      .map((c) => c.title)
      .join(locale === "ar" ? "، " : ", "),
    more: Math.max(0, courses.length - 3),
  };
}
