"use client";

import {
  AlertTriangle,
  BadgeCheck,
  BellRing,
  CalendarCheck,
  Check,
  Copy,
  History,
  Link2,
  Loader2,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useInvoiceUrl } from "@/components/invoices/use-invoice-url";
import { FAMILY_ROW, FamilyCard, owed, type DueFamily } from "@/components/packages/family-card";
import { blockMinutes } from "@/components/packages/lesson-price-fields";
import { PackageShape, soldShape } from "@/components/packages/open-table";
import { actionClass, PackageActions, type PackageActionProps } from "@/components/packages/package-card";
import { PackageHistoryModal } from "@/components/packages/package-history-log";
import { createFamilyPayLink, type LessonPackageRow, type PackagePurpose } from "@/lib/api";
import { formatMoney, formatNumber } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import { formatDateTime, formatHours } from "@/lib/time";
import { cn } from "@/lib/utils";

/** Why the row is owed — a block sold in lessons has no "hours used" to bill. */
export function purposeText(row: LessonPackageRow, purpose: string, t: (key: string) => string): string {
  return row.lesson_minutes && (purpose === "USAGE" || purpose === "OVERDRAFT") ? t(`purposeLessons.${purpose}`) : t(`purpose.${purpose}`);
}

type Translate = (key: string, values?: Record<string, string | number>) => string;

/** How many lessons the bill is for (those taken, when it bills use), or null for a block sold in hours. */
function billedLessons(row: LessonPackageRow): number | null {
  if (row.purpose === "USAGE" && row.lesson_count > 0) return row.lesson_count;
  return soldShape(row)?.lessons ?? null;
}

/** "8 lessons" / "20 hours", for a child's line in a message that covers several packages. */
function sizeText(row: LessonPackageRow, t: Translate, locale: string): string {
  const lessons = billedLessons(row);
  if (lessons !== null) return t("family.messageLessons", { count: lessons, n: formatNumber(lessons, locale) });
  if (row.minutes_total % 60 !== 0) return formatHours(row.minutes_total, locale);
  return t("openTable.hours", { count: row.minutes_total / 60, n: formatNumber(row.minutes_total / 60, locale) });
}

/** "Lessons: 8" / "Hours: 20", for a message about one package. */
function countText(row: LessonPackageRow, t: Translate, locale: string): string {
  const lessons = billedLessons(row);
  if (lessons !== null) return t("family.messageLessonCount", { n: formatNumber(lessons, locale) });
  const hours = row.minutes_total % 60 === 0 ? formatNumber(row.minutes_total / 60, locale) : formatHours(row.minutes_total, locale);
  return t("family.messageHourCount", { n: hours });
}

/** The day the block starts, e.g. "1 December" — a calendar day, so no zone may move it. */
function startText(row: LessonPackageRow, locale: string): string {
  return new Intl.DateTimeFormat(numeralLocale(locale), { day: "numeric", month: "long", timeZone: "UTC" }).format(
    new Date(`${row.starts_on.slice(0, 10)}T00:00:00Z`),
  );
}

/**
 * The payment message a parent gets, ready to paste into WhatsApp. The wording was agreed with Ahmed
 * on 2026-12-20: polite and short, only what a parent asks (how many lessons, from when, how much,
 * the link) and a request for the transfer's picture. The package's number, name and purpose stay on
 * our side. A child is named only when the message covers more than one package. One builder for the
 * family's message and a single package's, so the two always read the same.
 */
export function paymentMessage({ rows, url, t, locale }: { rows: LessonPackageRow[]; url: string; t: Translate; locale: string }): string {
  const what =
    rows.length === 1
      ? [countText(rows[0]!, t, locale), t("family.messageStart", { date: startText(rows[0]!, locale) })]
      : rows.map((r) => t("family.messageLine", { child: r.student_name, size: sizeText(r, t, locale), date: startText(r, locale) }));
  const total = owed(rows)
    .map((o) => formatMoney({ amount: o.amount_minor, currency: o.currency }, locale, { trimZeroDecimals: true }))
    .join(" + ");

  return [
    t("family.messageGreeting"),
    "",
    t("family.messageIntro"),
    "",
    ...what,
    t("family.messageTotal", { total }),
    "",
    t("family.messagePay"),
    url,
    "",
    t("family.messageProof"),
    "",
    t("family.messageThanks"),
  ].join("\n");
}

