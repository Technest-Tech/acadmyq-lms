"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { RETIRED_MODULES } from "@/components/clients/client-summary";
import { errorMessage, fromMinor, toMinor } from "@/components/finance/finance-format";
import { useToast } from "@/components/ui/toast";
import {
  FINANCE_CURRENCIES,
  getPlatformSettings,
  MODULE_CODES,
  testAccountReminder,
  updatePlatformSettings,
  type AccountReminderSettings,
  type ModuleCode,
} from "@/lib/api";
import { PfFormDialog } from "../form-dialog";
import { moneyText } from "../format";
import { PfDetail, PfEmpty, PfPanel, PfSwitch } from "../parts";
import { usePlatformData } from "../platform-data";
import { hasWhatsApp } from "../scope";

interface PayMethods {
  INSTAPAY: { enabled: boolean; display_name?: string; handle?: string };
  VODAFONE_CASH: { enabled: boolean; display_name?: string; number?: string };
}
type Prices = Partial<Record<ModuleCode, { price_minor: number; currency: string }>>;

interface CollectionSettings {
  reminders: AccountReminderSettings;
  pay: PayMethods;
  prices: Prices;
}

function readSettings(settings: Record<string, unknown>): CollectionSettings {
  const reminders = (settings.accounts_reminders ?? {}) as Partial<AccountReminderSettings>;
  const pay = (settings.platform_payment_methods ?? {}) as Partial<PayMethods>;
  return {
    reminders: { enabled: reminders.enabled ?? true, sender_academy_id: reminders.sender_academy_id ?? null, owner_phone: reminders.owner_phone ?? null },
    pay: {
      INSTAPAY: { enabled: true, display_name: "InstaPay", handle: "", ...pay.INSTAPAY },
      VODAFONE_CASH: { enabled: true, display_name: "Vodafone Cash", number: "", ...pay.VODAFONE_CASH },
    },
    prices: (settings.module_pricing ?? {}) as Prices,
  };
}

type Editing = "sender" | "phone" | "instapay" | "vodafone" | { price: ModuleCode };

