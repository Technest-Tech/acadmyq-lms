"use client";

import { academyTimeZone } from "@/lib/academy-clock";
import {
  Check,
  Copy,
  ExternalLink,
  Link2,
  Loader2,
  MessageSquare,
  Trash2,
  Undo2,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { MethodBadge, dayLabel } from "@/components/accounting/accounting-ui";
import { ReceiptDetailModal } from "@/components/accounting/receipt-detail-modal";
import { BillStateBadge } from "@/components/invoices/bill-state";
import { DeleteInvoiceModal } from "@/components/invoices/delete-invoice-modal";
import { DueDateChip, DueDateField } from "@/components/invoices/due-date";
import { MarkPaidModal } from "@/components/invoices/mark-paid-modal";
import { UndoPaymentModal } from "@/components/invoices/undo-payment-modal";
import { useInvoiceUrl } from "@/components/invoices/use-invoice-url";
import { AlertBanner } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import type { ReceiptMethod } from "@/lib/accounting-api";
import {
  ApiError,
  apiFetch,
  billPayMessage,
  sendInvoicePaymentLink,
  setInvoiceDueOn,
  type BillPayMessage,
  type InvoiceSendLinkResult,
} from "@/lib/api";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

// ── API shapes ─────────────────────────────────────────────────────────────────

export interface InvoiceLineItem {
  id: string;
  session_id: string | null;
  session_date: string | null;
  student_name: string | null;
  description: string;
  amount_minor: number;
  currency: string;
  session_status: string | null;
  duration_minutes: number | null;
  teacher_name: string | null;
}

export interface InvoiceDetail {
  id: string;
  kind?: "AUTO" | "MANUAL";
  /** The academy-local day a hand-made bill is to be paid by, if one was set. */
  due_on?: string | null;
  payer_name: string;
  payer_type: "GUARDIAN" | "STUDENT";
  payer_phone: string | null;
  period_month: number;
  period_year: number;
  status: "OPEN" | "CLOSED" | "PAID" | "PARTIALLY_PAID" | "VOID";
  total_minor: number;
  subtotal_minor: number;
  amount_paid_minor: number;
  currency: string;
  public_token: string;
  payment_method: string | null;
  payment_reason: string | null;
  closed_at: string | null;
  paid_at: string | null;
  sent_at: string | null;
  sent_channel: string | null;
  created_at: string;
  /** The family the bill belongs to — the parent even when it is addressed to one child. */
  guardian_name?: string | null;
  /** The children the bill is for. */
  children?: string[];
  /** A hand-made bill still unpaid a day after it was raised. */
  needs_follow_up?: boolean;
  /** A custom bill nothing is paid on and nothing stands behind — it can be deleted. */
  can_delete?: boolean;
  /** The desk recorded its payment by hand and may take it back. */
  can_undo_payment?: boolean;
  /** The ready WhatsApp message of a hand-made bill still owed; null on any other bill. */
  pay_message?: BillPayMessage | null;
}

interface InvoiceDetailResponse {
  invoice: InvoiceDetail;
  lineItems: InvoiceLineItem[];
  /** The receipts that paid it — only for an academy on receipts (accounting), else null. */
  receipts?: InvoiceReceipt[] | null;
}

interface InvoiceReceipt {
  id: string;
  number: string;
  received_on: string;
  method: ReceiptMethod;
  reference: string | null;
  amount_minor: number;
  /** What of the receipt went to THIS invoice. */
  applied_minor: number;
  currency: string;
}

// ── Copy-to-clipboard button ────────────────────────────────────────────────────

export function CopyButton({
  value,
  label,
  copiedLabel,
  icon: Icon = Copy,
}: {
  value: string;
  label: string;
  copiedLabel: string;
  icon?: typeof Copy;
}) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard blocked — no-op */
    }
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => void copy()}
    >
      {copied ? (
        <Check className="size-3.5 text-emerald-600" aria-hidden />
      ) : (
        <Icon className="size-3.5" aria-hidden />
      )}
      {copied ? copiedLabel : label}
    </Button>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

export interface InvoiceDetailModalProps {
  invoiceId: string | null;
  onClose: () => void;
}