/**
 * A family's payment message and link, for its card on the Due page: with two bills or more under a
 * real family, ONE link pays them all (`/f/{token}`); with one, that bill's own link. Sent to the
 * parent's WhatsApp, or copied as a ready message.
 */
export function useFamilyPayLink(family: DueFamily, onMessageOpened: () => void) {
  const t = useTranslations("packages");
  const locale = useLocale();
  const invoiceUrl = useInvoiceUrl();
  // Each child's running block that can be paid ahead (billed when it starts), one per child.
  const prepayable = family.rows.filter(
    (r, i, all) => r.status === "ACTIVE" && r.bill_timing === "ON_START" && all.findIndex((x) => x.student_id === r.student_id && x.status === "ACTIVE") === i,
  );
  const payable = family.rows.filter((r) => r.invoice_token !== null && r.outstanding_minor > 0);
  // Two bills or more under a real family: one link pays them all.
  const familyLink = family.guardianId !== null && payable.length > 1;
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(false);

  /** The link the parent gets: the family's page, or the one bill's own page. */
  async function link(): Promise<string> {
    if (familyLink && family.guardianId !== null) return (await createFamilyPayLink(family.guardianId)).url;
    return invoiceUrl(payable[0]!.invoice_token as string);
  }

  function message(url: string): string {
    return paymentMessage({ rows: payable, url, t, locale });
  }

  async function sendMessage() {
    // Opened on the click itself — a tab opened after the request returns is a blocked popup.
    const tab = window.open("", "_blank");
    setBusy(true);
    setError(false);
    try {
      const text = encodeURIComponent(message(await link()));
      const digits = (family.phone ?? "").replace(/\D+/g, "");
      const target = digits ? `https://wa.me/${digits}?text=${text}` : `https://wa.me/?text=${text}`;
      if (tab !== null) {
        tab.opener = null;
        tab.location.href = target;
      } else {
        window.open(target, "_blank", "noopener,noreferrer");
      }
      onMessageOpened();
    } catch {
      tab?.close();
      setError(true);
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    setError(false);
    try {
      await navigator.clipboard.writeText(message(await link()));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError(true);
    }
  }

  return { prepayable, payable, familyLink, busy, copied, error, sendMessage, copyLink };
}

/**
 * One package's own payment message, copied for pasting into WhatsApp — the same text the family's
 * message carries for that child. Null-safe: only a billed package with money owed has one.
 */
export function useRowPaymentCopy(row: LessonPackageRow) {
  const t = useTranslations("packages");
  const locale = useLocale();
  const invoiceUrl = useInvoiceUrl();
  const [copied, setCopied] = useState(false);
  const copyable = row.invoice_token !== null && row.outstanding_minor > 0;

  async function copyMessage() {
    if (!copyable) return;
    const url = invoiceUrl(row.invoice_token as string);
    await navigator.clipboard.writeText(paymentMessage({ rows: [row], url, t, locale }));
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  return { copyable, copied, copyMessage };
}

/** The colour a purpose wears: new money green, renewals blue, usage violet, problems amber/rose. */
export const PURPOSE_TONE: Record<PackagePurpose, string> = {
  NEW: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  RENEWAL: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
  AUTO_RENEWAL: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
  USAGE: "bg-violet-500/12 text-violet-700 dark:text-violet-300",
  UNBILLED: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  OVERDRAFT: "bg-rose-500/12 text-rose-700 dark:text-rose-300",
};

/** Whole days since a timestamp — how long a debt has waited. */
export function daysSince(iso: string): number {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000));
}

/** How long a debt has waited, in words, coloured by how worrying that is. */
export function WaitingChip({ createdAt }: { createdAt: string }) {
  const locale = useLocale();
  const days = daysSince(createdAt);
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-px text-[11px] font-semibold whitespace-nowrap",
        days <= 2
          ? "bg-sky-500/12 text-sky-700 dark:text-sky-300"
          : days <= 7
            ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
            : "bg-rose-500/12 text-rose-700 dark:text-rose-300",
      )}
      data-testid="due-package-waiting"
    >
      {new Intl.RelativeTimeFormat(locale, { numeric: "auto" }).format(-days, "day")}
    </span>
  );
}

