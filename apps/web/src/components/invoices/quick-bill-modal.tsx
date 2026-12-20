"use client";

import { CheckCircle2, ExternalLink, Link2, Loader2, MessageSquare, Send, Users } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { DueDateField } from "@/components/invoices/due-date";
import { CopyButton, waLink } from "@/components/invoices/invoice-detail-modal";
import { useInvoiceUrl } from "@/components/invoices/use-invoice-url";
import { AlertBanner } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { Modal } from "@/components/ui/modal";
import {
  ApiError,
  billPayMessage,
  createQuickBill,
  getAcademyProfile,
  listGuardians,
  listLessonPackages,
  listStudents,
  type GuardianRow,
  type LessonPackageRow,
  sendInvoicePaymentLink,
  type InvoiceSendLinkResult,
} from "@/lib/api";
import { fetchRoster } from "@/lib/roster";
import { formatMoney } from "@/lib/money";
import { useAcademyDefaults } from "@/lib/academy-defaults";
import { useCapability } from "@/lib/capabilities";
import { listSubscriptions, type SubscriptionRow } from "@/lib/subscriptions-api";
import { cn } from "@/lib/utils";

type PayerMode = "student" | "guardian" | "name";

/** Every family, page by page — the list endpoint caps a page at 100, and a parent must never be cut off. */
async function allGuardians(): Promise<GuardianRow[]> {
  const out: GuardianRow[] = [];
  for (let page = 1; ; page++) {
    const res = await listGuardians({ page, pageSize: 100, sort: "name" });
    out.push(...res.rows);
    if (res.rows.length === 0 || out.length >= res.total) return out;
  }
}

/** Common currencies offered in the form (ISO 4217). The student's own currency is added if missing. */
const CURRENCIES = ["EGP", "SAR", "AED", "USD", "CAD", "AUD", "EUR", "GBP", "JOD", "KWD", "QAR", "BHD", "OMR", "TRY"];

/** Major-unit string → integer minor units (2-decimal currencies, like money.ts). */
function toMinor(major: string): number {
  const n = parseFloat(major);
  return Number.isFinite(n) ? Math.round(n * 100) : 0;
}

const inputClass =
  "border-input bg-background placeholder:text-muted-foreground focus:border-primary focus:ring-primary/15 w-full rounded-lg border px-3 py-2 text-sm outline-none transition-colors focus:ring-3 disabled:opacity-50";
const labelClass = "mb-1 block text-sm font-medium";

export interface QuickBillModalProps {
  open: boolean;
  onClose: () => void;
  /** Fires once the bill exists — the list behind the modal can refresh. */
  onCreated: (invoiceId: string) => void;
  /** Open the full bill (detail modal) from the success step. */
  onView: (invoiceId: string) => void;
}

/**
 * The basic custom bill: pick a student, a guardian (the family's bill — their children are listed
 * under the pick) OR type a name, then amount + currency + description, and get the payment link
 * straight away (on the academy's own address). The bill is an OPEN manual invoice for the current
 * month, so it is payable the moment the link is shared.
 */