/** «إعدادات الدفع»: who asks the clients for their money, where they send it, and the price an agreement starts from. */
export function SettingsTab() {
  const t = useTranslations("platform.accounts.settings");
  const tPanel = useTranslations("platform");
  const tClients = useTranslations("platform.clients");
  const tFile = useTranslations("platform.file");
  const tMethod = useTranslations("finance.method");
  const locale = useLocale();
  const toast = useToast();
  const { sources, refresh } = usePlatformData();
  const [now, setNow] = useState<CollectionSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<Editing | null>(null);
  const [busy, setBusy] = useState(false);

  const read = useCallback(() => {
    getPlatformSettings()
      .then((r) => {
        setNow(readSettings(r.settings));
        setFailed(false);
      })
      .catch(() => setFailed(true));
  }, []);
  useEffect(read, [read]);

  const senders = useMemo(() => sources.clients.filter(hasWhatsApp), [sources.clients]);

  if (now === null) {
    return (
      <PfPanel title={t("title")}>
        <PfEmpty title={failed ? tPanel("accounts.failed") : tPanel("loading")}>
          {failed && (
            <button type="button" className="pf-btn" onClick={read}>
              {tPanel("today.retry")}
            </button>
          )}
        </PfEmpty>
      </PfPanel>
    );
  }

  /** One group of settings is written whole; what is on the screen changes only once it is saved. */
  const save = async (next: Partial<CollectionSettings>) => {
    await updatePlatformSettings({
      ...(next.reminders ? { accounts_reminders: next.reminders } : {}),
      ...(next.pay ? { platform_payment_methods: next.pay } : {}),
      ...(next.prices ? { module_pricing: next.prices } : {}),
    });
    setNow({ ...now, ...next });
    toast.success(tFile("saved"));
    // The dues say whether the reminders are on.
    if (next.reminders) refresh();
  };
  const flip = async (next: Partial<CollectionSettings>) => {
    setBusy(true);
    try {
      await save(next);
    } catch (e) {
      toast.error(errorMessage(e, tFile("notDone")));
    } finally {
      setBusy(false);
    }
  };
  const test = async () => {
    setBusy(true);
    try {
      const { sent } = await testAccountReminder();
      if (sent) toast.success(t("testSent"));
      else toast.error(t("testFailed"));
    } catch (e) {
      toast.error(errorMessage(e, t("testFailed")));
    } finally {
      setBusy(false);
    }
  };

  const { reminders, pay, prices } = now;
  const sender = senders.find((client) => client.id === reminders.sender_academy_id);
  const modules = MODULE_CODES.filter((code) => !RETIRED_MODULES.includes(code) || (prices[code]?.price_minor ?? 0) > 0);
  const productOf: Partial<Record<ModuleCode, string>> = { MANAGEMENT: tClients("product.management"), LMS: tClients("product.courses"), WHATSAPP: tClients("product.whatsapp") };
  const nameOf = (code: ModuleCode) => productOf[code] ?? tClients(`service.${code}`);
  const priceText = (code: ModuleCode) => {
    const price = prices[code];
    return price && price.price_minor > 0 ? moneyText([{ currency: price.currency, minor: price.price_minor }], locale) : t("notSet");
  };
  const edit = (what: Editing, testId: string) => (
    <button type="button" className="pf-btn" onClick={() => setEditing(what)} data-testid={testId}>
      {tFile("edit")}
    </button>
  );

  return (
    <PfPanel title={t("title")} data-testid="collection-settings">
      <div className="pf-pad">
        <PfDetail label={t("sender")} hint={t("senderHint")} action={edit("sender", "edit-sender")}>
          {sender?.name ?? t("notSet")}
        </PfDetail>
        <PfDetail
          label={t("auto")}
          hint={t("autoHint")}
          action={
            <PfSwitch
              on={reminders.enabled}
              label={t("auto")}
              disabled={busy}
              onChange={(enabled) => void flip({ reminders: { ...reminders, enabled } })}
              data-testid="reminders-switch"
            />
          }
        />
        <PfDetail label={t("phone")} hint={t("phoneHint")} action={edit("phone", "edit-phone")}>
          {reminders.owner_phone ? <span dir="ltr">{reminders.owner_phone}</span> : t("notSet")}
        </PfDetail>
        <PfDetail
          label={t("test")}
          hint={t("testHint")}
          action={
            <button type="button" className="pf-btn" disabled={busy || !reminders.sender_academy_id || !reminders.owner_phone} onClick={() => void test()} data-testid="reminders-test">
              {t("send")}
            </button>
          }
        />
        <PfDetail
          label={tMethod("INSTAPAY")}
          hint={t("payHint")}
          action={
            <span className="pf-acts">
              {edit("instapay", "edit-instapay")}
              <PfSwitch
                on={pay.INSTAPAY.enabled}
                label={tMethod("INSTAPAY")}
                disabled={busy}
                onChange={(enabled) => void flip({ pay: { ...pay, INSTAPAY: { ...pay.INSTAPAY, enabled } } })}
                data-testid="instapay-switch"
              />
            </span>
          }
        >
          {pay.INSTAPAY.handle ? <span dir="ltr">{pay.INSTAPAY.handle}</span> : t("notSet")}
        </PfDetail>
        <PfDetail
          label={tMethod("VODAFONE_CASH")}
          hint={t("payHint")}
          action={
            <span className="pf-acts">
              {edit("vodafone", "edit-vodafone")}
              <PfSwitch
                on={pay.VODAFONE_CASH.enabled}
                label={tMethod("VODAFONE_CASH")}
                disabled={busy}
                onChange={(enabled) => void flip({ pay: { ...pay, VODAFONE_CASH: { ...pay.VODAFONE_CASH, enabled } } })}
                data-testid="vodafone-switch"
              />
            </span>
          }
        >
          {pay.VODAFONE_CASH.number ? <span dir="ltr">{pay.VODAFONE_CASH.number}</span> : t("notSet")}
        </PfDetail>
        {modules.map((code) => (
          <PfDetail key={code} label={t("price", { product: nameOf(code) })} action={edit({ price: code }, `edit-price-${code}`)}>
            {priceText(code)}
          </PfDetail>
        ))}
      </div>

      {editing === "sender" && (
        <PfFormDialog
          title={t("sender")}
          explain={senders.length === 0 ? t("noSenders") : t("senderExplain")}
          fields={[
            {
              name: "sender",
              label: t("senderField"),
              type: "select",
              optional: true,
              value: reminders.sender_academy_id ?? "",
              options: [{ value: "", label: t("notSet") }, ...senders.map((client) => ({ value: client.id, label: client.name }))],
            },
          ]}
          submit={tFile("saveChanges")}
          onSubmit={({ sender }) => save({ reminders: { ...reminders, sender_academy_id: sender || null } })}
          onClose={() => setEditing(null)}
          data-testid="settings-form"
        />
      )}
      {editing === "phone" && (
        <PfFormDialog
          title={t("phone")}
          explain={t("phoneExplain")}
          fields={[{ name: "phone", label: tFile("field.phone"), type: "tel", dir: "ltr", optional: true, value: reminders.owner_phone ?? "", maxLength: 20 }]}
          submit={tFile("saveChanges")}
          onSubmit={({ phone }) => save({ reminders: { ...reminders, owner_phone: phone || null } })}
          onClose={() => setEditing(null)}
          data-testid="settings-form"
        />
      )}
      {editing === "instapay" && (
        <PfFormDialog
          title={tMethod("INSTAPAY")}
          explain={t("payExplain")}
          fields={[{ name: "handle", label: t("handle"), dir: "ltr", optional: true, value: pay.INSTAPAY.handle ?? "" }]}
          submit={tFile("saveChanges")}
          onSubmit={({ handle }) => save({ pay: { ...pay, INSTAPAY: { ...pay.INSTAPAY, handle } } })}
          onClose={() => setEditing(null)}
          data-testid="settings-form"
        />
      )}
      {editing === "vodafone" && (
        <PfFormDialog
          title={tMethod("VODAFONE_CASH")}
          explain={t("payExplain")}
          fields={[{ name: "number", label: t("number"), type: "tel", dir: "ltr", optional: true, value: pay.VODAFONE_CASH.number ?? "", maxLength: 20 }]}
          submit={tFile("saveChanges")}
          onSubmit={({ number }) => save({ pay: { ...pay, VODAFONE_CASH: { ...pay.VODAFONE_CASH, number } } })}
          onClose={() => setEditing(null)}
          data-testid="settings-form"
        />
      )}
      {typeof editing === "object" && editing !== null && (
        <PfFormDialog
          title={t("price", { product: nameOf(editing.price) })}
          explain={t("priceExplain")}
          fields={[
            { name: "price", label: t("monthly"), type: "number", min: 0, optional: true, value: prices[editing.price]?.price_minor ? fromMinor(prices[editing.price]!.price_minor) : "" },
            {
              name: "currency",
              label: t("currency"),
              type: "select",
              value: prices[editing.price]?.currency ?? "EGP",
              options: FINANCE_CURRENCIES.map((code) => ({ value: code, label: code })),
            },
          ]}
          submit={tFile("saveChanges")}
          onSubmit={({ price, currency }) => {
            const minor = price === "" ? 0 : toMinor(price ?? "");
            if (minor === null) throw new Error(t("priceWrong"));
            return save({ prices: { ...prices, [editing.price]: { price_minor: minor, currency: currency ?? "EGP" } } });
          }}
          onClose={() => setEditing(null)}
          data-testid="settings-form"
        />
      )}
    </PfPanel>
  );
}