/**
 * A family's tile on the Due page ({@link FamilyCard}): the parent and what the family owes in all,
 * then each package in three short lines (who · how much; what for · which package · since when;
 * the buttons), and — with two bills or more — ONE payment link for the whole family (`/f/{token}`)
 * plus paying ahead, in the footer. With one bill, the package's own remind and copy already do it.
 *
 * Each package keeps its own bill, so paying still marks exactly it paid.
 */
export function FamilyDueGroup({
  family,
  timezone,
  canSendInvoice,
  actionProps,
  onMessageOpened,
  onPrepay,
  onFamilyPaid,
}: {
  family: DueFamily;
  timezone: string;
  canSendInvoice: boolean;
  actionProps: (row: LessonPackageRow) => PackageActionProps;
  onMessageOpened: () => void;
  /** Pay coming packages ahead for these children's running blocks (one payment). */
  onPrepay?: (rows: LessonPackageRow[]) => void;
  /** One transfer paid for all of these children's packages. */
  onFamilyPaid?: (family: DueFamily) => void;
}) {
  const t = useTranslations("packages");
  const locale = useLocale();
  const totals = owed(family.rows);
  const money = (amount: number, currency: string) => formatMoney({ amount, currency }, locale);
  const { prepayable, payable, familyLink, busy, copied, error, sendMessage, copyLink } = useFamilyPayLink(family, onMessageOpened);
  const showFamilyLink = canSendInvoice && familyLink;
  const showPrepay = onPrepay !== undefined && prepayable.length > 0;
  const showPaid = onFamilyPaid !== undefined && payable.length > 1;

  return (
    <FamilyCard
      family={family}
      testId={`due-family-${family.key}`}
      nameTestId="due-family-name"
      aside={
        <p className="flex shrink-0 items-baseline gap-1">
          <span className="text-muted-foreground text-[10px] font-medium">{t("family.totalLabel")}</span>
          {totals.length === 0 ? (
            <span className="text-xs font-bold text-amber-700 dark:text-amber-300">{t("family.notBilled")}</span>
          ) : (
            <span className="text-[13px] font-bold whitespace-nowrap text-rose-600 tabular-nums dark:text-rose-400" data-testid="due-family-total">
              {totals.map((o) => money(o.amount_minor, o.currency)).join(" + ")}
            </span>
          )}
        </p>
      }
      tools={
        showFamilyLink || showPrepay || showPaid ? (
          <>
            {showPaid && (
              <button
                type="button"
                onClick={() => onFamilyPaid(family)}
                className={cn(actionClass(), "min-w-full border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-700")}
                data-testid="due-family-paid"
              >
                <BadgeCheck className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">{t("familyPaid.button", { count: payable.length, n: formatNumber(payable.length, locale) })}</span>
              </button>
            )}
            {showFamilyLink && (
              <>
                <button
                  type="button"
                  onClick={() => void sendMessage()}
                  disabled={busy}
                  className={cn(actionClass({ tone: "primary" }), "min-w-0 flex-1")}
                  data-testid="due-family-send"
                >
                  {busy ? <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden /> : <Link2 className="size-3.5 shrink-0" aria-hidden />}
                  <span className="truncate">{showPrepay ? t("family.linkShort") : t("family.sendFamilyLink", { count: payable.length })}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void copyLink()}
                  className={cn(actionClass(), "w-8 shrink-0 px-0")}
                  aria-label={copied ? t("actions.copied") : t("actions.copyMessage")}
                  title={copied ? t("actions.copied") : t("actions.copyMessage")}
                  data-testid="due-family-copy"
                >
                  {copied ? <Check className="size-3.5 text-emerald-600" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
                </button>
              </>
            )}
            {showPrepay && (
              <button
                type="button"
                onClick={() => onPrepay(prepayable)}
                className={cn(
                  actionClass(),
                  "min-w-0 flex-1 border-emerald-500/25 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/18 dark:text-emerald-300",
                )}
                data-testid="family-prepay"
              >
                <CalendarCheck className="size-3.5 shrink-0" aria-hidden />
                <span className="truncate">
                  {prepayable.length > 1 && !showFamilyLink ? t("prepay.familyButton", { count: prepayable.length }) : t("prepay.oneButton")}
                </span>
              </button>
            )}
          </>
        ) : undefined
      }
      notice={error && <p className="text-destructive border-b px-4 py-1 text-center text-[11px]">{t("family.linkFailed")}</p>}
    >
      {family.rows.map((row) => (
        <DueRow
          key={row.id}
          row={row}
          timezone={timezone}
          actions={actionProps(row)}
          canSendInvoice={canSendInvoice}
        />
      ))}
    </FamilyCard>
  );
}