export function QuickBillModal({ open, onClose, onCreated, onView }: QuickBillModalProps) {
  const t = useTranslations("invoices.quick");
  const tInv = useTranslations("invoices");
  const tSubs = useTranslations("subscriptions");
  const locale = useLocale();
  const invoiceUrl = useInvoiceUrl();
  /**
   * The chosen student's package with money still owed on it, if any. An academy paid up front
   * reaches for a quick bill out of habit when a block renews — but that block already raised its
   * own bill, and a second one for the same money leaves the package "unpaid" after the family
   * pays the hand-made one. So the modal says so and hands over the package's own link instead.
   */
  const [duePackage, setDuePackage] = useState<LessonPackageRow | null>(null);
  // A centre's blocks are subscriptions (docs/centre-profile/01): the same question, read from
  // their own table. The note names the block owed; its bill is reached from the subscriptions page.
  const centre = useCapability("centre");
  const [dueSubscription, setDueSubscription] = useState<SubscriptionRow | null>(null);

  const [mode, setMode] = useState<PayerMode>("student");
  const [students, setStudents] = useState<ComboboxOption[]>([]);
  const [studentCurrency, setStudentCurrency] = useState<Record<string, string>>({});
  const [defaultCurrency, setDefaultCurrency] = useState("EGP");

  const [studentId, setStudentId] = useState("");
  // Families load the first time the guardian tab is opened — most bills never need them.
  const [guardians, setGuardians] = useState<GuardianRow[] | null>(null);
  const [guardianId, setGuardianId] = useState("");
  const [payerName, setPayerName] = useState("");
  const [amount, setAmount] = useState("");
  // The academy's own defaults (Settings → Academy) open the pickers; the form can still change them.
  const defaults = useAcademyDefaults();
  const [currency, setCurrency] = useState(defaults.currency || "EGP");
  const [description, setDescription] = useState("");
  // The pay-by date ("" = none): the bill is then chased the day after it, not a day after raising.
  const [dueOn, setDueOn] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<{ id: string; url: string; totalMinor: number; currency: string; message?: string | null; reused?: boolean } | null>(null);

  const [sending, setSending] = useState(false);
  const [sendResult, setSendResult] = useState<InvoiceSendLinkResult | null>(null);

  // Students + the academy's default currency, once per open.
  useEffect(() => {
    if (!open) return;
    let cancelled = false;

    void fetchRoster(listStudents)
      .then((res) => {
        if (cancelled) return;
        setStudents(
          res.rows.map((s) => ({ value: s.id, label: s.full_name, sublabel: s.price_currency ?? undefined })),
        );
        setStudentCurrency(Object.fromEntries(res.rows.map((s) => [s.id, s.price_currency ?? ""])));
      })
      .catch(() => {});

    void getAcademyProfile()
      .then((res) => {
        if (cancelled || !res.academy.default_currency) return;
        setDefaultCurrency(res.academy.default_currency);
        setCurrency((c) => (c === "EGP" ? res.academy.default_currency : c));
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open || mode !== "guardian" || guardians !== null) return;
    let cancelled = false;
    void allGuardians()
      .then((rows) => !cancelled && setGuardians(rows))
      .catch(() => !cancelled && setGuardians([]));
    return () => {
      cancelled = true;
    };
  }, [open, mode, guardians]);

  const guardian = guardians?.find((g) => g.id === guardianId) ?? null;
  const children = guardian?.children ?? [];
  // A child's name finds their parent: the picker searches the sublabel too.
  const guardianOptions: ComboboxOption[] = (guardians ?? []).map((g) => ({
    value: g.id,
    label: g.full_name,
    sublabel: (g.children ?? []).map((c) => c.full_name).join("، ") || undefined,
  }));

  // Picking a student (or a family) pre-fills their billing currency; it stays editable.
  useEffect(() => {
    const c = studentCurrency[studentId];
    if (studentId && c) setCurrency(c);
  }, [studentId, studentCurrency]);
  useEffect(() => {
    if (guardian?.currency) setCurrency(guardian.currency);
  }, [guardian]);

  // Does this student — or any child of this family — already have a package bill waiting? (A role
  // without package.read simply never sees the note.)
  const checkIds = mode === "student" ? (studentId ? [studentId] : []) : mode === "guardian" ? children.map((c) => c.id) : [];
  const checkKey = checkIds.join(",");
  useEffect(() => {
    setDuePackage(null);
    setDueSubscription(null);
    if (!open || checkKey === "") return;
    let cancelled = false;
    if (centre) {
      void Promise.all(checkKey.split(",").map((id) => listSubscriptions({ student_id: id, view: "due" })))
        .then((all) => {
          if (cancelled) return;
          setDueSubscription(all.flatMap((res) => res.rows).find((r) => r.outstanding_minor > 0) ?? null);
        })
        .catch(() => {});
    } else {
      void Promise.all(checkKey.split(",").map((id) => listLessonPackages({ student_id: id, scope: "due" })))
        .then((all) => {
          if (cancelled) return;
          const due = all.flatMap((res) => res.packages);
          setDuePackage(due.find((p) => p.invoice_token !== null && p.outstanding_minor > 0) ?? null);
        })
        .catch(() => {});
    }
    return () => {
      cancelled = true;
    };
  }, [open, checkKey, centre]);

  const reset = useCallback(() => {
    setMode("student");
    setStudentId("");
    setGuardianId("");
    setPayerName("");
    setAmount("");
    setCurrency(defaultCurrency);
    setDescription("");
    setDueOn("");
    setError(null);
    setCreated(null);
    setSendResult(null);
  }, [defaultCurrency]);

  const handleClose = useCallback(() => {
    if (submitting || sending) return;
    reset();
    onClose();
  }, [submitting, sending, reset, onClose]);

  const amountMinor = toMinor(amount);
  const payerOk =
    mode === "student" ? studentId !== "" : mode === "guardian" ? guardianId !== "" : payerName.trim().length > 0;
  const canSubmit = payerOk && amountMinor > 0 && currency !== "" && description.trim().length > 0;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!canSubmit) {
      setError(t("validation"));
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const base = { amount_minor: amountMinor, currency, description: description.trim(), ...(dueOn ? { due_on: dueOn } : {}) };
      const res = await createQuickBill(
        mode === "student"
          ? { ...base, student_id: studentId }
          : mode === "guardian"
            ? { ...base, guardian_id: guardianId }
            : { ...base, payer_name: payerName.trim() },
      );
      setCreated({ id: res.id, url: res.url, totalMinor: amountMinor, currency, message: billPayMessage(res.pay_message, locale) });
      onCreated(res.id);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSend() {
    if (!created) return;
    setSending(true);
    setError(null);
    try {
      setSendResult(await sendInvoicePaymentLink(created.id, locale));
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSending(false);
    }
  }

  const currencyOptions = currency && !CURRENCIES.includes(currency) ? [currency, ...CURRENCIES] : CURRENCIES;

  // ── Step 2: the link ────────────────────────────────────────────────────────
  if (created) {
    return (
      <Modal
        open={open}
        onClose={handleClose}
        title={created.reused ? t("packageBillTitle") : t("doneTitle")}
        description={t("doneSubtitle")}
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => { const id = created.id; reset(); onView(id); }}>
              {t("viewBill")}
            </Button>
            <Button type="button" size="sm" onClick={handleClose}>
              {t("done")}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
            <CheckCircle2 className="size-6 shrink-0 text-emerald-600" aria-hidden />
            <div className="min-w-0">
              <p className="text-sm font-medium">{created.reused ? t("packageBillDue") : t("created")}</p>
              <p className="text-lg font-bold tabular-nums">
                {formatMoney({ amount: created.totalMinor, currency: created.currency }, locale)}
              </p>
            </div>
          </div>

          <div>
            <label className={labelClass}>{t("link")}</label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <div className="bg-muted/40 flex min-w-0 flex-1 items-center gap-2 rounded-lg border px-3 py-2">
                <Link2 className="text-muted-foreground size-4 shrink-0" aria-hidden />
                <span className="truncate font-mono text-xs" dir="ltr" data-testid="quick-bill-link">
                  {created.url}
                </span>
              </div>
              <div className="flex gap-2">
                <CopyButton
                  value={created.message ?? created.url}
                  label={created.message ? tInv("copyMessage") : tInv("copyLink")}
                  copiedLabel={tInv("copied")}
                />
                <a
                  href={created.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
                  aria-label={t("openLink")}
                >
                  <ExternalLink className="size-3.5" aria-hidden />
                </a>
              </div>
            </div>
          </div>

          {sendResult === null ? (
            <Button type="button" variant="outline" className="w-full" onClick={() => void handleSend()} disabled={sending}>
              {sending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
              {t("sendWhatsApp")}
            </Button>
          ) : sendResult.sent ? (
            <p className="text-sm font-medium text-emerald-600">{t("sent")}</p>
          ) : (
            // No connected WhatsApp (or no number on file): hand over the message to send by hand.
            <div className="bg-muted/30 space-y-2 rounded-xl border p-3">
              <pre className="bg-card/60 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg border p-2.5 text-xs leading-relaxed">
                {sendResult.message}
              </pre>
              <div className="flex flex-wrap items-center gap-2">
                <CopyButton value={sendResult.message} label={tInv("copyMessage")} copiedLabel={tInv("copied")} />
                <a
                  href={
                    sendResult.phone
                      ? waLink(sendResult.phone, sendResult.message)
                      : `https://wa.me/?text=${encodeURIComponent(sendResult.message)}`
                  }
                  target="_blank"
                  rel="noopener noreferrer"
                  className={cn(buttonVariants({ size: "sm" }))}
                >
                  <MessageSquare className="size-3.5" aria-hidden />
                  {tInv("openInWhatsApp")}
                </a>
              </div>
            </div>
          )}

          {error && <AlertBanner variant="error" message={error} onDismiss={() => setError(null)} />}
        </div>
      </Modal>
    );
  }

  // ── Step 1: the form ────────────────────────────────────────────────────────
  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={t("title")}
      description={t("subtitle")}
      footer={
        <>
          <Button type="button" variant="outline" size="sm" onClick={handleClose} disabled={submitting}>
            {tInv("cancel")}
          </Button>
          <Button type="submit" form="quick-bill-form" size="sm" disabled={submitting || !canSubmit}>
            {submitting ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Link2 className="size-3.5" aria-hidden />}
            {submitting ? tInv("saving") : t("create")}
          </Button>
        </>
      }
    >
      <form id="quick-bill-form" onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
        {/* Who pays: a listed student, a family, or a name typed by hand */}
        <div>
          <label className={labelClass}>{t("payer")}</label>
          <div role="tablist" aria-label={t("payer")} className="mb-2 flex gap-1 rounded-xl border bg-muted/40 p-1">
            {(["student", "guardian", "name"] as const).map((m) => (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                data-testid={`quick-mode-${m}`}
                onClick={() => {
                  setMode(m);
                  setError(null);
                }}
                className={cn(
                  "flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition-all",
                  mode === m
                    ? "bg-card text-foreground shadow-sm ring-1 ring-black/5"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {t(`mode_${m}`)}
              </button>
            ))}
          </div>
          {mode === "student" ? (
            <Combobox
              options={students}
              value={studentId}
              onChange={setStudentId}
              placeholder={t("studentSelect")}
              searchPlaceholder={t("studentSearch")}
              disabled={submitting}
              data-testid="quick-student"
            />
          ) : mode === "guardian" ? (
            <>
              <Combobox
                options={guardianOptions}
                value={guardianId}
                onChange={setGuardianId}
                placeholder={guardians === null ? t("guardianLoading") : t("guardianSelect")}
                searchPlaceholder={t("guardianSearch")}
                disabled={submitting || guardians === null}
                data-testid="quick-guardian"
              />
              {guardian !== null && (
                <div className="bg-muted/30 mt-2 rounded-xl border p-3" data-testid="quick-guardian-children">
                  <p className="text-muted-foreground mb-2 flex items-center gap-1.5 text-xs font-medium">
                    <Users className="size-3.5" aria-hidden />
                    {t("children", { n: children.length })}
                  </p>
                  {children.length === 0 ? (
                    <p className="text-muted-foreground text-sm">{t("noChildren")}</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {children.map((c) => (
                        <span key={c.id} className="bg-card rounded-full border px-2.5 py-0.5 text-sm">
                          {c.full_name}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </>
          ) : (
            <input
              type="text"
              value={payerName}
              onChange={(e) => setPayerName(e.target.value)}
              placeholder={t("namePlaceholder")}
              maxLength={120}
              disabled={submitting}
              className={inputClass}
              data-testid="quick-name"
            />
          )}
        </div>

        {dueSubscription !== null && (
          <div className="flex flex-col gap-2 rounded-xl border border-amber-400/60 bg-amber-500/10 p-3 text-sm sm:flex-row sm:items-center sm:justify-between" data-testid="quick-subscription-due">
            <p className="text-amber-900 dark:text-amber-200">
              {tSubs("quickBill.note", { label: dueSubscription.label, amount: formatMoney({ amount: dueSubscription.outstanding_minor, currency: dueSubscription.currency }, locale) })}
            </p>
            <a href="/subscriptions?view=due" className={cn(buttonVariants({ variant: "outline", size: "sm" }), "shrink-0")} data-testid="quick-open-subscription">
              {tSubs("quickBill.open")}
            </a>
          </div>
        )}

        {duePackage !== null && duePackage.invoice_token !== null && (
          <div
            className="flex flex-col gap-2 rounded-xl border border-amber-400/60 bg-amber-500/10 p-3 text-sm sm:flex-row sm:items-center sm:justify-between"
            data-testid="quick-package-due"
          >
            <p className="text-amber-900 dark:text-amber-200">
              {t("packageBillNote", {
                n: duePackage.sequence_no,
                amount: formatMoney({ amount: duePackage.outstanding_minor, currency: duePackage.currency }, locale),
              })}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="shrink-0"
              data-testid="quick-use-package-bill"
              onClick={() => {
                const token = duePackage.invoice_token;
                if (token === null) return;
                setCreated({
                  id: duePackage.invoice_id ?? "",
                  url: invoiceUrl(token),
                  totalMinor: duePackage.outstanding_minor,
                  currency: duePackage.currency,
                  reused: true,
                });
              }}
            >
              {t("usePackageBill")}
            </Button>
          </div>
        )}

        {/* Amount + currency */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label className={labelClass}>{t("amount")}</label>
            <input
              type="number"
              inputMode="decimal"
              min={0}
              step={0.01}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="0.00"
              disabled={submitting}
              className={cn(inputClass, "tabular-nums")}
              data-testid="quick-amount"
            />
          </div>
          <div>
            <label className={labelClass}>{tInv("currency")}</label>
            <select
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              disabled={submitting}
              className={inputClass}
              data-testid="quick-currency"
            >
              {currencyOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className={labelClass}>{tInv("liDescription")}</label>
          <input
            type="text"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder={t("descriptionPlaceholder")}
            maxLength={500}
            disabled={submitting}
            className={inputClass}
            data-testid="quick-description"
          />
        </div>

        <DueDateField value={dueOn} onChange={setDueOn} disabled={submitting} idPrefix="quick-due" />

        {amountMinor > 0 && (
          <div className="flex items-center justify-between border-t pt-3">
            <span className="text-sm font-medium">{tInv("total")}</span>
            <span className="text-lg font-bold tabular-nums">
              {formatMoney({ amount: amountMinor, currency: currency || defaultCurrency }, locale)}
            </span>
          </div>
        )}

        {error && <AlertBanner variant="error" message={error} onDismiss={() => setError(null)} />}
      </form>
    </Modal>
  );
}
