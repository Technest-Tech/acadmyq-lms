"use client";

import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useId, useState, type FormEvent, type ReactNode } from "react";
import { errorMessage } from "@/components/finance/finance-format";
import { PfDialog } from "./parts";

export interface PfField {
  name: string;
  label: string;
  type?: "text" | "number" | "email" | "tel" | "date" | "password" | "area" | "select";
  value?: string;
  options?: readonly { value: string; label: string }[];
  hint?: string;
  optional?: boolean;
  min?: number;
  max?: number;
  minLength?: number;
  maxLength?: number;
  dir?: "ltr";
  autoComplete?: string;
}

/**
 * The design's one dialog for a small change: a word about what it does, its fields, cancel and do. With no
 * fields it is the "are you sure" of an action. `onSubmit` throws to say what went wrong; the dialog stays open
 * with what was typed, and closes only once the change is made.
 */
export function PfFormDialog({
  title,
  explain,
  fields = [],
  more,
  submit,
  back,
  danger = false,
  onSubmit,
  onClose,
  children,
  ...rest
}: {
  title: string;
  explain?: ReactNode;
  fields?: readonly PfField[];
  /** What can wait, folded under its name. */
  more?: { label: string; fields: readonly PfField[] };
  submit: string;
  /** Says something else than "cancel" to leave, where the action itself is a cancelling. */
  back?: string;
  danger?: boolean;
  onSubmit: (values: Record<string, string>) => Promise<unknown>;
  onClose: () => void;
  children?: ReactNode;
  "data-testid"?: string;
}) {
  const t = useTranslations("platform.form");
  const id = useId();
  const asked = [...fields, ...(more?.fields ?? [])];
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(asked.map((f) => [f.name, f.value ?? ""])));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const send = async (e: FormEvent) => {
    e.preventDefault();
    const clean = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.trim()]));
    if (asked.some((f) => !f.optional && clean[f.name] === "")) {
      setError(t("missing"));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSubmit(clean);
      onClose();
    } catch (e) {
      setError(errorMessage(e, t("failed")));
      setBusy(false);
    }
  };

  const field = (f: PfField) => {
    const common = {
      id: `${id}-${f.name}`,
      name: f.name,
      value: values[f.name] ?? "",
      required: !f.optional,
      onChange: (e: { target: { value: string } }) => {
        setValues((v) => ({ ...v, [f.name]: e.target.value }));
        setError(null);
      },
    };
    return (
      <label key={f.name} className="pf-field" htmlFor={common.id}>
        {f.label}
        {f.type === "select" ? (
          <select {...common}>
            {f.options?.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        ) : f.type === "area" ? (
          <textarea {...common} rows={3} maxLength={f.maxLength ?? 500} />
        ) : (
          <input
            {...common}
            type={f.type ?? "text"}
            min={f.min}
            max={f.max}
            minLength={f.minLength}
            maxLength={f.maxLength ?? 180}
            dir={f.dir}
            autoComplete={f.autoComplete ?? "off"}
          />
        )}
        {f.hint !== undefined && <small>{f.hint}</small>}
      </label>
    );
  };

  return (
    // What was typed is not thrown away by a press beside the card.
    <PfDialog title={title} onClose={onClose} keepOpen={asked.some((f) => values[f.name] !== (f.value ?? ""))} data-testid={rest["data-testid"]}>
      <form onSubmit={send} noValidate>
        <div className="pf-fields">
          {explain !== undefined && explain !== null && <div className="pf-explain">{explain}</div>}
          {fields.map(field)}
          {more !== undefined && (
            <details className="pf-fold">
              <summary>
                {more.label}
                <ChevronDown size={16} aria-hidden />
              </summary>
              <div className="pf-fields" style={{ paddingInline: 0, paddingTop: 0 }}>
                {more.fields.map(field)}
              </div>
            </details>
          )}
          {children}
          {error !== null && (
            <p className="pf-warn" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="pf-foot">
          <button type="button" className="pf-btn" onClick={onClose}>
            {back ?? t("cancel")}
          </button>
          <button type="submit" className={danger ? "pf-btn pf-danger" : "pf-btn pf-primary"} disabled={busy} data-testid="form-submit">
            {busy ? t("saving") : submit}
          </button>
        </div>
      </form>
    </PfDialog>
  );
}