/** What the Due page puts outside the menu, or drops: early close and lesson sync are not for this page. */
export const DUE_HIDDEN = ["remind", "copyLink", "close", "sync"] as const;

/** Paid ahead (PackagePrepayments): this block was settled from a prepayment, or blocks wait prepaid. */
export function PrepaidChip({ row }: { row: LessonPackageRow }) {
  const t = useTranslations("packages.prepay");
  const left = row.prepaid_blocks_left ?? 0;
  if (!row.prepaid && left === 0) return null;
  return (
    <span
      className="shrink-0 rounded bg-emerald-500/12 px-1.5 py-px text-[10px] font-bold text-emerald-700 dark:text-emerald-300"
      data-testid="package-prepaid-chip"
    >
      {left > 0 ? t("chipLeft", { count: left }) : t("chip")}
    </span>
  );
}

function DueRow({
  row,
  timezone,
  actions,
  canSendInvoice,
}: {
  row: LessonPackageRow;
  timezone: string;
  actions: PackageActionProps;
  canSendInvoice: boolean;
}) {
  const t = useTranslations("packages");
  const locale = useLocale();
  const [historyOpen, setHistoryOpen] = useState(false);
  const { copyable, copied, copyMessage } = useRowPaymentCopy(row);

  const owes = row.outstanding_minor > 0;
  const remindable = owes || row.awaiting_next_package;
  const unbilled = row.invoice_id === null && row.minutes_consumed > 0;
  const purpose = row.purpose ?? "NEW";
  const reminded = row.reminders_sent > 0 && row.last_reminded_at !== null;

  const usage = `${t("family.lessonsTaken", { count: row.lesson_count, n: formatNumber(row.lesson_count, locale) })}${
    row.status !== "ACTIVE" ? ` · ${t(`status.${row.status}`)}` : ""
  }`;
  const remindersTitle = reminded
    ? t("card.reminders", {
        count: row.reminders_sent,
        n: formatNumber(row.reminders_sent, locale),
        date: formatDateTime(row.last_reminded_at as string, timezone, locale),
      })
    : undefined;
  const reminderCount = reminded && (
    <span
      className="inline-flex min-w-4 items-center justify-center rounded-full bg-sky-600 px-1 text-[9px] leading-4 font-bold text-white tabular-nums"
      title={remindersTitle}
      data-testid="due-package-reminded"
    >
      {formatNumber(row.reminders_sent, locale)}
    </span>
  );

  return (
    <li className={FAMILY_ROW} data-testid="due-package-row">
      {/* Who, and how much. */}
      <div className="flex min-w-0 items-center gap-1.5">
        <button
          type="button"
          onClick={actions.onOpenDetail}
          className="hover:text-primary min-w-0 truncate text-start text-[13px] font-semibold transition-colors"
          title={row.student_name}
        >
          {row.student_name}
        </button>
        <PrepaidChip row={row} />
        {row.gap !== null && (
          <span className="shrink-0 text-rose-600 dark:text-rose-400" title={t("family.gap")} aria-label={t("family.gap")}>
            <AlertTriangle className="size-3.5" aria-hidden />
          </span>
        )}
        <span
          className={cn(
            "ms-auto shrink-0 text-[13px] font-bold whitespace-nowrap tabular-nums",
            owes ? "text-rose-600 dark:text-rose-400" : "text-amber-600 dark:text-amber-400",
          )}
          data-testid="due-package-amount"
        >
          {owes
            ? formatMoney({ amount: row.outstanding_minor, currency: row.currency }, locale)
            : unbilled
              ? t("family.notBilled")
              : t("card.overdrawn", { over: blockMinutes(row.minutes_overdrawn, row.lesson_minutes, t, locale) })}
        </span>
      </div>

      {/* What for, which package, and since when. */}
      <div className="flex min-w-0 items-center gap-1.5 text-[11px]">
        <span
          className={cn("shrink-0 rounded px-1.5 py-px text-[10px] font-semibold", PURPOSE_TONE[purpose])}
          data-testid="due-package-purpose"
        >
          {purposeText(row, purpose, t)}
        </span>
        <span className="min-w-0 truncate">
          <PackageShape row={row} />
        </span>
        <span className="ms-auto flex shrink-0 items-center gap-1">
          {/* Part of it is in already: the figure above is only what is left. */}
          {owes && row.invoice_paid_minor > 0 && (
            <span
              className="rounded bg-emerald-500/12 px-1.5 py-px text-[10px] font-semibold text-emerald-700 tabular-nums dark:text-emerald-300"
              title={t("family.partPaidOf", { total: formatMoney({ amount: row.invoice_total_minor, currency: row.currency }, locale) })}
              data-testid="due-package-part-paid"
            >
              {t("family.partPaid", { amount: formatMoney({ amount: row.invoice_paid_minor, currency: row.currency }, locale) })}
            </span>
          )}
          <WaitingChip createdAt={row.created_at} />
        </span>
      </div>

      {/* How much of it is already used: a thin bar, the words on hover and to a screen reader. */}
      <div className="bg-muted h-1 overflow-hidden rounded-full" title={usage} aria-hidden>
        <div
          className={cn("h-full rounded-full", row.status === "ACTIVE" ? "bg-amber-500" : "bg-rose-500")}
          style={{ width: `${Math.max(0, Math.min(100, row.percent_used))}%` }}
        />
      </div>
      <span className="sr-only" data-testid="due-package-usage">
        {usage}
      </span>

      {/* The buttons: remind (with how many went), the payment message and the package log are an
          icon each; the leading action (Mark as paid) takes the rest, then "⋯". */}
      <div className="flex items-stretch gap-1 pt-0.5">
        {canSendInvoice && remindable ? (
          <button
            type="button"
            onClick={actions.onRemind}
            disabled={actions.reminding}
            className={cn(
              actionClass(),
              "relative w-8 shrink-0 border-sky-500/25 bg-sky-500/10 px-0 text-sky-700 hover:bg-sky-500/20 dark:text-sky-300",
            )}
            aria-label={t("actions.remind")}
            title={remindersTitle ?? t("actions.remind")}
            data-testid="remind-package"
          >
            {actions.reminding ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <BellRing className="size-3.5" aria-hidden />}
            {reminderCount && <span className="absolute -end-1 -top-1">{reminderCount}</span>}
          </button>
        ) : (
          reminderCount && <span className="flex items-center">{reminderCount}</span>
        )}
        {copyable && (
          <button
            type="button"
            onClick={() => void copyMessage()}
            className={cn(actionClass(), "w-8 shrink-0 px-0")}
            aria-label={copied ? t("actions.copied") : t("actions.copyMessage")}
            title={copied ? t("actions.copied") : t("actions.copyMessage")}
            data-testid="due-package-copy"
          >
            {copied ? <Check className="size-3.5 text-emerald-600" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
          </button>
        )}
        <button
          type="button"
          onClick={() => setHistoryOpen(true)}
          className={cn(actionClass(), "w-8 shrink-0 px-0")}
          aria-label={t("actions.history")}
          title={t("actions.history")}
          data-testid="due-package-history"
        >
          <History className="size-3.5" aria-hidden />
        </button>
        <PackageActions {...actions} featuredCount={1} hide={DUE_HIDDEN} className="min-w-0 flex-1" />
      </div>

      <PackageHistoryModal
        studentId={row.student_id}
        studentName={row.student_name}
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        onChanged={actions.onLessonsChanged}
      />
    </li>
  );
}
