"use client";

import {
  AlertTriangle,
  ArrowLeftRight,
  BadgeCheck,
  BellRing,
  BookOpenCheck,
  CalendarCheck,
  CalendarClock,
  CalendarDays,
  CalendarX,
  Check,
  Clock3,
  Copy,
  ExternalLink,
  FileImage,
  Link2,
  Loader2,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Plus,
  Receipt,
  RefreshCw,
  EyeOff,
  Undo2,
  WalletCards,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { useInvoiceUrl } from "@/components/invoices/use-invoice-url";
import { blockAmount, blockMinutes, pricePerLesson } from "@/components/packages/lesson-price-fields";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { LessonPackageRow } from "@/lib/api";
import { apiBase } from "@/lib/api-base";
import { formatMoney, formatNumber } from "@/lib/money";
import { formatDateTime, formatHours } from "@/lib/time";
import { cn } from "@/lib/utils";
import { numeralLocale } from "@/lib/numerals";

/** One thing the card can do. Exactly one of `onClick` / `href` / `external` is set. */
type CardAction = {
  key: string;
  icon: typeof Clock3;
  label: string;
  onClick?: () => void;
  /** An in-app route. */
  href?: string;
  /** Opens in a new tab. */
  external?: string;
  danger?: boolean;
  disabled?: boolean;
  spin?: boolean;
  testId?: string;
};

/**
 * An overdraft nothing has settled: not billed, and not absorbed by the next package (which is
 * where it normally goes — the next block starts with those minutes already used).
 */
function hasStrandedOverdraft(row: LessonPackageRow): boolean {
  return (
    row.minutes_overdrawn > 0 &&
    !row.overdraft_billed &&
    row.overdraft_absorbed_into === null
  );
}

/**
 * A finished package with nothing left to collect: its bill is settled, nothing it used went
 * unbilled, and no overdraft is left unsettled. The one rule behind the Paid / Not paid tabs of
 * Finished packages and the card turning green, so the two can never disagree.
 */
export function isPackagePaid(row: LessonPackageRow): boolean {
  return (
    row.outstanding_minor === 0 &&
    !(row.invoice_id === null && row.minutes_consumed > 0) &&
    !hasStrandedOverdraft(row)
  );
}

/** Everything a package's actions need from the page around it — the card and the Due page's rows. */
export interface PackageActionProps {
  row: LessonPackageRow;
  onOpenDetail: () => void;
  onEdit: () => void;
  onClose: () => void;
  onBillOverdraft: () => void;
  onSyncLessons: () => void;
  onSendPayment: () => void;
  onMarkPaid: () => void;
  /** Move this unpaid package off the Due list, or back (absent where the screen has no Due). */
  onSetAside?: () => void;
  /** Sell this student their next block. */
  onRenew: () => void;
  /** Take a student whose block ran out off package billing altogether. */
  onReturnToMonthly: () => void;
  /** WhatsApp the payer a reminder: pay what is due, or renew a block that ran out. */
  onRemind: () => void;
  /** Pay coming packages ahead (PackagePrepayments). */
  onPrepay?: () => void;
  /** Take back the prepaid packages not used yet. */
  onCancelPrepay?: () => void;
  /** A lesson was corrected or deleted from the student's package log: the blocks moved. */
  onLessonsChanged?: () => void;
  canManage: boolean;
  canSendInvoice: boolean;
  canMarkPaid: boolean;
  syncing: boolean;
  sendingPayment: boolean;
  reminding: boolean;
}

/**
 * What the next renewal will be, where new terms were parked for it ("from the next renewal only"):
 * label · hours · price, each falling back to the running block's. Null when it renews as it is.
 */
export function nextTermsText(row: LessonPackageRow, locale: string, t: (key: string, values?: Record<string, string | number>) => string): string | null {
  const next = row.next_terms;
  if (!next) return null;
  return [
    next.label ?? row.label,
    blockAmount(next.minutes_total ?? row.minutes_total, next.lesson_minutes ?? row.lesson_minutes, t, locale),
    formatMoney({ amount: next.price_minor ?? row.price_minor, currency: next.currency ?? row.currency }, locale),
  ].join(" · ");
}

/** A compact operational card: balance, lesson count, dates and collection actions. */
export function PackageCard(props: PackageActionProps & { timezone: string }) {
  const { row, timezone, onOpenDetail } = props;
  const t = useTranslations("packages");
  const tPrepay = useTranslations("packages.prepay");
  const locale = useLocale();
  // Sold in lessons (a centre): count and price in lessons, not hours.
  const lessonMinutes = row.lesson_minutes ?? null;
  const lessons = (minutes: number) => blockAmount(minutes, lessonMinutes, t, locale);

  const isActive = row.status === "ACTIVE";
  const low = isActive && row.minutes_remaining <= 60;
  const owes = row.outstanding_minor > 0;
  // Still being taught with no package open — money is accruing somewhere this card can't hold.
  const outOfHours = row.gap !== null;
  const alarm = owes || outOfHours;
  // Opened while the student still owes on an earlier block. Its own colour (fuchsia), ahead of
  // every other state, because the debt it carries lives on the Finished page, out of sight.
  const previousUnpaid = row.previous_unpaid;
  // A finished package that has been paid stays on the Finished page, in green and marked paid —
  // ahead of every other colour, because "settled" is the answer the page is asked for.
  const paidUp = !isActive && isPackagePaid(row);
  // Something to remind the payer about: money due on this block, or a finished block with no
  // next one. The reminder history shows whenever there is one, even once it is settled.
  const remindable = owes || row.awaiting_next_package;
  // The package before this one, by number — what a renewal and an absorbed overdraft came from.
  const previousNo = row.sequence_no - 1;

  return (
    <article
      data-testid="package-card"
      className={cn(
        "bg-card group flex min-w-0 flex-col overflow-hidden rounded-2xl border shadow-sm transition-all hover:-translate-y-0.5 hover:shadow-lg",
        paidUp &&
          "border-emerald-300/80 bg-emerald-50/60 dark:border-emerald-800/60 dark:bg-emerald-950/20",
        previousUnpaid !== null &&
          "border-2 border-fuchsia-400/80 dark:border-fuchsia-600/70",
        !paidUp && previousUnpaid === null && alarm && "border-rose-300/70 dark:border-rose-800/60",
        !paidUp && previousUnpaid === null && !alarm && low && "border-amber-300/70 dark:border-amber-800/60",
      )}
      data-previous-unpaid={previousUnpaid !== null || undefined}
      data-paid={paidUp || undefined}
    >
      <div
        className={cn(
          "relative border-b px-4 py-3.5",
          paidUp
            ? "bg-gradient-to-br from-emerald-500/[0.18] via-emerald-500/[0.07] to-transparent"
            : previousUnpaid !== null
            ? "bg-gradient-to-br from-fuchsia-500/[0.16] via-fuchsia-500/[0.06] to-transparent"
            : alarm
              ? "bg-gradient-to-br from-rose-500/[0.12] via-rose-500/[0.05] to-transparent"
              : low
                ? "bg-gradient-to-br from-amber-500/[0.13] via-amber-500/[0.05] to-transparent"
                : "bg-gradient-to-br from-primary/[0.12] via-primary/[0.04] to-transparent",
        )}
      >
        <div className="flex items-start gap-3">
          <div
            className={cn(
              "flex size-10 shrink-0 items-center justify-center rounded-xl ring-1",
              paidUp
                ? "bg-emerald-500/12 text-emerald-600 ring-emerald-500/25 dark:text-emerald-300"
                : previousUnpaid !== null
                ? "bg-fuchsia-500/12 text-fuchsia-600 ring-fuchsia-500/25 dark:text-fuchsia-300"
                : alarm
                  ? "bg-rose-500/10 text-rose-600 ring-rose-500/20"
                  : low
                    ? "bg-amber-500/10 text-amber-600 ring-amber-500/20"
                    : "bg-primary/10 text-primary ring-primary/20",
            )}
          >
            <WalletCards className="size-5" aria-hidden />
          </div>
          <div className="min-w-0 flex-1">
            <button
              type="button"
              onClick={onOpenDetail}
              className="hover:text-primary block max-w-full truncate text-start text-sm font-bold transition-colors"
            >
              {row.student_name}
            </button>
            <div className="mt-1 flex min-w-0 items-center gap-1.5">
              {/* The package's number for this student, big enough to say down a phone line:
                  "#3 is open, #2 isn't paid". */}
              <span
                className="bg-foreground text-background shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums"
                data-testid="package-number"
              >
                {t("card.packageNo", { n: row.sequence_no })}
              </span>
              <span className="text-muted-foreground min-w-0 truncate text-xs">
                {row.label}
              </span>
              {/* Paid ahead: settled from a prepayment, and how many more wait prepaid. */}
              {(row.prepaid || (row.prepaid_blocks_left ?? 0) > 0) && (
                <span
                  className="shrink-0 rounded-md bg-emerald-500/12 px-1.5 py-0.5 text-[10px] font-bold text-emerald-700 dark:text-emerald-300"
                  data-testid="package-prepaid-chip"
                >
                  {(row.prepaid_blocks_left ?? 0) > 0
                    ? tPrepay("chipLeft", { count: row.prepaid_blocks_left ?? 0 })
                    : tPrepay("chip")}
                </span>
              )}
              {/* A centre's block for one subject: which one, at a glance. */}
              {row.subject && (
                <span
                  className="shrink-0 rounded-md bg-violet-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-violet-700 dark:text-violet-300"
                  data-testid="package-subject"
                >
                  {[row.subject.course, row.subject.teacher_name].filter(Boolean).join(" · ")}
                </span>
              )}
            </div>
          </div>
          {paidUp ? (
            <span
              className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-600 px-2 py-0.5 text-[10px] font-bold text-white shadow-sm"
              data-testid="package-paid"
            >
              <BadgeCheck className="size-3" aria-hidden />
              {row.invoice_id !== null ? t("card.paidBadge") : t("card.nothingDue")}
            </span>
          ) : (
            <StatusPill status={row.status} label={t(`status.${row.status}`)} />
          )}
        </div>
      </div>

      <div className="flex flex-1 flex-col p-4">
        {/* Said in words, not only in colour: this block was opened while an earlier one is still
            unpaid — the debt is on the Finished page, so without this nobody looking here sees it. */}
        {previousUnpaid !== null && (
          <div
            className="mb-3 rounded-xl border border-fuchsia-300/70 bg-fuchsia-500/[0.09] px-3 py-2.5 text-[11px] dark:border-fuchsia-800/60"
            data-testid="previous-unpaid"
          >
            <p className="flex items-center gap-1.5 font-bold text-fuchsia-700 dark:text-fuchsia-300">
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
              {t("card.previousUnpaidTitle", { count: previousUnpaid.packages })}
            </p>
            <p className="mt-0.5 leading-4 text-fuchsia-900/80 dark:text-fuchsia-200/85">
              {t("card.previousUnpaidBody", {
                count: previousUnpaid.packages,
                packages: previousUnpaid.sequence_nos
                  .map((n) => `#${n}`)
                  .join(locale.startsWith("ar") ? "، " : ", "),
                amount: previousUnpaid.amounts
                  .map((a) =>
                    formatMoney({ amount: a.amount_minor, currency: a.currency }, locale),
                  )
                  .join(" + "),
              })}
            </p>
          </div>
        )}

        {/* Where this block came from: opened by the renewal, and/or starting with the minutes the
            last lesson of the previous one ran over. */}
        {isActive &&
          (row.opened_automatically || row.absorbed_overdraft_minutes > 0) && (
            <p
              className="mb-3 flex items-start gap-1.5 rounded-xl bg-sky-500/10 px-2.5 py-2 text-[11px] font-semibold text-sky-700 dark:text-sky-300"
              data-testid="package-renewed"
            >
              <RefreshCw className="mt-px size-3.5 shrink-0" aria-hidden />
              <span className="min-w-0">
                {row.opened_automatically && (
                  <span className="block">
                    {t("card.autoOpened", { previous: previousNo })}
                  </span>
                )}
                {row.absorbed_overdraft_minutes > 0 && (
                  <span className="block font-normal opacity-90">
                    {t("card.absorbedFromPrevious", {
                      over: blockMinutes(row.absorbed_overdraft_minutes, lessonMinutes, t, locale),
                      previous: previousNo,
                    })}
                  </span>
                )}
              </span>
            </p>
          )}

        <div className="grid grid-cols-2 gap-2">
          <Metric
            icon={Clock3}
            label={lessonMinutes ? t("card.totalLessons") : t("card.totalHours")}
            value={lessonMinutes ? lessons(row.minutes_sold) : formatHours(row.minutes_sold, locale)}
            tone="violet"
          />
          <Metric
            icon={BookOpenCheck}
            label={t("card.lessonsUsed")}
            value={formatNumber(row.lesson_count, locale)}
            tone="blue"
          />
          <Metric
            icon={RefreshCw}
            label={t("card.remainingShort")}
            value={lessonMinutes ? lessons(row.minutes_remaining) : formatHours(row.minutes_remaining, locale)}
            tone={low ? "amber" : "emerald"}
          />
          <Metric
            icon={WalletCards}
            label={t("card.packageTotal")}
            value={formatMoney(
              { amount: row.price_minor, currency: row.currency },
              locale,
            )}
            tone="slate"
          />
        </div>

        <div className="mt-3.5">
          <div className="mb-1.5 flex items-center justify-between text-[11px]">
            <span className="text-muted-foreground">{lessonMinutes ? t("card.progressLessons") : t("card.progress")}</span>
            <span className="font-bold tabular-nums">
              {formatNumber(row.percent_used, locale)}%
            </span>
          </div>
          <div className="bg-muted flex h-2 overflow-hidden rounded-full">
            <div
              className={cn(
                "h-full rounded-full",
                low ? "bg-amber-500" : "bg-primary",
              )}
              style={{ width: `${Math.min(100, row.percent_used)}%` }}
            />
          </div>
          {isActive && (
            <p
              className="text-muted-foreground mt-1.5 text-[11px]"
              data-testid="package-auto-renew-note"
            >
              {row.auto_renew
                ? t("card.autoRenewNext", { n: row.sequence_no + 1 })
                : t("card.autoRenewOff")}
            </p>
          )}
          {isActive && row.auto_renew && nextTermsText(row, locale, t) !== null && (
            <p
              className="mt-1 rounded-lg bg-sky-500/10 px-2 py-1 text-[11px] font-semibold text-sky-700 dark:text-sky-300"
              data-testid="package-next-terms"
            >
              {t("card.nextTerms", { terms: nextTermsText(row, locale, t) ?? "" })}
            </p>
          )}
        </div>

        {/* The four facts someone rings up about. They sit on their own surface rather than as
            loose lines under a rule — on a card this dense, plain text reads as filler and the
            eye goes straight past the one number that matters. */}
        <dl className="bg-muted/35 mt-3.5 space-y-2 rounded-xl p-3 text-xs">
          <InfoRow
            icon={CalendarDays}
            label={t("card.startDate")}
            value={formatDate(row.starts_on, locale)}
            hint={
              row.expires_on === null
                ? undefined
                : t("card.endsOn", {
                    date: formatDate(row.expires_on, locale),
                  })
            }
          />
          <InfoRow
            icon={WalletCards}
            label={lessonMinutes ? t("card.lessonPrice") : t("card.hourlyRate")}
            value={
              lessonMinutes
                ? t("card.perLesson", { amount: formatMoney({ amount: pricePerLesson(row, lessonMinutes), currency: row.currency }, locale), minutes: lessonMinutes })
                : t("card.perHour", {
                    amount: formatMoney(
                      {
                        amount: row.hourly_rate_minor,
                        currency: row.currency,
                      },
                      locale,
                    ),
                  })
            }
          />
          <InfoRow
            icon={CalendarClock}
            label={t("card.nextLesson")}
            value={
              row.next_lesson_at === null
                ? t("card.noneScheduled")
                : formatDateTime(row.next_lesson_at, timezone, locale)
            }
            hint={upcomingHint(row, t)}
          />
          <InfoRow
            icon={Receipt}
            highlight={owes}
            label={t("card.payment")}
            value={
              row.invoice_id === null
                ? t("card.notBilledYet")
                : row.invoice_status === "PAID"
                  ? row.paid_at !== null
                    ? t("card.paidOn", { date: formatDateTime(row.paid_at, timezone, locale) })
                    : t("card.paid")
                  : owes
                    ? t("card.amountDue", {
                        amount: formatMoney(
                          {
                            amount: row.outstanding_minor,
                            currency: row.currency,
                          },
                          locale,
                        ),
                      })
                    : t("card.invoiceOpen")
            }
            hint={
              row.payment_reference !== null
                ? t("card.paymentReference", {
                    reference: row.payment_reference,
                  })
                : (row.payment_reason ?? undefined)
            }
            danger={owes}
          />
        </dl>

        {row.minutes_overdrawn > 0 &&
          (row.overdraft_absorbed_into !== null ? (
            // Not a debt: the next package started with these minutes already used.
            <p
              className="mt-3 flex items-center gap-1.5 rounded-xl bg-sky-500/10 px-2.5 py-2 text-[11px] font-semibold text-sky-700 dark:text-sky-300"
              data-testid="overdraft-absorbed"
            >
              <RefreshCw className="size-3.5 shrink-0" aria-hidden />
              {t("card.overdraftAbsorbed", {
                over: blockMinutes(row.minutes_overdrawn, lessonMinutes, t, locale),
                next: row.overdraft_absorbed_into,
              })}
            </p>
          ) : (
            <p className="bg-destructive/8 text-destructive mt-3 flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-[11px] font-semibold">
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
              {t("card.overdrawn", {
                over: blockMinutes(row.minutes_overdrawn, lessonMinutes, t, locale),
              })}
            </p>
          ))}

        {row.renewal_held && (
          <p
            className="mt-3 flex items-center gap-1.5 rounded-xl bg-amber-500/10 px-2.5 py-2 text-[11px] font-semibold text-amber-700 dark:text-amber-300"
            data-testid="renewal-held"
          >
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
            {t("card.renewalHeld")}
          </p>
        )}

        {/* What was taught after the block ran out. Those lessons are billed by the hour on the
            student's monthly invoice — a different page — so without this the card said "next
            lesson tomorrow" and nothing about where that lesson's money was going. */}
        {row.gap !== null && (
          <div
            className="mt-3 rounded-xl border border-rose-300/60 bg-rose-500/[0.07] px-3 py-2.5 text-[11px] dark:border-rose-800/50"
            data-testid="package-gap"
          >
            <p className="flex items-center gap-1.5 font-bold text-rose-700 dark:text-rose-300">
              <CalendarX className="size-3.5 shrink-0" aria-hidden />
              {lessonMinutes ? t("card.gapTitleLessons") : t("card.gapTitle")}
            </p>
            <p className="mt-0.5 leading-4 text-rose-900/80 dark:text-rose-200/85">
              {t(lessonMinutes ? "card.gapBodyLessons" : "card.gapBody", {
                count: row.gap.lessons,
                // Pre-formatted so the count wears the same digits as the hours beside it.
                n: formatNumber(row.gap.lessons, locale),
                hours: formatHours(row.gap.minutes, locale),
                amount: row.gap.amounts
                  .map((a) =>
                    formatMoney(
                      { amount: a.amount_minor, currency: a.currency },
                      locale,
                    ),
                  )
                  .join(" + "),
              })}
            </p>
          </div>
        )}
        {row.gap === null &&
          row.awaiting_next_package &&
          row.upcoming_lesson_count > 0 && (
            <p className="mt-3 flex items-start gap-1.5 rounded-xl bg-amber-500/10 px-2.5 py-2 text-[11px] font-semibold text-amber-700 dark:text-amber-400">
              <CalendarX className="mt-px size-3.5 shrink-0" aria-hidden />
              {t("card.noPackageOpen")}
            </p>
          )}

        {/* How many times the family has been reminded, and when last — so whoever picks this up
            next knows it has already been chased before they chase it again. */}
        {(row.reminders_sent > 0 || remindable) && (
          <p
            className={cn(
              "mt-3 flex items-center gap-1.5 rounded-xl px-2.5 py-2 text-[11px] font-semibold",
              row.reminders_sent > 0
                ? "bg-sky-500/10 text-sky-700 dark:text-sky-300"
                : "bg-muted/50 text-muted-foreground",
            )}
            data-testid="package-reminders"
          >
            <BellRing className="size-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 truncate">
              {row.reminders_sent > 0 && row.last_reminded_at !== null
                ? t("card.reminders", {
                    count: row.reminders_sent,
                    n: formatNumber(row.reminders_sent, locale),
                    date: formatDateTime(row.last_reminded_at, timezone, locale),
                  })
                : t("card.noReminders")}
            </span>
          </p>
        )}

        <PackageActions {...props} className="mt-auto border-t pt-3" />
      </div>
    </article>
  );
}

/**
 * A package's actions, in the order they matter for its state: the first `featuredCount` as
 * buttons, the rest behind "⋯". Shared by the full card and the Due page's compact rows, so the two
 * can never offer different things for the same package.
 */
export function PackageActions({
  featuredCount = 2,
  className,
  hide,
  row,
  onOpenDetail,
  onEdit,
  onClose,
  onBillOverdraft,
  onSyncLessons,
  onSendPayment,
  onMarkPaid,
  onSetAside,
  onRenew,
  onReturnToMonthly,
  onRemind,
  onPrepay,
  onCancelPrepay,
  canManage,
  canSendInvoice,
  canMarkPaid,
  syncing,
  sendingPayment,
  reminding,
}: PackageActionProps & {
  featuredCount?: number;
  className?: string;
  /** Action keys this surface leaves out — the Due page puts some outside and drops others. */
  hide?: readonly string[];
}) {
  const t = useTranslations("packages");
  const [copied, setCopied] = useState(false);
  const isActive = row.status === "ACTIVE";
  const owes = row.outstanding_minor > 0;
  const remindable = owes || row.awaiting_next_package;
  const strandedOverdraft = hasStrandedOverdraft(row);
  const invoiceUrl = useInvoiceUrl();
  const paymentUrl = row.invoice_token !== null ? invoiceUrl(row.invoice_token) : null;

  async function copyPaymentLink() {
    if (paymentUrl === null) return;
    await navigator.clipboard.writeText(paymentUrl);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }

  /**
   * Every action this card offers, in the order they matter for THIS package's state. The first
   * two are buttons; the rest sit behind "⋯". It used to be up to eleven buttons at once, which
   * buried the one that mattered (collect what's owed) among the ones that almost never do (sync,
   * copy link). A finished package is a payment to collect, so "Mark as paid" leads, and once it
   * is paid the receipt does.
   */
  const actions: CardAction[] = [];
  const add = (when: boolean, action: CardAction) => {
    if (when) actions.push(action);
  };
  const hasInvoice = row.invoice_id !== null;

  add(canMarkPaid && hasInvoice && owes, {
    key: "markPaid",
    icon: BadgeCheck,
    label: t("actions.markPaid"),
    onClick: onMarkPaid,
    testId: "mark-package-paid",
  });
  // Paid at the end, and the family paid early: the bill is raised now so the payment has a home.
  add(canMarkPaid && canManage && isActive && !hasInvoice && row.bill_timing === "ON_COMPLETION", {
    key: "payEarly",
    icon: BadgeCheck,
    label: t("actions.payEarly"),
    onClick: onMarkPaid,
    testId: "pay-package-early",
  });
  add(canSendInvoice && remindable, {
    key: "remind",
    icon: reminding ? Loader2 : BellRing,
    label: t("actions.remind"),
    onClick: onRemind,
    disabled: reminding,
    spin: reminding,
    testId: "remind-package",
  });
  add(row.payment_proof_url !== null, {
    key: "viewProof",
    icon: FileImage,
    label: t("actions.viewProof"),
    external: `${apiBase()}${row.payment_proof_url}`,
    testId: "package-receipt",
  });
  add(canManage && canMarkPaid && isActive && row.bill_timing === "ON_START" && onPrepay !== undefined, {
    key: "prepay",
    icon: CalendarCheck,
    label: t("actions.prepay"),
    onClick: () => onPrepay?.(),
    testId: "prepay-package",
  });
  add(canManage && (row.open_prepayment_id ?? null) !== null && onCancelPrepay !== undefined, {
    key: "cancelPrepay",
    icon: Undo2,
    label: t("actions.cancelPrepay"),
    onClick: () => onCancelPrepay?.(),
    testId: "cancel-prepay-package",
  });
  add(canManage && row.awaiting_next_package, {
    key: "renew",
    icon: Plus,
    label: t("actions.renew"),
    onClick: onRenew,
    testId: "renew-package",
  });
  add(true, {
    key: "viewLessons",
    icon: BookOpenCheck,
    label: t("actions.viewLessons"),
    onClick: onOpenDetail,
  });
  add(hasInvoice, {
    key: "viewInvoice",
    icon: Receipt,
    label: t("actions.viewInvoice"),
    href: `/invoices?id=${row.invoice_id}`,
  });
  add(canSendInvoice && hasInvoice && !owes, {
    key: "sendPaymentPaid",
    icon: sendingPayment ? Loader2 : MessageCircle,
    label: t("actions.sendPayment"),
    onClick: onSendPayment,
    disabled: sendingPayment,
    spin: sendingPayment,
  });
  if (paymentUrl !== null) {
    actions.push(
      {
        key: "paymentLink",
        icon: ExternalLink,
        label: t("actions.paymentLink"),
        external: paymentUrl,
      },
      {
        key: "copyLink",
        icon: Copy,
        label: t("actions.copyLink"),
        onClick: () => void copyPaymentLink(),
      },
    );
  }
  if (canManage && isActive) {
    actions.push(
      {
        key: "edit",
        icon: Pencil,
        label: t("actions.edit"),
        onClick: onEdit,
        testId: "edit-package",
      },
      {
        key: "sync",
        icon: syncing ? Loader2 : RefreshCw,
        label: t("actions.syncLessons"),
        onClick: onSyncLessons,
        disabled: syncing,
        spin: syncing,
      },
      {
        key: "close",
        icon: Link2,
        label: t("actions.close"),
        onClick: onClose,
        testId: "close-package",
      },
    );
  }
  add(canManage && row.awaiting_next_package, {
    key: "toMonthly",
    icon: ArrowLeftRight,
    label: t("actions.toMonthly"),
    onClick: onReturnToMonthly,
    testId: "package-to-monthly",
  });
  // Extra hours are normally taken off the NEXT package, so there is nothing to bill. This is
  // only for the dead end where no next package will ever come (the student went monthly, or
  // the renewal was cancelled) — last in the menu, never a headline button.
  add(canManage && !isActive && strandedOverdraft && !row.awaiting_next_package, {
    key: "billOverdraft",
    icon: AlertTriangle,
    label: row.lesson_minutes ? t("actions.billOverdraftLessons") : t("actions.billOverdraft"),
    onClick: onBillOverdraft,
    danger: true,
    testId: "bill-overdraft",
  });

  // A student who stopped without paying: off the list the office collects from, still owed.
  add(canManage && row.due && onSetAside !== undefined, {
    key: "setAside",
    icon: row.set_aside_at ? Undo2 : EyeOff,
    label: row.set_aside_at ? t("actions.returnToDue") : t("actions.setAside"),
    onClick: () => onSetAside?.(),
    testId: "set-package-aside",
  });

  const shown = hide ? actions.filter((a) => !hide.includes(a.key)) : actions;
  const featured = shown.slice(0, featuredCount);
  const overflow = shown.slice(featuredCount);

  return (
    <div className={cn("flex items-stretch gap-1.5", className)}>
      {featured.map((action, i) => (
        <ActionChip
          key={action.key}
          action={action}
          tone={action.danger ? "danger" : i === 0 ? "primary" : "neutral"}
        />
      ))}
      {overflow.length > 0 && (
        <DropdownMenu>
          <DropdownMenuTrigger>
            <button
              type="button"
              aria-label={copied ? t("actions.copied") : t("actions.more")}
              title={copied ? t("actions.copied") : t("actions.more")}
              data-testid="package-card-menu"
              className={cn(actionClass(), "w-9 shrink-0 px-0")}
            >
              {copied ? (
                <Check className="size-4 text-emerald-600" aria-hidden />
              ) : (
                <MoreHorizontal className="size-4" aria-hidden />
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent>
            {overflow.map((action) => (
              <MenuAction key={action.key} action={action} />
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  );
}

/** One of the (at most two) actions shown as a button on the card itself. */
function ActionChip({
  action,
  tone,
}: {
  action: CardAction;
  tone: "primary" | "danger" | "neutral";
}) {
  const Icon = action.icon;
  const className = cn(actionClass({ tone }), "min-w-0 flex-1");
  const content = (
    <>
      <Icon
        className={cn("size-3.5 shrink-0", action.spin && "animate-spin")}
        aria-hidden
      />
      <span className="truncate">{action.label}</span>
    </>
  );

  if (action.href !== undefined) {
    return (
      <Link href={action.href} className={className} data-testid={action.testId}>
        {content}
      </Link>
    );
  }
  if (action.external !== undefined) {
    return (
      <a
        href={action.external}
        target="_blank"
        rel="noopener noreferrer"
        className={className}
        data-testid={action.testId}
      >
        {content}
      </a>
    );
  }
  return (
    <button
      type="button"
      onClick={action.onClick}
      disabled={action.disabled}
      data-testid={action.testId}
      className={className}
    >
      {content}
    </button>
  );
}

/** One of the actions behind "⋯". Links stay real links, so open-in-new-tab still works. */
function MenuAction({ action }: { action: CardAction }) {
  const Icon = action.icon;
  const content = (
    <>
      <Icon className={cn(action.spin && "animate-spin")} aria-hidden />
      {action.label}
    </>
  );

  if (action.href !== undefined) {
    return (
      <DropdownMenuItem
        data-testid={action.testId}
        render={<Link href={action.href} />}
      >
        {content}
      </DropdownMenuItem>
    );
  }
  if (action.external !== undefined) {
    return (
      <DropdownMenuItem
        data-testid={action.testId}
        render={
          <a href={action.external} target="_blank" rel="noopener noreferrer" />
        }
      >
        {content}
      </DropdownMenuItem>
    );
  }
  return (
    <DropdownMenuItem
      onClick={action.onClick}
      disabled={action.disabled}
      destructive={action.danger}
      data-testid={action.testId}
    >
      {content}
    </DropdownMenuItem>
  );
}

function Metric({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: typeof Clock3;
  label: string;
  value: string;
  tone: "violet" | "blue" | "emerald" | "amber" | "slate";
}) {
  const colors = {
    violet: "bg-violet-500/10 text-violet-600 dark:text-violet-300",
    blue: "bg-sky-500/10 text-sky-600 dark:text-sky-300",
    emerald: "bg-emerald-500/10 text-emerald-600 dark:text-emerald-300",
    amber: "bg-amber-500/10 text-amber-600 dark:text-amber-300",
    slate: "bg-slate-500/10 text-slate-600 dark:text-slate-300",
  };
  return (
    <div className="bg-muted/35 min-w-0 rounded-xl p-2.5">
      <div className="flex items-center gap-1.5">
        <span
          className={cn(
            "flex size-6 shrink-0 items-center justify-center rounded-lg",
            colors[tone],
          )}
        >
          <Icon className="size-3.5" aria-hidden />
        </span>
        <span className="text-muted-foreground truncate text-[10px] font-medium">
          {label}
        </span>
      </div>
      <p
        className="mt-1.5 truncate text-sm font-bold tabular-nums"
        title={value}
      >
        {value}
      </p>
    </div>
  );
}

function InfoRow({
  icon: Icon,
  label,
  value,
  hint,
  danger,
  highlight,
}: {
  icon: typeof CalendarDays;
  label: string;
  value: string;
  hint?: string;
  danger?: boolean;
  /** Lift this row out of the list — used for a debt, which is never "one of four facts". */
  highlight?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 items-start gap-2",
        highlight &&
          "bg-destructive/10 ring-destructive/20 -mx-1.5 rounded-lg px-1.5 py-1 ring-1",
      )}
    >
      <Icon
        className={cn(
          "mt-0.5 size-3.5 shrink-0",
          highlight ? "text-destructive" : "text-muted-foreground",
        )}
        aria-hidden
      />
      <dt
        className={cn(
          "shrink-0",
          highlight ? "text-destructive/80" : "text-muted-foreground",
        )}
      >
        {label}
      </dt>
      <dd
        className={cn(
          "ms-auto min-w-0 truncate text-end font-semibold",
          danger && "text-destructive",
        )}
      >
        {value}
        {hint && (
          <span className="text-muted-foreground ms-1 font-normal">
            · {hint}
          </span>
        )}
      </dd>
    </div>
  );
}

/**
 * Every action on this card wears the same filled chip, including the two that are links.
 *
 * They used to be bare text on the card's own background, which read as captions rather than
 * as things you could press — and the ones that WERE filled (view, bill overdraft) then looked
 * like the only real buttons. A surface each, and the hierarchy is carried by colour instead.
 */
export function actionClass({
  tone = "neutral",
}: {
  tone?: "neutral" | "primary" | "danger";
} = {}): string {
  return cn(
    "inline-flex min-h-8 items-center justify-center gap-1.5 rounded-lg border px-2 text-[11px] font-semibold transition-colors disabled:opacity-50",
    tone === "primary" &&
      "border-primary/25 bg-primary/10 text-primary hover:bg-primary/18",
    tone === "danger" &&
      "border-destructive/25 bg-destructive/10 text-destructive hover:bg-destructive/18",
    tone === "neutral" &&
      "border-border/70 bg-muted/60 text-foreground/80 hover:bg-muted",
  );
}

function StatusPill({
  status,
  label,
}: {
  status: LessonPackageRow["status"];
  label: string;
}) {
  const tone =
    status === "ACTIVE"
      ? "bg-emerald-500/12 text-emerald-700 ring-emerald-500/25 dark:text-emerald-300"
      : status === "COMPLETED"
        ? "bg-slate-400/12 text-slate-600 ring-slate-400/25 dark:text-slate-300"
        : "bg-muted text-muted-foreground ring-border";
  return (
    <span
      className={cn(
        "shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ring-1",
        tone,
      )}
    >
      {label}
    </span>
  );
}

function formatDate(date: string, locale: string): string {
  return new Intl.DateTimeFormat(
    numeralLocale(locale),
    { dateStyle: "medium", timeZone: "UTC" },
  ).format(new Date(`${date}T00:00:00Z`));
}

/**
 * "15 upcoming" next to "9 left" read as 15 left (EnglishSpirit, 2026-11-10): the timetable runs on
 * past the block's end. A running block counts only the upcoming lessons it still covers; the ones
 * past its end are not shown at all (every academy).
 */
export function upcomingHint(
  row: Pick<LessonPackageRow, "status" | "upcoming_lesson_count" | "upcoming_in_package_count">,
  t: (key: string, values?: Record<string, string | number>) => string,
): string | undefined {
  const count =
    row.status === "ACTIVE" && row.upcoming_in_package_count !== undefined
      ? Math.min(row.upcoming_in_package_count, row.upcoming_lesson_count)
      : row.upcoming_lesson_count;
  return count > 0 ? t("card.upcomingCount", { count }) : undefined;
}