/** Digits-only phone for a wa.me deep link (drops +, spaces, dashes). */
export function waLink(phone: string, message: string): string {
  const digits = phone.replace(/\D/g, "");
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

/** One lesson group (a single child's lessons within a guardian invoice). */
interface LessonGroup {
  student: string;
  lines: InvoiceLineItem[];
  subtotal: number;
}

/**
 * Groups line items by student, preserving first-seen order. Used to break a
 * guardian's invoice into per-child sections when more than one child is billed.
 */
function groupByStudent(items: InvoiceLineItem[]): LessonGroup[] {
  const map = new Map<string, LessonGroup>();
  for (const li of items) {
    const key = li.student_name ?? "—";
    const group = map.get(key);
    if (group) {
      group.lines.push(li);
      group.subtotal += li.amount_minor;
    } else {
      map.set(key, { student: key, lines: [li], subtotal: li.amount_minor });
    }
  }
  return Array.from(map.values());
}

/** Two-letter initials for a child avatar (first + last word, single-word fallback). */
function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  const first = parts[0];
  if (!first) return "—";
  const last = parts[parts.length - 1] ?? first;
  if (parts.length === 1) return first.slice(0, 2).toUpperCase();
  return ((first[0] ?? "") + (last[0] ?? "")).toUpperCase();
}

/** Subtle, distinct avatar tints cycled per child so each section reads as its own. */
const CHILD_ACCENTS = [
  "bg-blue-100 text-blue-700 dark:bg-blue-950/50 dark:text-blue-300",
  "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300",
  "bg-violet-100 text-violet-700 dark:bg-violet-950/50 dark:text-violet-300",
  "bg-amber-100 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300",
  "bg-rose-100 text-rose-700 dark:bg-rose-950/50 dark:text-rose-300",
  "bg-cyan-100 text-cyan-700 dark:bg-cyan-950/50 dark:text-cyan-300",
] as const;

/**
 * One child's lessons rendered as a self-contained card: an avatar + name + lesson
 * count header with the child's subtotal, over a compact lessons table. Used for
 * guardian invoices spanning more than one child so each child reads cleanly
 * instead of being buried in section-header rows of a single flat table (#7).
 */
