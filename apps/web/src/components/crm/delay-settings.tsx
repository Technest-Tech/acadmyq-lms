"use client";

import { CalendarClock, ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { configureSales, type LeadDelays } from "@/lib/api";
import styles from "./forms.module.css";

function DelayField({
  name,
  initial,
}: {
  name: keyof LeadDelays;
  initial: number;
}) {
  const t = useTranslations("crm.work");
  const [unit, setUnit] = useState(
    initial % 1440 === 0 ? 1440 : initial % 60 === 0 ? 60 : 1,
  );
  const [amount, setAmount] = useState(String(initial / unit));
  return (
    <div className={styles.delay}>
      <label>
        {t(`delay.${name}`)}
        <input
          type="number"
          dir="ltr"
          inputMode="numeric"
          required
          min={1}
          max={Math.floor(43200 / unit)}
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
        />
      </label>
      <div className="relative">
        <select
          aria-label={t("fields.unit", { field: t(`delay.${name}`) })}
          value={unit}
          onChange={(e) => setUnit(Number(e.target.value))}
        >
          {[1, 60, 1440].map((n, i) => (
            <option value={n} key={n}>
              {t(
                i === 0
                  ? "fields.minutes"
                  : i === 1
                    ? "fields.hours"
                    : "fields.days",
              )}
            </option>
          ))}
        </select>
        <ChevronDown size={16} aria-hidden="true" />
      </div>
      <input type="hidden" name={name} value={Number(amount) * unit} />
    </div>
  );
}
export function DelaySettings({
  initial,
  onSaved,
}: {
  initial: LeadDelays;
  onSaved: () => void;
}) {
  const t = useTranslations("crm.work");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function save(values: LeadDelays) {
    setBusy(true);
    setFailed(false);
    try {
      await configureSales(values);
      onSaved();
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className={styles.form}
      onSubmit={(e) => {
        e.preventDefault();
        const fields = new FormData(e.currentTarget);
        const values = { ...initial };
        for (const key of Object.keys(values) as (keyof LeadDelays)[])
          values[key] = Number(fields.get(key));
        void save(values);
      }}
    >
      <p>{t("settingsHint")}</p>
      {(Object.keys(initial) as (keyof LeadDelays)[]).map((key) => (
        <DelayField key={key} name={key} initial={initial[key]} />
      ))}
      {failed && (
        <p role="alert" className="text-destructive text-sm">
          {t("error")}
        </p>
      )}
      <button className={styles.primary} disabled={busy}>
        <CalendarClock size={18} />
        {t("saveChanges")}
      </button>
    </form>
  );
}