function ChildLessonsCard({
  group,
  currency,
  accentIndex,
}: {
  group: LessonGroup;
  currency: string;
  accentIndex: number;
}) {
  const t = useTranslations("invoices");
  const locale = useLocale();
  return (
    <div className="bg-card overflow-hidden rounded-xl border shadow-sm">
      {/* Child header */}
      <div className="bg-muted/30 flex items-center gap-3 border-b px-4 py-3">
        <span
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-full text-xs font-bold",
            CHILD_ACCENTS[accentIndex % CHILD_ACCENTS.length],
          )}
          aria-hidden
        >
          {initials(group.student)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{group.student}</p>
          <p className="text-muted-foreground text-xs">
            {t("liLessonsCount", { count: group.lines.length })}
          </p>
        </div>
        <div className="text-end">
          <p className="text-muted-foreground text-[10px] font-medium uppercase tracking-wide">
            {t("liGroupSubtotal")}
          </p>
          <p className="text-sm font-bold tabular-nums">
            {formatMoney({ amount: group.subtotal, currency }, locale)}
          </p>
        </div>
      </div>
      {/* Lessons — five columns are wider than a phone's sheet, so the table pans sideways there. */}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[30rem] text-sm">
          <thead>
            <tr className="text-muted-foreground bg-muted/10 border-b">
              <th className="px-4 py-2 text-start text-[11px] font-semibold uppercase tracking-wide">
                {t("liDate")}
              </th>
              <th className="px-4 py-2 text-start text-[11px] font-semibold uppercase tracking-wide">
                {t("liTeacher")}
              </th>
              <th className="px-4 py-2 text-start text-[11px] font-semibold uppercase tracking-wide">
                {t("liStatus")}
              </th>
              <th className="px-4 py-2 text-end text-[11px] font-semibold uppercase tracking-wide">
                {t("liDuration")}
              </th>
              <th className="px-4 py-2 text-end text-[11px] font-semibold uppercase tracking-wide">
                {t("liAmount")}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {group.lines.map((li) => (
              <LessonRow key={li.id} li={li} showStudent={false} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** A single lesson row in the line-items table. */
function LessonRow({
  li,
  showStudent,
}: {
  li: InvoiceLineItem;
  showStudent: boolean;
}) {
  const t = useTranslations("invoices");
  const tStatus = useTranslations("scheduling.status");
  const locale = useLocale();
  const dateFmt = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });
  // Non-charged lessons (cancelled, free or trial — #19) ride along for the record only, shown muted
  // so they're never mistaken for a billed line. A zero amount is the single tell: every such lesson
  // bills at zero and is excluded from the total.
  const isNotCharged = li.amount_minor === 0;
  return (
    <tr
      className={cn(
        "hover:bg-muted/20 transition-colors",
        isNotCharged && "text-muted-foreground italic",
      )}
    >
      <td className="px-4 py-2.5 tabular-nums">
        {li.session_date ? dateFmt.format(new Date(li.session_date)) : "—"}
      </td>
      {showStudent && <td className="px-4 py-2.5">{li.student_name ?? "—"}</td>}
      <td className="px-4 py-2.5">{li.teacher_name ?? "—"}</td>
      <td className="px-4 py-2.5">
        {li.session_status ? tStatus(li.session_status) : "—"}
      </td>
      <td className="text-muted-foreground px-4 py-2.5 text-end tabular-nums">
        {li.duration_minutes != null
          ? t("liDurationValue", { count: li.duration_minutes })
          : "—"}
      </td>
      <td className="px-4 py-2.5 text-end tabular-nums">
        {isNotCharged ? (
          <span className="text-muted-foreground">{t("liNotCharged")}</span>
        ) : (
          formatMoney(
            { amount: li.amount_minor, currency: li.currency },
            locale,
          )
        )}
      </td>
    </tr>
  );
}

/**
 * Modal that fetches and displays a single invoice (Sprint 7). CLOSED /
 * PARTIALLY_PAID invoices expose Mark Paid + Send WhatsApp Link actions; the
 * detail auto-refreshes after a successful mark-paid. Line items come back under a
 * sibling `lineItems` key, not nested in the invoice.
 */
export function InvoiceDetailModal({
  invoiceId,
  onClose,
}: InvoiceDetailModalProps) {
  const t = useTranslations("invoices");
  const locale = useLocale();
  const { can } = useAuth();
  const invoiceUrl = useInvoiceUrl();

  const [invoice, setInvoice] = useState<InvoiceDetail | null>(null);
  const [lineItems, setLineItems] = useState<InvoiceLineItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Mark Paid nested modal
  const [markPaidOpen, setMarkPaidOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [undoOpen, setUndoOpen] = useState(false);
  const [receipts, setReceipts] = useState<InvoiceReceipt[] | null>(null);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  // Changing the pay-by date in place: null = not editing, else the draft ("" clears it).
  const [dueDraft, setDueDraft] = useState<string | null>(null);
  const [dueSaving, setDueSaving] = useState(false);
  const tAcc = useTranslations("accounting");

  // WhatsApp send-link state
  const [sendingLink, setSendingLink] = useState(false);
  const [linkResult, setLinkResult] = useState<InvoiceSendLinkResult | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);

  const load = useCallback(async (id: string) => {
    setLoading(true);
    setError(null);
    setLinkResult(null);
    setLinkError(null);
    try {
      const res = await apiFetch<InvoiceDetailResponse>(`/api/invoices/${id}`);
      setInvoice(res.invoice);
      setLineItems(res.lineItems ?? []);
      setReceipts(res.receipts ?? null);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (invoiceId) {
      setInvoice(null);
      setLineItems([]);
      setDueDraft(null);
      void load(invoiceId);
    }
  }, [invoiceId, load]);

  async function handleSendLink() {
    if (!invoiceId) return;
    setSendingLink(true);
    setLinkError(null);
    setLinkResult(null);
    try {
      const res = await sendInvoicePaymentLink(invoiceId, locale);
      setLinkResult(res);
      // Reflect the freshly recorded sent_at without a full reload race.
      setInvoice((prev) =>
        prev ? { ...prev, sent_at: new Date().toISOString() } : prev,
      );
    } catch (err) {
      setLinkError(err instanceof ApiError ? err.message : String(err));
    } finally {
      setSendingLink(false);
    }
  }

  const dateFmt = new Intl.DateTimeFormat(locale, { dateStyle: "medium" });

  const title = invoice
    ? `${t("detailTitle")} · ${String(invoice.period_month).padStart(2, "0")}/${invoice.period_year}`
    : t("detailTitle");

  const isGuardian = invoice?.payer_type === "GUARDIAN";

  // When a guardian's invoice spans more than one child, break the lessons into
  // a section per child instead of a flat list (#7).
  const lessonGroups = groupByStudent(lineItems);
  const grouped = isGuardian && lessonGroups.length > 1;
  const showStudentCol = isGuardian && !grouped;
  const colCount = showStudentCol ? 6 : 5;

  const canAct =
    invoice?.status === "OPEN" ||
    invoice?.status === "CLOSED" ||
    invoice?.status === "PARTIALLY_PAID";
  const canDelete = invoice?.can_delete === true && can("invoice.create");
  const canUndo = invoice?.can_undo_payment === true && can("invoice.mark_paid");
  const showActions =
    (canAct && (can("invoice.send_link") || can("invoice.mark_paid"))) || canDelete || canUndo;

  const publicUrl = invoice ? invoiceUrl(invoice.public_token) : "";
  const payMessage = billPayMessage(invoice?.pay_message, locale);

  const balanceDue = invoice
    ? Math.max(0, invoice.total_minor - invoice.amount_paid_minor)
    : 0;
  const paidPct =
    invoice && invoice.total_minor > 0
      ? Math.min(
          100,
          Math.round((invoice.amount_paid_minor / invoice.total_minor) * 100),
        )
      : 0;

  return (
    <>
      <Modal
        open={invoiceId !== null}
        onClose={onClose}
        title={title}
        description={invoice?.payer_name}
        size="xl"
        footer={
          showActions ? (
            <div className="flex w-full flex-wrap items-center gap-2">
              {canDelete && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  onClick={() => setDeleteOpen(true)}
                  data-testid="invoice-detail-delete"
                >
                  <Trash2 className="size-3.5" aria-hidden />
                  {t("deleteInvoice")}
                </Button>
              )}
              {canUndo && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="text-destructive hover:text-destructive"
                  onClick={() => setUndoOpen(true)}
                  data-testid="invoice-detail-undo"
                >
                  <Undo2 className="size-3.5" aria-hidden />
                  {t("undo.action")}
                </Button>
              )}
              {canAct && can("invoice.send_link") && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={sendingLink}
                  onClick={() => void handleSendLink()}
                >
                  {sendingLink ? (
                    <Loader2 className="size-3.5 animate-spin" aria-hidden />
                  ) : (
                    <MessageSquare className="size-3.5" aria-hidden />
                  )}
                  {t("sendWhatsAppLink")}
                </Button>
              )}
              {/* On receipts a running invoice stays OPEN once paid — nothing left, nothing to collect. */}
              {canAct && can("invoice.mark_paid") && balanceDue > 0 && (
                <Button
                  type="button"
                  size="sm"
                  className="ms-auto"
                  onClick={() => setMarkPaidOpen(true)}
                >
                  {t("markPaid")}
                </Button>
              )}
            </div>
          ) : undefined
        }
      >
        {/* Loading skeleton */}
        {loading && (
          <div className="space-y-4" aria-label={t("loading")} aria-busy>
            <div className="bg-muted h-16 animate-pulse rounded-xl" />
            <div className="bg-muted h-4 w-1/3 animate-pulse rounded" />
            <div className="bg-muted h-32 animate-pulse rounded-xl" />
          </div>
        )}

        {/* Error */}
        {error && !loading && (
          <AlertBanner
            variant="error"
            message={error}
            onDismiss={() => setError(null)}
          />
        )}

        {/* Content */}
        {invoice && !loading && (
          <div className="space-y-5">
            {/* Hero summary */}
            <div className="bg-muted/40 flex flex-wrap items-center justify-between gap-4 rounded-xl border p-4">
              <div className="min-w-0">
                <p className="text-muted-foreground text-xs font-medium">
                  {t(invoice.guardian_name ? "colGuardian" : "colPayer")}
                </p>
                <p className="truncate text-base font-semibold">
                  {invoice.guardian_name ?? invoice.payer_name}
                </p>
                {invoice.payer_phone && (
                  <p className="text-muted-foreground mt-0.5 font-mono text-xs">
                    <bdi dir="ltr">{invoice.payer_phone}</bdi>
                  </p>
                )}
                {(invoice.children?.length ?? 0) > 0 && (
                  <p className="mt-1.5 text-sm" data-testid="invoice-detail-children">
                    <span className="text-muted-foreground">{t("colChildren")}: </span>
                    <span className="font-medium">{invoice.children!.join("، ")}</span>
                  </p>
                )}
                <p className="text-muted-foreground mt-1 text-xs">
                  {t("createdOn", {
                    date: new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short", timeZone: academyTimeZone() }).format(
                      new Date(invoice.created_at),
                    ),
                  })}
                </p>
                {invoice.kind === "MANUAL" && invoice.status !== "VOID" && (
                  <div className="mt-2 space-y-2" data-testid="invoice-detail-due">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-muted-foreground text-xs">{t("due.label")}:</span>
                      <DueDateChip dueOn={invoice.due_on} settled={balanceDue === 0} />
                      {can("invoice.create") && dueDraft === null && (
                        <button
                          type="button"
                          onClick={() => setDueDraft(invoice.due_on ?? "")}
                          className="text-primary text-xs font-semibold underline-offset-4 hover:underline"
                          data-testid="invoice-due-edit"
                        >
                          {invoice.due_on ? t("due.change") : t("due.set")}
                        </button>
                      )}
                    </div>
                    {dueDraft !== null && (
                      <div className="bg-background space-y-2 rounded-lg border p-3">
                        <DueDateField value={dueDraft} onChange={setDueDraft} disabled={dueSaving} idPrefix="invoice-due" />
                        <div className="flex justify-end gap-2">
                          <Button type="button" size="sm" variant="ghost" disabled={dueSaving} onClick={() => setDueDraft(null)}>
                            {t("due.cancel")}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            disabled={dueSaving}
                            data-testid="invoice-due-save"
                            onClick={async () => {
                              setDueSaving(true);
                              try {
                                const res = await setInvoiceDueOn(invoice.id, dueDraft === "" ? null : dueDraft);
                                setInvoice((prev) => (prev ? { ...prev, due_on: res.due_on } : prev));
                                setDueDraft(null);
                                void load(invoice.id);
                              } catch (err) {
                                setError(err instanceof ApiError ? err.message : String(err));
                              } finally {
                                setDueSaving(false);
                              }
                            }}
                          >
                            {dueSaving && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                            {t("due.save")}
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                {invoice.needs_follow_up && (
                  <p className="mt-1 text-xs font-semibold text-red-600 dark:text-red-400" data-testid="invoice-detail-follow-up">
                    {invoice.due_on ? t("due.followUpDetail") : t("followUpDetail")}
                  </p>
                )}
              </div>
              <div className="text-end">
                <BillStateBadge bill={invoice} />
                <p className="mt-1 text-xl font-bold tabular-nums">
                  {formatMoney(
                    { amount: invoice.total_minor, currency: invoice.currency },
                    locale,
                  )}
                </p>
              </div>
            </div>

            {/* Payment progress — shown once the invoice is closed or partly paid */}
            {(invoice.status === "PARTIALLY_PAID" ||
              invoice.amount_paid_minor > 0 ||
              invoice.status === "CLOSED") && (
              <div className="space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-muted-foreground font-medium">
                    {t("paymentProgress")}
                  </span>
                  <span className="tabular-nums">
                    {formatMoney(
                      {
                        amount: invoice.amount_paid_minor,
                        currency: invoice.currency,
                      },
                      locale,
                    )}{" "}
                    /{" "}
                    {formatMoney(
                      {
                        amount: invoice.total_minor,
                        currency: invoice.currency,
                      },
                      locale,
                    )}
                  </span>
                </div>
                <div className="bg-muted h-2 overflow-hidden rounded-full">
                  <div
                    className={cn(
                      "h-full rounded-full transition-all",
                      paidPct >= 100 ? "bg-emerald-500" : "bg-amber-500",
                    )}
                    style={{ width: `${Math.max(paidPct, 2)}%` }}
                  />
                </div>
                {balanceDue > 0 && (
                  <p className="text-xs text-amber-700 dark:text-amber-300">
                    {t("balanceDue")}:{" "}
                    <span className="font-semibold tabular-nums">
                      {formatMoney(
                        { amount: balanceDue, currency: invoice.currency },
                        locale,
                      )}
                    </span>
                  </p>
                )}
              </div>
            )}

            {/* The receipts that paid it (academies on receipts) */}
            {receipts && receipts.length > 0 && (
              <section className="space-y-2" data-testid="invoice-receipts">
                <h3 className="text-sm font-semibold">{tAcc("invoiceReceipts")}</h3>
                <ul className="divide-y overflow-hidden rounded-xl border">
                  {receipts.map((r) => (
                    <li key={r.id}>
                      <button
                        type="button"
                        onClick={() => setReceiptId(r.id)}
                        className="hover:bg-muted/50 flex w-full flex-wrap items-center justify-between gap-2 p-3 text-start text-sm"
                      >
                        <span className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-xs font-semibold" dir="ltr">
                            {r.number}
                          </span>
                          <span className="text-muted-foreground text-xs">{dayLabel(r.received_on, locale)}</span>
                          <MethodBadge method={r.method} />
                        </span>
                        <span className="font-semibold tabular-nums">
                          {formatMoney({ amount: r.applied_minor, currency: r.currency }, locale)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* Paid meta */}
            {invoice.status === "PAID" && invoice.paid_at && (
              <AlertBanner
                variant="success"
                message={`${t("paidAt")}: ${dateFmt.format(new Date(invoice.paid_at))}${
                  invoice.payment_method
                    ? ` · ${t("paymentMethodValue", { method: t(`method${methodKey(invoice.payment_method)}`) })}`
                    : ""
                }`}
              />
            )}

            {/* Line items — guardian invoices with several children get one card
                per child; everything else stays a single flat table. */}
            {grouped ? (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">{t("childInvoices")}</h3>
                  <span className="text-muted-foreground text-xs font-medium">
                    {t("childCountSummary", { count: lessonGroups.length })}
                  </span>
                </div>
                {lessonGroups.map((g, i) => (
                  <ChildLessonsCard
                    key={g.student}
                    group={g}
                    currency={invoice.currency}
                    accentIndex={i}
                  />
                ))}
                {/* Grand total across all children */}
                <div className="from-primary/10 flex items-center justify-between rounded-xl border bg-gradient-to-r to-transparent px-4 py-3.5">
                  <span className="text-xs font-semibold uppercase tracking-wide">
                    {t("grandTotal")}
                  </span>
                  <span className="text-lg font-bold tabular-nums">
                    {formatMoney(
                      {
                        amount: invoice.total_minor,
                        currency: invoice.currency,
                      },
                      locale,
                    )}
                  </span>
                </div>
              </div>
            ) : (
              <div>
                <h3 className="mb-2 text-sm font-semibold">{t("lessons")}</h3>
                <div className="overflow-x-auto rounded-xl border">
                  <table className="w-full min-w-[30rem] text-sm">
                    <thead>
                      <tr className="bg-muted/30 border-b">
                        <th className="text-muted-foreground px-4 py-2.5 text-start text-xs font-semibold uppercase tracking-wide">
                          {t("liDate")}
                        </th>
                        {showStudentCol && (
                          <th className="text-muted-foreground px-4 py-2.5 text-start text-xs font-semibold uppercase tracking-wide">
                            {t("liStudent")}
                          </th>
                        )}
                        <th className="text-muted-foreground px-4 py-2.5 text-start text-xs font-semibold uppercase tracking-wide">
                          {t("liTeacher")}
                        </th>
                        <th className="text-muted-foreground px-4 py-2.5 text-start text-xs font-semibold uppercase tracking-wide">
                          {t("liStatus")}
                        </th>
                        <th className="text-muted-foreground px-4 py-2.5 text-end text-xs font-semibold uppercase tracking-wide">
                          {t("liDuration")}
                        </th>
                        <th className="text-muted-foreground px-4 py-2.5 text-end text-xs font-semibold uppercase tracking-wide">
                          {t("liAmount")}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {lineItems.length === 0 && (
                        <tr>
                          <td
                            colSpan={colCount}
                            className="text-muted-foreground px-4 py-6 text-center text-sm"
                          >
                            {t("empty")}
                          </td>
                        </tr>
                      )}
                      {lineItems.map((li) => (
                        <LessonRow
                          key={li.id}
                          li={li}
                          showStudent={showStudentCol}
                        />
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="bg-muted/20 border-t font-semibold">
                        <td
                          colSpan={colCount - 1}
                          className="px-4 py-2.5 text-end text-xs uppercase tracking-wide"
                        >
                          {t("total")}
                        </td>
                        <td className="px-4 py-2.5 text-end tabular-nums">
                          {formatMoney(
                            {
                              amount: invoice.total_minor,
                              currency: invoice.currency,
                            },
                            locale,
                          )}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            )}

            {/* Public link row */}
            <div className="flex flex-wrap items-center gap-2 rounded-xl border p-3">
              <Link2
                className="text-muted-foreground size-4 shrink-0"
                aria-hidden
              />
              <code className="text-muted-foreground min-w-0 flex-1 truncate text-xs">
                {publicUrl}
              </code>
              <CopyButton
                value={payMessage ?? publicUrl}
                label={payMessage ? t("copyMessage") : t("copyLink")}
                copiedLabel={t("copied")}
              />
              <a
                href={publicUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(buttonVariants({ variant: "ghost", size: "sm" }))}
              >
                <ExternalLink className="size-3.5" aria-hidden />
                {t("viewPublicPage")}
              </a>
            </div>

            {/* WhatsApp link feedback — surface the actual message to copy/send */}
            {linkResult && (
              <div className="space-y-2 rounded-xl border border-emerald-200 bg-emerald-50 p-3 dark:border-emerald-800/40 dark:bg-emerald-950/30">
                <p className="text-sm font-medium text-emerald-800 dark:text-emerald-200">
                  {t("whatsappReady")}
                </p>
                <pre className="bg-card/60 max-h-32 overflow-y-auto whitespace-pre-wrap rounded-lg border p-2.5 text-xs leading-relaxed">
                  {linkResult.message}
                </pre>
                <div className="flex flex-wrap items-center gap-2">
                  <CopyButton
                    value={linkResult.message}
                    label={t("copyMessage")}
                    copiedLabel={t("copied")}
                  />
                  {linkResult.phone ? (
                    <a
                      href={waLink(linkResult.phone, linkResult.message)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={cn(buttonVariants({ size: "sm" }))}
                    >
                      <MessageSquare className="size-3.5" aria-hidden />
                      {t("openInWhatsApp")}
                    </a>
                  ) : (
                    <span className="text-muted-foreground text-xs">
                      {t("noPhone")}
                    </span>
                  )}
                </div>
              </div>
            )}
            {linkError && (
              <AlertBanner
                variant="error"
                message={linkError}
                onDismiss={() => setLinkError(null)}
              />
            )}
          </div>
        )}
      </Modal>

      {/* Mark Paid sub-modal — only rendered when invoice is loaded + actionable */}
      {invoice && invoiceId && (
        <MarkPaidModal
          open={markPaidOpen}
          invoiceId={invoiceId}
          totalMinor={invoice.total_minor}
          paidMinor={invoice.amount_paid_minor}
          payerName={invoice.guardian_name ?? invoice.payer_name}
          currency={invoice.currency}
          onClose={() => setMarkPaidOpen(false)}
          onSuccess={() => {
            setMarkPaidOpen(false);
            void load(invoiceId);
          }}
        />
      )}

      {invoice && invoiceId && canUndo && (
        <UndoPaymentModal
          open={undoOpen}
          invoiceId={invoiceId}
          payerName={invoice.guardian_name ?? invoice.payer_name}
          paidMinor={invoice.amount_paid_minor}
          currency={invoice.currency}
          onClose={() => setUndoOpen(false)}
          onDone={() => {
            setUndoOpen(false);
            void load(invoiceId);
          }}
        />
      )}

      {invoice && invoiceId && canDelete && (
        <DeleteInvoiceModal
          open={deleteOpen}
          invoiceId={invoiceId}
          payerName={invoice.payer_name}
          totalMinor={invoice.total_minor}
          currency={invoice.currency}
          onClose={() => setDeleteOpen(false)}
          onDeleted={() => {
            setDeleteOpen(false);
            // Gone: close the bill; the list behind refreshes on close.
            onClose();
          }}
        />
      )}

      <ReceiptDetailModal
        receiptId={receiptId}
        onClose={() => setReceiptId(null)}
        onChanged={() => invoiceId && void load(invoiceId)}
      />
    </>
  );
}

/** CASH → "Cash", BANK_TRANSFER → "BankTransfer", OTHER → "Other" (i18n key suffix). */
function methodKey(method: string): string {
  switch (method) {
    case "CASH":
      return "Cash";
    case "BANK_TRANSFER":
      return "BankTransfer";
    default:
      return "Other";
  }
}
