"use client";

import {
  AlarmClock,
  Ban,
  Pencil,
  Banknote,
  BellRing,
  CalendarClock,
  FilePlus,
  FileText,
  GraduationCap,
  History,
  Hourglass,
  Layers,
  Loader2,
  MessageSquare,
  NotebookPen,
  Percent,
  PiggyBank,
  Plus,
  Receipt,
  Send,
  Trash2,
  UserRound,
  Wallet,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { MethodBadge, Panel, Tile, VOIDED_ROW, VoidedPill, dayLabel, monthLabel, toMajorText, waLink } from "@/components/accounting/accounting-ui";
import { CollectModal, type CollectTarget } from "@/components/accounting/collect-modal";
import { RenewalPolicyControl } from "@/components/accounting/renewal-policy-control";
import { RefundCreditModal, SettleModal } from "@/components/accounting/settle-package";
import { SettleSubscriptionModal } from "@/components/accounting/settle-subscription";
import { ReceiptDetailModal } from "@/components/accounting/receipt-detail-modal";
import { useAuth } from "@/components/auth-provider";
import { apiErrorMessage } from "@/components/groups/group-form";
import { fieldClass } from "@/components/groups/group-format";
import { AlertBanner } from "@/components/ui/alert";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import {
  addFamilyCharge,
  addFamilyDiscount,
  applyFamilyDiscountToExisting,
  addFamilyNote,
  cancelFamilyCharge,
  deleteFamilyNote,
  cancelFamilyDiscount,
  updateFamilyDiscount,
  addOpeningBalance,
  endFamilyDiscount,
  createDiscountPreset,
  getFamilyAccount,
  listDiscountPresets,
  remindPayer,
  setFamilyRenewalPolicy,
  type DiscountApplied,
  type DiscountKind,
  type DiscountPreset,
  type DiscountScope,
  type DiscountTarget,
  type FamilyAccount,
  type FamilyCharge,
  type FamilyDiscount,
  type FamilyEvent,
  type UnsettledPackage,
} from "@/lib/accounting-api";
import { useCapability } from "@/lib/capabilities";
import { usePlanLabel } from "@/lib/plan-label";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

type Source = "ALL" | FamilyCharge["source"];

/**
 * The family card's money (docs/groups/01-ACCOUNTING.md) — on the family's own page, for an academy
 * on receipts. One place for a family: what it owes (and how old), the credit it holds, what it
 * paid this year, each child with what they are enrolled in and what is open on them, every open
 * charge with where it comes from (a group, private lessons), and the timeline — receipts,
 * reminders, bills sent and the desk's follow-up notes, promises to pay included.
 *
 * Renders NOTHING for an academy without `accounting` (no request is made either), so every other
 * academy's family page is exactly what it was.
 */
export function FamilyAccountsCard({ guardianId }: { guardianId: string }) {
  const { can } = useAuth();
  const accounting = useCapability("accounting");
  if (!accounting || !can("invoice.read")) return null;
  return <FamilyAccounts guardianId={guardianId} />;
}

function FamilyAccounts({ guardianId }: { guardianId: string }) {
  const t = useTranslations("accounting");
  const planLabel = usePlanLabel();
  const locale = useLocale();
  const [data, setData] = useState<FamilyAccount | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [source, setSource] = useState<Source>("ALL");
  const [collect, setCollect] = useState<CollectTarget | null>(null);
  const [receiptId, setReceiptId] = useState<string | null>(null);
  // Voided receipts/refunds stay on record but out of the way until asked for.
  const [showVoided, setShowVoided] = useState(false);
  // A balance carried in from before the system (Lingo 2026-11-15).
  const [opening, setOpening] = useState(false);
  const [charging, setCharging] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [reminding, setReminding] = useState(false);
  const [note, setNote] = useState("");
  const [followUp, setFollowUp] = useState("");
  const [savingNote, setSavingNote] = useState(false);
  // The charge whose "cancel the due" is being confirmed, with the reason typed for it.
  const [cancellingCharge, setCancellingCharge] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelBusy, setCancelBusy] = useState(false);
  // A subscription closed with lessons paid and not taken, being decided; credit being paid back.
  const [settling, setSettling] = useState<UnsettledPackage | null>(null);
  // A centre's subscription closed waiting on the same decision: settled through its own route.
  const [settlingSubscription, setSettlingSubscription] = useState<UnsettledPackage | null>(null);
  const [refunding, setRefunding] = useState<{ currency: string; credit_minor: number } | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await getFamilyAccount(guardianId));
      setError(null);
    } catch (err) {
      setError(apiErrorMessage(err, t("family.loadFailed")));
    }
  }, [guardianId, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const money = (amount: number, currency: string) => formatMoney({ amount, currency }, locale);
  const charges = useMemo(() => (data?.charges ?? []).filter((c) => source === "ALL" || c.source === source), [data, source]);
  const sources = useMemo(() => new Set((data?.charges ?? []).map((c) => c.source)), [data]);
  const guardianOwes = (data?.charges ?? []).some((c) => c.payer_kind === "GUARDIAN");

  async function cancelCharge(c: FamilyCharge) {
    setCancelBusy(true);
    try {
      const { cancelled } = await cancelFamilyCharge(guardianId, c.id, cancelReason.trim() || null);
      setCancellingCharge(null);
      setCancelReason("");
      setNotice(t("family.chargeCancelled", { amount: money(cancelled.cancelled_minor, cancelled.currency) }));
      void load();
    } catch (err) {
      setNotice(apiErrorMessage(err, t("family.cancelChargeFailed")));
    } finally {
      setCancelBusy(false);
    }
  }

  async function remind() {
    setReminding(true);
    setNotice(null);
    try {
      const res = await remindPayer({ guardian_id: guardianId });
      if (res.sent) setNotice(t("collect.sent", { phone: res.phone ?? "" }));
      else if (res.phone) window.open(waLink(res.phone, res.message), "_blank", "noopener,noreferrer");
      else setNotice(t("collect.noPhone"));
      void load();
    } catch (err) {
      setNotice(apiErrorMessage(err, t("arrears.remindFailed")));
    } finally {
      setReminding(false);
    }
  }

  async function saveNote(e: React.FormEvent) {
    e.preventDefault();
    if (note.trim().length < 2) return;
    setSavingNote(true);
    try {
      await addFamilyNote(guardianId, note.trim(), followUp || null);
      setNote("");
      setFollowUp("");
      await load();
    } catch (err) {
      setNotice(apiErrorMessage(err, t("family.noteFailed")));
    } finally {
      setSavingNote(false);
    }
  }

  async function removeNote(id: string) {
    try {
      await deleteFamilyNote(guardianId, id);
      await load();
    } catch (err) {
      setNotice(apiErrorMessage(err, t("family.noteFailed")));
    }
  }

  if (error) return <AlertBanner variant="error" message={error} />;
  if (!data) {
    return <div className="bg-card h-40 animate-pulse rounded-2xl border shadow-sm" aria-label={t("family.title")} />;
  }

  const owes = data.balance.filter((b) => b.due_minor > 0);

  return (
    <section className="space-y-4" data-testid="family-accounts">
      <div className="from-primary/[0.08] via-card to-card bg-card rounded-2xl border bg-gradient-to-br p-4 shadow-sm sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <h2 className="flex items-center gap-2 text-base font-bold">
            <span className="bg-primary/12 text-primary ring-primary/25 flex size-9 items-center justify-center rounded-xl ring-1">
              <Wallet className="size-4" aria-hidden />
            </span>
            {t("family.title")}
          </h2>
          <div className="flex flex-wrap gap-2">
            {data.can_collect && guardianOwes && (
              <Button type="button" className="gap-1.5" onClick={() => setCollect({ guardian_id: guardianId })} data-testid="family-collect">
                <Wallet className="size-4" aria-hidden />
                {t("sheet.collect")}
              </Button>
            )}
            {data.can_remind && owes.length > 0 && (
              <Button type="button" variant="outline" className="gap-1.5" onClick={() => void remind()} disabled={reminding}>
                {reminding ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <MessageSquare className="size-4" aria-hidden />}
                {t("arrears.remind")}
              </Button>
            )}
            <Link href={`/accounting/statement?guardian_id=${guardianId}`} className="hover:bg-muted inline-flex h-8 items-center gap-1.5 rounded-lg border px-2.5 text-sm font-medium">
              <FileText className="size-4" aria-hidden />
              {t("arrears.statement")}
            </Link>
            {data.can_collect && (
              <Button type="button" variant="outline" className="gap-1.5" onClick={() => setCharging(true)} data-testid="family-add-charge">
                <FilePlus className="size-4" aria-hidden />
                {t("family.charge.button")}
              </Button>
            )}
            {data.can_collect && (
              <Button type="button" variant="outline" className="gap-1.5" onClick={() => setOpening(true)} data-testid="family-opening">
                <History className="size-4" aria-hidden />
                {t("family.opening.button")}
              </Button>
            )}
          </div>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {(owes.length > 0 ? owes : data.balance.slice(0, 1)).map((b) => (
            <Tile key={`due-${b.currency}`} label={t("family.owes")} value={money(b.due_minor, b.currency)} icon={AlarmClock} accent={b.due_minor > 0 ? "rose" : "emerald"} tone={b.due_minor > 0 ? "text-rose-600 dark:text-rose-400" : undefined} />
          ))}
          {owes.length === 0 && data.balance.length === 0 && <Tile label={t("family.owes")} value={t("family.settled")} icon={AlarmClock} accent="emerald" />}
          {data.balance.map((b) => (
            <Tile key={`over-${b.currency}`} label={t("overview.overdue")} value={money(b.overdue_minor, b.currency)} icon={Hourglass} accent="amber" hint={t("overview.overdueHint")} />
          ))}
          {data.balance.filter((b) => b.credit_minor > 0).map((b) => (
            <div key={`credit-${b.currency}`} className="space-y-1.5">
              <Tile label={t("overview.credit")} value={money(b.credit_minor, b.currency)} icon={PiggyBank} accent="violet" />
              {data.can_refund && (
                <Button type="button" size="xs" variant="outline" className="w-full gap-1" onClick={() => setRefunding(b)} data-testid={`family-refund-${b.currency}`}>
                  <Banknote className="size-3.5" aria-hidden />
                  {t("family.refund.button")}
                </Button>
              )}
            </div>
          ))}
          {data.paid_this_year.map((p) => (
            <Tile
              key={`paid-${p.currency}`}
              label={t("family.paidThisYear")}
              value={money(p.amount_minor, p.currency)}
              icon={Receipt}
              accent="emerald"
              hint={data.last_receipt ? t("family.lastPaid", { date: dayLabel(data.last_receipt.received_on, locale) }) : undefined}
            />
          ))}
        </div>

        <div className="mt-4 border-t pt-3">
          <RenewalPolicyControl
            value={data.family.renewal_policy ?? "FREE"}
            canEdit={data.can_collect}
            onChange={async (policy) => {
              await setFamilyRenewalPolicy(guardianId, policy);
              await load();
            }}
          />
        </div>

        {data.next_follow_up && (
          <p className="mt-3 flex items-start gap-2 rounded-xl border border-sky-500/30 bg-sky-500/5 p-3 text-sm">
            <CalendarClock className="mt-0.5 size-4 shrink-0 text-sky-600 dark:text-sky-400" aria-hidden />
            <span>
              <span className="font-semibold">{t("family.followUp", { date: dayLabel(data.next_follow_up.date, locale) })}</span> — {data.next_follow_up.body}
            </span>
          </p>
        )}
      </div>

      {notice && <AlertBanner variant="info" message={notice} onDismiss={() => setNotice(null)} />}

      {/* Subscriptions that ended with lessons paid and not taken: the family is owed, until someone decides. */}
      {(data.unsettled ?? []).length > 0 && (
        <Panel title={t("family.unsettled.title")} icon={PiggyBank} accent="amber">
          <p className="text-muted-foreground mb-2 text-xs">{t("family.unsettled.hint")}</p>
          <ul className="divide-y" data-testid="family-unsettled">
            {(data.unsettled ?? []).map((u) => (
              <li key={u.subscription_id ?? u.package_id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-2.5" data-testid={`unsettled-${u.subscription_id ?? u.package_id}`}>
                <div className="min-w-0">
                  <p className="text-sm font-medium break-words">
                    {u.student_name} · {u.label}
                  </p>
                  <p className="text-muted-foreground text-xs">
                    {[u.closed_on ? t("family.unsettled.closedOn", { date: dayLabel(u.closed_on, locale) }) : null, t("family.unsettled.paidUsed", { paid: money(u.paid_minor, u.currency), used: money(u.used_minor, u.currency) })]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <span className="font-semibold text-amber-700 tabular-nums dark:text-amber-300">{money(u.owed_back_minor, u.currency)}</span>
                  {data.can_settle && (
                    <Button type="button" size="xs" onClick={() => (u.kind === "SUBSCRIPTION" ? setSettlingSubscription(u) : setSettling(u))} data-testid={`unsettled-decide-${u.subscription_id ?? u.package_id}`}>
                      {t("family.unsettled.decide")}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      {/* The children and what each is in */}
      <Panel title={t("family.children")} icon={UserRound} accent="violet">
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {data.children.map((c) => (
            <div key={c.id} className="bg-muted/30 rounded-xl border p-3" data-testid={`family-child-${c.id}`}>
              <div className="flex items-start justify-between gap-2">
                <p className="font-semibold break-words">{c.name}</p>
                <div className="text-end">
                  {c.due.length === 0 ? (
                    <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">{t("family.nothingDue")}</span>
                  ) : (
                    c.due.map((d) => (
                      <p key={d.currency} className="text-sm font-bold text-rose-600 tabular-nums dark:text-rose-400">
                        {money(d.due_minor, d.currency)}
                      </p>
                    ))
                  )}
                </div>
              </div>
              <ul className="mt-2 space-y-1.5 text-sm">
                {c.groups.map((g) => (
                  <li key={g.id} className="flex flex-wrap items-center gap-1.5">
                    <Layers className="text-primary size-3.5 shrink-0" aria-hidden />
                    <Link href={`/groups/${g.id}?tab=accounts`} className="font-medium hover:underline">
                      {g.name}
                    </Link>
                    <span className="text-muted-foreground text-xs">
                      {[g.teacher_name, g.price_minor !== null && g.currency ? t(`sheet.rule.${g.billing_mode as "MONTHLY" | "PER_LESSON" | "COURSE"}`, { price: money(g.price_minor, g.currency) }) : null].filter(Boolean).join(" · ")}
                    </span>
                  </li>
                ))}
                {c.private && (
                  <li className="flex flex-wrap items-center gap-1.5">
                    <GraduationCap className="size-3.5 shrink-0 text-violet-600 dark:text-violet-400" aria-hidden />
                    <span className="font-medium">{t("family.privateLessons")}</span>
                    <span className="text-muted-foreground text-xs">
                      {[planLabel(c.private.plan_label), money(c.private.price_minor, c.private.currency), c.private.teachers.join("، ")].filter(Boolean).join(" · ")}
                    </span>
                  </li>
                )}
                {c.groups.length === 0 && !c.private && <li className="text-muted-foreground text-xs">{t("family.notEnrolled")}</li>}
              </ul>
              {data.can_collect && c.due.length > 0 && (
                <div className="mt-2 flex justify-end">
                  <Button type="button" size="sm" variant="outline" className="gap-1" onClick={() => setCollect({ student_id: c.id })}>
                    <Wallet className="size-3.5" aria-hidden />
                    {t("family.collectFor", { name: c.name })}
                  </Button>
                </div>
              )}
            </div>
          ))}
        </div>
      </Panel>

      {/* Open charges */}
      <Panel
        title={t("family.openCharges")}
        icon={AlarmClock}
        accent="rose"
        action={
          sources.size > 1 ? (
            <div className="no-scrollbar flex gap-1 overflow-x-auto" role="tablist">
              {(["ALL", "GROUP", "PRIVATE", "OTHER"] as Source[])
                .filter((s) => s === "ALL" || sources.has(s as FamilyCharge["source"]))
                .map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="tab"
                    aria-selected={source === s}
                    onClick={() => setSource(s)}
                    className={cn("shrink-0 rounded-full border px-2.5 py-0.5 text-xs font-semibold", source === s ? "border-primary bg-primary/10 text-primary" : "text-muted-foreground")}
                    data-testid={`family-source-${s}`}
                  >
                    {t(`family.source.${s}`)}
                  </button>
                ))}
            </div>
          ) : undefined
        }
      >
        {charges.length === 0 ? (
          <p className="text-muted-foreground py-4 text-center text-sm">{t("family.noCharges")}</p>
        ) : (
          <ul className="divide-y" data-testid="family-charges">
            {charges.map((c) => (
              <li key={c.id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 py-2.5" data-testid={`family-charge-${c.id}`}>
                <div className="min-w-0">
                  <p className="text-sm font-medium break-words">
                    {c.subscription_id ? (
                      <Link href={`/subscriptions?id=${c.subscription_id}`} className="hover:underline" data-testid={`charge-subscription-${c.id}`}>
                        {c.description}
                      </Link>
                    ) : (
                      c.description
                    )}
                  </p>
                  <p className="text-muted-foreground flex flex-wrap items-center gap-1.5 text-xs">
                    <span className={cn("rounded px-1.5 py-0.5 font-semibold", c.source === "GROUP" ? "bg-primary/10 text-primary" : c.source === "PRIVATE" ? "bg-violet-500/10 text-violet-700 dark:text-violet-300" : "bg-muted")}>
                      {c.group_name ?? t(`family.source.${c.source}`)}
                    </span>
                    {c.student_name && <span>{c.student_name}</span>}
                    <span>{dayLabel(c.date, locale)}</span>
                    {c.paid_minor > 0 && <span className="text-amber-700 dark:text-amber-300">{t("collect.partlyPaid", { paid: money(c.paid_minor, c.currency), of: money(c.amount_minor, c.currency) })}</span>}
                    {c.discount_minor > 0 && c.list_amount_minor !== null && (
                      <span className="text-violet-700 dark:text-violet-300" data-testid={`charge-discount-${c.id}`}>
                        {t("family.wasPrice", { list: money(c.list_amount_minor, c.currency), discount: money(c.discount_minor, c.currency), label: c.discount_label ?? "" })}
                      </span>
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-0.5">
                  <span className="font-semibold text-rose-600 tabular-nums dark:text-rose-400">{money(c.remaining_minor, c.currency)}</span>
                  {data.can_collect && c.bill_open && cancellingCharge !== c.id && (
                    <button
                      type="button"
                      className="text-muted-foreground hover:text-destructive text-[11px] underline-offset-2 hover:underline"
                      onClick={() => {
                        setCancellingCharge(c.id);
                        setCancelReason("");
                      }}
                      data-testid={`charge-cancel-${c.id}`}
                    >
                      {t("family.cancelCharge")}
                    </button>
                  )}
                </div>
                {cancellingCharge === c.id && (
                  <div className="bg-muted/30 basis-full space-y-2 rounded-lg border p-2 text-xs" data-testid={`charge-cancel-form-${c.id}`}>
                    {/* A centre's subscription something was paid on runs on: only its money moves (Lingo 2026-11-27). */}
                    <p className="text-muted-foreground">{t(c.subscription_id && c.paid_minor > 0 ? "family.cancelChargeHintSubscription" : "family.cancelChargeHint")}</p>
                    <input
                      className={fieldClass}
                      value={cancelReason}
                      onChange={(e) => setCancelReason(e.target.value)}
                      placeholder={t("family.cancelChargeReason")}
                      maxLength={200}
                      data-testid={`charge-cancel-reason-${c.id}`}
                    />
                    <div className="flex justify-end gap-2">
                      <Button type="button" size="xs" variant="ghost" onClick={() => setCancellingCharge(null)} disabled={cancelBusy}>
                        {t("family.discountBack")}
                      </Button>
                      <Button type="button" size="xs" variant="destructive" className="gap-1" onClick={() => void cancelCharge(c)} disabled={cancelBusy} data-testid={`charge-cancel-confirm-${c.id}`}>
                        {cancelBusy && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                        {t("family.cancelChargeConfirm", { amount: money(c.remaining_minor, c.currency) })}
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {/* Standing discounts: visible entries with a reason and who gave them, never a quietly lower price. */}
      <DiscountsPanel data={data} guardianId={guardianId} onChanged={() => void load()} onNotice={setNotice} />

      {/* Timeline + notes */}
      <Panel title={t("family.timeline")} icon={NotebookPen} accent="sky">
        {data.can_note && (
          <form onSubmit={(e) => void saveNote(e)} className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_auto_auto]" data-testid="family-note-form">
            <input className={fieldClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("family.notePlaceholder")} maxLength={2000} />
            <label className="text-muted-foreground flex items-center gap-2 text-xs">
              <CalendarClock className="size-4 shrink-0" aria-hidden />
              <input type="date" className={cn(fieldClass, "w-40")} value={followUp} min={data.today} onChange={(e) => setFollowUp(e.target.value)} aria-label={t("family.followUpOn")} />
            </label>
            <Button type="submit" className="gap-1.5" disabled={savingNote || note.trim().length < 2}>
              {savingNote ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
              {t("family.addNote")}
            </Button>
          </form>
        )}
        {data.timeline.length === 0 ? (
          <p className="text-muted-foreground py-4 text-center text-sm">{t("family.noEvents")}</p>
        ) : (
          <>
            <ol className="border-border space-y-3 border-s ps-4" data-testid="family-timeline">
              {data.timeline
                .filter((e) => showVoided || !("voided" in e && e.voided))
                .map((e) => (
                  <TimelineItem key={`${e.kind}-${e.id}`} event={e} money={money} onReceipt={setReceiptId} onDelete={(id) => void removeNote(id)} />
                ))}
            </ol>
            {data.timeline.some((e) => "voided" in e && e.voided) && (
              <button type="button" className="text-muted-foreground mt-3 text-xs hover:underline" onClick={() => setShowVoided((v) => !v)} data-testid="family-show-voided">
                {showVoided
                  ? t("family.hideVoided")
                  : t("family.showVoided", { count: data.timeline.filter((e) => "voided" in e && e.voided).length })}
              </button>
            )}
          </>
        )}
      </Panel>

      <CollectModal open={collect !== null} target={collect} onClose={() => setCollect(null)} onRecorded={() => void load()} />
      <ReceiptDetailModal receiptId={receiptId} onClose={() => setReceiptId(null)} onChanged={() => void load()} />
      <SettleModal
        item={settling}
        accounts={(data.refund_accounts ?? []).filter((a) => a.currency === settling?.currency)}
        canRefund={data.can_refund ?? false}
        onClose={() => setSettling(null)}
        onDone={(message) => {
          setSettling(null);
          setNotice(message);
          void load();
        }}
      />
      <SettleSubscriptionModal
        item={settlingSubscription}
        canRefund={data.can_refund ?? false}
        onClose={() => setSettlingSubscription(null)}
        onDone={(message) => {
          setSettlingSubscription(null);
          setNotice(message);
          void load();
        }}
      />
      <ManualChargeModal
        open={charging}
        guardianId={guardianId}
        today={data.today}
        kids={data.children.map((c) => ({ id: c.id, name: c.name, groups: c.groups }))}
        currency={data.balance[0]?.currency ?? data.charges[0]?.currency ?? "EGP"}
        onClose={() => setCharging(false)}
        onDone={(message) => {
          setCharging(false);
          setNotice(message);
          void load();
        }}
      />
      <OpeningBalanceModal
        open={opening}
        guardianId={guardianId}
        currency={data.balance[0]?.currency ?? data.charges[0]?.currency ?? "EGP"}
        onClose={() => setOpening(false)}
        onDone={(message) => {
          setOpening(false);
          setNotice(message);
          void load();
        }}
      />
      <RefundCreditModal
        guardianId={guardianId}
        credit={refunding}
        accounts={data.refund_accounts ?? []}
        onClose={() => setRefunding(null)}
        onDone={(message) => {
          setRefunding(null);
          setNotice(message);
          void load();
        }}
      />
    </section>
  );
}

function TimelineItem({
  event: e,
  money,
  onReceipt,
  onDelete,
}: {
  event: FamilyEvent;
  money: (a: number, c: string) => string;
  onReceipt: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const t = useTranslations("accounting");
  const locale = useLocale();
  const dot = {
    RECEIPT: "bg-emerald-500",
    REMINDER: "bg-amber-500",
    BILL_SENT: "bg-sky-500",
    NOTE: "bg-violet-500",
    REFUND: "bg-amber-600",
  }[e.kind];
  const Icon = { RECEIPT: Receipt, REMINDER: BellRing, BILL_SENT: Send, NOTE: NotebookPen, REFUND: Banknote }[e.kind];

  return (
    <li className="relative">
      <span className={cn("ring-card absolute -start-[1.4rem] top-1.5 size-2.5 rounded-full ring-4", dot)} aria-hidden />
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 text-sm">
          <p className="flex flex-wrap items-center gap-1.5 font-medium">
            <Icon className="text-muted-foreground size-3.5" aria-hidden />
            {e.kind === "RECEIPT" && (
              <button type="button" onClick={() => onReceipt(e.id)} className={cn("hover:underline", e.voided && VOIDED_ROW)}>
                {t("family.event.RECEIPT", { number: e.number, amount: money(e.amount_minor, e.currency) })}
              </button>
            )}
            {e.kind === "RECEIPT" && <MethodBadge method={e.method} />}
            {e.kind === "RECEIPT" && e.voided && (
              <>
                <VoidedPill label={t("register.void")} />
                {e.void_reason && <span className="text-xs text-rose-700 dark:text-rose-300">{e.void_reason}</span>}
              </>
            )}
            {e.kind === "REMINDER" && t("family.event.REMINDER")}
            {e.kind === "BILL_SENT" && t("family.event.BILL_SENT", { period: e.period, amount: money(e.amount_minor, e.currency) })}
            {e.kind === "NOTE" && <span className="font-normal break-words whitespace-pre-line">{e.body}</span>}
            {e.kind === "REFUND" && (
              <span className={cn(e.voided && VOIDED_ROW)}>{t("family.event.REFUND", { number: e.number, amount: money(e.amount_minor, e.currency) })}</span>
            )}
            {e.kind === "REFUND" && e.voided && (
              <>
                <VoidedPill label={t("register.void")} />
                {e.void_reason && <span className="text-xs text-rose-700 dark:text-rose-300">{e.void_reason}</span>}
              </>
            )}
          </p>
          <p className="text-muted-foreground text-xs">
            {dayLabel(e.date, locale)}
            {"by" in e && e.by ? ` · ${e.by}` : ""}
            {e.kind === "NOTE" && e.follow_up_on && <span className="ms-1.5 font-semibold text-sky-700 dark:text-sky-300">· {t("family.followUp", { date: dayLabel(e.follow_up_on, locale) })}</span>}
          </p>
        </div>
        {e.kind === "NOTE" && e.mine && (
          <button type="button" onClick={() => onDelete(e.id)} className="text-muted-foreground hover:text-destructive rounded p-1" aria-label={t("family.deleteNote")}>
            <Trash2 className="size-3.5" aria-hidden />
          </button>
        )}
      </div>
    </li>
  );
}

/** One pick in the discount form's list: a group, or one child's private subscription. */
interface TargetOption {
  key: string;
  kind: "GROUP" | "PRIVATE";
  label: string;
  target: Pick<DiscountTarget, "class_group_id" | "student_id" | "teacher_id">;
}

/**
 * The family's discounts (docs/groups/01-ACCOUNTING.md, F2): each one a percentage or a fixed
 * amount off every charge — for the whole family or one child, on everything, every group, every
 * private lesson, or chosen groups and private subscriptions (any number of each) — with the reason
 * and who gave it. They apply to charges raised from today and, unless unticked, to what is already
 * on the family's open bills too (a paid charge turns into credit). Ending one stops it from a day
 * and cancelling takes it back outright; either way it comes off the open bills it no longer covers.
 */
function DiscountsPanel({ data, guardianId, onChanged, onNotice }: { data: FamilyAccount; guardianId: string; onChanged: () => void; onNotice: (m: string | null) => void }) {
  const t = useTranslations("accounting");
  const locale = useLocale();
  const [adding, setAdding] = useState(false);
  // The discount being corrected in the same form (null = adding a new one).
  const [editingId, setEditingId] = useState<string | null>(null);
  const [kind, setKind] = useState<DiscountKind>("PERCENT");
  const [value, setValue] = useState("");
  const [label, setLabel] = useState("");
  // PICK = only the groups / private subscriptions ticked in `picked`.
  const [scope, setScope] = useState<DiscountScope | "PICK">("ALL");
  const [picked, setPicked] = useState<string[]>([]);
  const [studentId, setStudentId] = useState("");
  // A preset (بنود الخصم) fills kind, value and label; "" = exceptional, typed in.
  const [presets, setPresets] = useState<DiscountPreset[]>([]);
  const [canManagePresets, setCanManagePresets] = useState(false);
  const [presetId, setPresetId] = useState("");
  // Typed in, and kept as a preset for next time.
  const [savePreset, setSavePreset] = useState(false);
  // On by default: a family given a discount expects it on this month's bill, not only the next.
  const [applyExisting, setApplyExisting] = useState(true);
  // From a chosen day only ("the new month"): empty = every open charge, as before.
  const [startsOn, setStartsOn] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The row whose End / Cancel is being confirmed, and the day an End takes effect.
  const [closing, setClosing] = useState<{ id: string; mode: "end" | "cancel" } | null>(null);
  const [endsOn, setEndsOn] = useState(data.today);
  const [closingBusy, setClosingBusy] = useState(false);
  const money = (amount: number, currency: string) => formatMoney({ amount, currency }, locale);
  const currency = data.balance[0]?.currency ?? data.charges[0]?.currency ?? "EGP";

  useEffect(() => {
    if (!adding) return;
    listDiscountPresets()
      .then((r) => {
        setPresets(r.presets.filter((p) => p.is_active));
        setCanManagePresets(r.can_manage);
      })
      .catch(() => setPresets([]));
  }, [adding]);

  function pickPreset(id: string) {
    setPresetId(id);
    const p = presets.find((x) => x.id === id);
    if (!p) return;
    setKind(p.kind);
    setValue(p.kind === "PERCENT" ? String(p.value / 100) : toMajorText(p.value));
    setLabel(p.name);
  }

  // What the discount can be put on, for the chosen child (or every child): each group, and each
  // private subscription — all of a child's private lessons, or one subject's block.
  const options = useMemo<TargetOption[]>(() => {
    const kids = data.children.filter((c) => !studentId || c.id === studentId);
    const groups = new Map<string, { name: string; kids: string[] }>();
    for (const c of kids) {
      for (const g of c.groups) {
        const entry = groups.get(g.id) ?? { name: g.name, kids: [] };
        entry.kids.push(c.name);
        groups.set(g.id, entry);
      }
    }
    const out: TargetOption[] = [...groups.entries()].map(([id, g]) => ({
      key: `g:${id}`,
      kind: "GROUP",
      label: studentId ? g.name : `${g.name} — ${g.kids.join(", ")}`,
      target: { class_group_id: id, student_id: null, teacher_id: null },
    }));
    for (const c of kids) {
      for (const p of c.private_subscriptions ?? []) {
        out.push({
          key: `p:${c.id}:${p.teacher_id ?? ""}`,
          kind: "PRIVATE",
          label: p.teacher_id === null ? t("family.discountPrivateAll", { name: c.name }) : `${c.name} — ${[p.course, p.teacher_name].filter(Boolean).join(" · ")}`,
          target: { class_group_id: null, student_id: c.id, teacher_id: p.teacher_id },
        });
      }
    }
    return out;
  }, [data.children, studentId, t]);
  // A tick on another child's group or subscription drops out when the child changes.
  const pickedOptions = options.filter((o) => picked.includes(o.key));

  const valueNumber = Number.parseFloat(value.replace(",", "."));
  const valid =
    (presetId !== "" || (label.trim().length > 0 && Number.isFinite(valueNumber) && valueNumber > 0 && (kind !== "PERCENT" || valueNumber <= 100))) &&
    (scope !== "PICK" || pickedOptions.length > 0);

  function startEditing(d: FamilyDiscount) {
    setEditingId(d.id);
    setAdding(true);
    setPresetId("");
    setSavePreset(false);
    setKind(d.kind);
    setValue(d.kind === "PERCENT" ? String(d.value / 100) : toMajorText(d.value));
    setLabel(d.label);
    setStudentId(d.student_id ?? "");
    if (d.targets.length > 0) {
      setScope("PICK");
      setPicked(d.targets.map((x) => (x.class_group_id !== null ? `g:${x.class_group_id}` : `p:${x.student_id}:${x.teacher_id ?? ""}`)));
    } else {
      setScope(d.scope);
      setPicked([]);
    }
    setError(null);
  }

  function stopForm() {
    setAdding(false);
    setEditingId(null);
    setValue("");
    setLabel("");
    setScope("ALL");
    setPicked([]);
    setStudentId("");
  }

  async function saveEdit() {
    if (!editingId) return;
    const res = await updateFamilyDiscount(guardianId, editingId, {
      kind,
      value: kind === "PERCENT" ? Math.round(valueNumber) : Math.round(valueNumber * 100),
      label: label.trim(),
      scope: scope === "PICK" ? "ALL" : scope,
      student_id: studentId || null,
      targets: scope === "PICK" ? pickedOptions.map((o) => o.target) : [],
    });
    stopForm();
    onNotice(res.moved.lines > 0 ? t("family.discountUpdatedLines", { count: res.moved.lines }) : t("family.discountUpdated"));
    onChanged();
  }

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError(null);
    if (editingId) {
      try {
        await saveEdit();
      } catch (err) {
        setError(apiErrorMessage(err, t("family.discountFailed")));
      } finally {
        setBusy(false);
      }
      return;
    }
    try {
      const where = {
        scope: scope === "PICK" ? ("ALL" as const) : scope,
        student_id: studentId || null,
        ...(scope === "PICK" ? { targets: pickedOptions.map((o) => o.target) } : {}),
        ...(startsOn ? { starts_on: startsOn } : {}),
        apply_to_existing: applyExisting,
      };
      const typed = { kind, value: kind === "PERCENT" ? Math.round(valueNumber) : Math.round(valueNumber * 100), label: label.trim() };
      let fromPreset = presetId;
      if (fromPreset === "" && savePreset && canManagePresets) {
        fromPreset = (await createDiscountPreset({ name: typed.label, kind: typed.kind, value: typed.value })).preset.id;
      }
      const res = await addFamilyDiscount(guardianId, fromPreset !== "" ? { preset_id: fromPreset, ...where } : { ...typed, ...where });
      setAdding(false);
      setPresetId("");
      setSavePreset(false);
      setValue("");
      setLabel("");
      setScope("ALL");
      setPicked([]);
      setStudentId("");
      setApplyExisting(true);
      setStartsOn("");
      onNotice(res.applied && res.applied.lines > 0 ? appliedText(res.applied) : t("family.discountSaved"));
      onChanged();
    } catch (err) {
      setError(apiErrorMessage(err, t("family.discountFailed")));
    } finally {
      setBusy(false);
    }
  }

  const appliedText = (a: DiscountApplied) => t("family.discountApplied", { count: a.lines, amount: money(a.discount_minor, currency) });

  async function applyToExisting(id: string) {
    try {
      const { applied } = await applyFamilyDiscountToExisting(guardianId, id);
      onNotice(applied.lines > 0 ? appliedText(applied) : t("family.discountNothingToApply"));
      onChanged();
    } catch (err) {
      onNotice(apiErrorMessage(err, t("family.discountFailed")));
    }
  }

  function startClosing(id: string, mode: "end" | "cancel") {
    setClosing({ id, mode });
    setEndsOn(data.today);
  }

  async function confirmClosing() {
    if (!closing) return;
    setClosingBusy(true);
    try {
      const { removed } = closing.mode === "end" ? await endFamilyDiscount(guardianId, closing.id, endsOn) : await cancelFamilyDiscount(guardianId, closing.id);
      setClosing(null);
      onNotice(removed.lines > 0 ? t("family.discountRemoved", { count: removed.lines, amount: money(removed.amount_minor, currency) }) : t("family.discountNothingToRemove"));
      onChanged();
    } catch (err) {
      onNotice(apiErrorMessage(err, t("family.discountFailed")));
    } finally {
      setClosingBusy(false);
    }
  }

  // The open charges carrying a discount now (matched by its name on the charge), for the End /
  // Cancel box to say which keep it and which go back to full price before anything is saved.
  const carrying = (d: FamilyDiscount) =>
    data.charges
      .filter((c) => c.bill_open !== false && (c.discount_label ?? "").split(" + ").map((s) => s.trim()).includes(d.label.trim()))
      .sort((a, b) => a.date.localeCompare(b.date));

  const describe = (d: FamilyDiscount) =>
    d.kind === "PERCENT" ? `${d.value / 100}%` : money(d.value, currency);
  const targetLabel = (x: DiscountTarget) =>
    x.class_group_id !== null
      ? (x.group_name ?? "")
      : x.teacher_id === null
        ? t("family.discountPrivateAll", { name: x.student_name ?? "" })
        : [x.student_name, x.teacher_name].filter(Boolean).join(" — ");
  const reach = (d: FamilyDiscount) =>
    d.targets.length > 0 ? d.targets.map(targetLabel).join("، ") : d.scope === "ALL" ? null : t(`family.discountScope.${d.scope}`);

  return (
    <Panel
      title={t("family.discounts")}
      icon={Percent}
      accent="violet"
      testId="family-discounts"
      action={
        data.can_collect && !adding ? (
          <Button type="button" size="xs" variant="ghost" className="gap-1" onClick={() => setAdding(true)} data-testid="discount-add">
            <Plus className="size-3.5" aria-hidden />
            {t("family.addDiscount")}
          </Button>
        ) : undefined
      }
    >
      {adding && (
        <form onSubmit={(e) => void save(e)} className="bg-muted/30 mb-4 space-y-3 rounded-xl border p-3" data-testid="discount-form">
          {editingId === null && (
          <div className="space-y-1">
            <label className="text-muted-foreground block text-xs">
              {t("family.preset")}
              <select className={cn(fieldClass, "mt-1")} value={presetId} onChange={(e) => pickPreset(e.target.value)} data-testid="discount-preset">
                <option value="">{t("family.presetExceptional")}</option>
                {presets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.kind === "PERCENT" ? `${p.value / 100}%` : money(p.value, currency)}
                  </option>
                ))}
              </select>
            </label>
            <p className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-[11px]">
              {presets.length === 0 && <span>{t("family.noPresets")}</span>}
              {canManagePresets && (
                <Link href="/accounting/treasury?tab=discounts" className="text-primary hover:underline" data-testid="discount-manage-presets">
                  {t("family.managePresets")}
                </Link>
              )}
            </p>
          </div>
          )}
          {editingId !== null && <p className="text-muted-foreground text-xs">{t("family.discountEditHint")}</p>}
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <label className="text-muted-foreground text-xs">
              {t("family.discountKind.PERCENT")} / {t("family.discountKind.FIXED")}
              <select className={cn(fieldClass, "mt-1")} value={kind} onChange={(e) => setKind(e.target.value as DiscountKind)} disabled={presetId !== ""} data-testid="discount-kind">
                <option value="PERCENT">{t("family.discountKind.PERCENT")}</option>
                <option value="FIXED">{t("family.discountKind.FIXED")}</option>
              </select>
            </label>
            <label className="text-muted-foreground text-xs">
              {kind === "PERCENT" ? t("family.discountValuePercent") : t("family.discountValueFixed")}
              <input className={cn(fieldClass, "mt-1")} inputMode="decimal" dir="ltr" value={value} onChange={(e) => setValue(e.target.value)} placeholder={kind === "PERCENT" ? "10" : "100"} disabled={presetId !== ""} data-testid="discount-value" />
            </label>
            <label className="text-muted-foreground text-xs">
              {t("family.discountLabel")}
              <input className={cn(fieldClass, "mt-1")} value={label} onChange={(e) => setLabel(e.target.value)} placeholder={t("family.discountLabelHint")} maxLength={80} disabled={presetId !== ""} data-testid="discount-label" />
            </label>
            <label className="text-muted-foreground text-xs">
              {t("family.discountFor")}
              <select className={cn(fieldClass, "mt-1")} value={studentId} onChange={(e) => setStudentId(e.target.value)} data-testid="discount-student">
                <option value="">{t("family.wholeFamily")}</option>
                {data.children.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-muted-foreground text-xs sm:col-span-2">
              {t("family.source.ALL")}
              <select className={cn(fieldClass, "mt-1")} value={scope} onChange={(e) => setScope(e.target.value as DiscountScope | "PICK")} data-testid="discount-scope">
                {(["ALL", "GROUP", "PRIVATE", "PICK"] as const).map((s) => (
                  <option key={s} value={s}>
                    {t(`family.discountScope.${s}`)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {scope === "PICK" && (
            <fieldset className="space-y-2 rounded-lg border p-2" data-testid="discount-targets">
              <legend className="text-muted-foreground px-1 text-xs">{t("family.discountPick")}</legend>
              {options.length === 0 ? (
                <p className="text-muted-foreground text-xs">{t("family.discountNoTargets")}</p>
              ) : (
                (["GROUP", "PRIVATE"] as const).map((k) => {
                  const list = options.filter((o) => o.kind === k);
                  if (list.length === 0) return null;
                  return (
                    <div key={k} className="space-y-1">
                      <p className="text-muted-foreground text-[11px] font-medium">{k === "GROUP" ? t("family.discountPickGroups") : t("family.discountPickPrivate")}</p>
                      <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                        {list.map((o) => (
                          <label key={o.key} className="flex items-start gap-2 text-xs">
                            <input
                              type="checkbox"
                              className="mt-0.5 size-4 shrink-0"
                              checked={picked.includes(o.key)}
                              onChange={(e) => setPicked((p) => (e.target.checked ? [...p, o.key] : p.filter((x) => x !== o.key)))}
                              data-testid={`discount-target-${o.key}`}
                            />
                            <span className="break-words">{o.label}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  );
                })
              )}
            </fieldset>
          )}
          {editingId === null && (
            <label className="block text-xs">
              <span className="font-medium">{t("family.discountStartsOn")}</span>
              <input type="date" className={cn(fieldClass, "mt-1")} value={startsOn} onChange={(e) => setStartsOn(e.target.value)} data-testid="discount-starts-on" />
              <span className="text-muted-foreground mt-1 block text-[11px]">{startsOn ? t("family.discountStartsOnSet") : t("family.discountStartsOnEmpty")}</span>
            </label>
          )}
          {editingId === null && (
          <label className="flex items-start gap-2 text-xs">
            <input type="checkbox" className="mt-0.5 size-4" checked={applyExisting} onChange={(e) => setApplyExisting(e.target.checked)} data-testid="discount-apply-existing" />
            <span>
              {t("family.applyToExisting")}
              <span className="text-muted-foreground block text-[11px]">{t("family.applyToExistingHint")}</span>
            </span>
          </label>
          )}
          {editingId === null && presetId === "" && canManagePresets && (
            <label className="flex items-center gap-2 text-xs">
              <input type="checkbox" className="size-4" checked={savePreset} onChange={(e) => setSavePreset(e.target.checked)} data-testid="discount-save-preset" />
              {t("family.saveAsPreset")}
            </label>
          )}
          {error && <AlertBanner variant="error" message={error} />}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" onClick={stopForm} disabled={busy}>
              {t("collect.cancel")}
            </Button>
            <Button type="submit" size="sm" disabled={busy || !valid} data-testid="discount-save">
              {busy ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : editingId ? <Pencil className="size-3.5" aria-hidden /> : <Plus className="size-3.5" aria-hidden />}
              {editingId ? t("family.saveDiscountEdit") : t("family.addDiscount")}
            </Button>
          </div>
        </form>
      )}

      {data.discounts.length === 0 ? (
        <p className="text-muted-foreground py-3 text-center text-sm">{t("family.noDiscounts")}</p>
      ) : (
        <ul className="divide-y" data-testid="discount-list">
          {data.discounts.map((d) => (
            <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm" data-testid={`discount-${d.id}`}>
              <div className={cn("min-w-0", !d.active && "opacity-60")}>
                <p className="font-medium break-words">
                  <span className="text-violet-700 tabular-nums dark:text-violet-300">{describe(d)}</span> · {d.label}
                </p>
                <p className="text-muted-foreground text-xs break-words">
                  {[d.student_name ?? t("family.wholeFamily"), reach(d), d.by].filter(Boolean).join(" · ")}
                  {" · "}
                  {d.cancelled ? t("family.cancelled") : d.active ? t("family.since", { date: dayLabel(d.starts_on, locale) }) : t("family.ended", { date: dayLabel(d.ends_on ?? d.starts_on, locale) })}
                </p>
              </div>
              {/* An ended discount can still be cancelled: that takes it off the open bills from before its end too. */}
              {!d.cancelled && data.can_collect && closing?.id !== d.id && (
                <div className="flex flex-wrap gap-1">
                  {d.active && (
                    <>
                      <Button type="button" size="xs" variant="ghost" className="gap-1" onClick={() => startEditing(d)} data-testid={`discount-edit-${d.id}`}>
                        <Pencil className="size-3.5" aria-hidden />
                        {t("family.editDiscount")}
                      </Button>
                      <Button type="button" size="xs" variant="ghost" className="gap-1" onClick={() => void applyToExisting(d.id)} title={t("family.applyToExistingHint")} data-testid={`discount-apply-${d.id}`}>
                        <History className="size-3.5" aria-hidden />
                        {t("family.applyToExistingShort")}
                      </Button>
                      <Button type="button" size="xs" variant="ghost" className="gap-1" onClick={() => startClosing(d.id, "end")} title={t("family.endDiscountHint")} data-testid={`discount-end-${d.id}`}>
                        <CalendarClock className="size-3.5" aria-hidden />
                        {t("family.endDiscount")}
                      </Button>
                    </>
                  )}
                  <Button type="button" size="xs" variant="ghost" className="text-destructive gap-1" onClick={() => startClosing(d.id, "cancel")} title={t("family.cancelDiscountHint")} data-testid={`discount-cancel-${d.id}`}>
                    <Ban className="size-3.5" aria-hidden />
                    {t("family.cancelDiscount")}
                  </Button>
                </div>
              )}
              {closing?.id === d.id && (
                <div className="bg-muted/30 basis-full space-y-2 rounded-lg border p-2 text-xs" data-testid={`discount-closing-${d.id}`}>
                  {closing.mode === "end" && (
                    <label className="text-muted-foreground block">
                      {t("family.endDiscountFrom")}
                      <input type="date" className={cn(fieldClass, "mt-1")} value={endsOn} min={d.starts_on} onChange={(e) => setEndsOn(e.target.value)} data-testid={`discount-ends-on-${d.id}`} />
                    </label>
                  )}
                  <p className="text-muted-foreground">{closing.mode === "end" ? t("family.endDiscountHint") : t("family.cancelDiscountHint")}</p>
                  {carrying(d).length > 0 && (
                    <ul className="divide-y rounded-lg border bg-card" data-testid={`discount-preview-${d.id}`}>
                      {carrying(d).map((c) => {
                        const keeps = closing.mode === "end" && !!endsOn && c.date < endsOn;
                        return (
                          <li key={c.id} className="flex items-center justify-between gap-2 px-2 py-1.5" data-testid={`discount-preview-row-${c.id}`}>
                            <span className="min-w-0">
                              <span className="block truncate font-medium">{c.description}</span>
                              <span className="text-muted-foreground">
                                {dayLabel(c.date, locale)}
                                {c.student_name ? ` · ${c.student_name}` : ""}
                              </span>
                            </span>
                            <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", keeps ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300" : "bg-rose-500/10 text-rose-700 dark:text-rose-300")} data-keeps={keeps ? "1" : "0"}>
                              {keeps ? t("family.previewKeeps") : t("family.previewLoses", { amount: money(c.list_amount_minor ?? c.amount_minor, c.currency) })}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                  <div className="flex justify-end gap-2">
                    <Button type="button" size="xs" variant="ghost" onClick={() => setClosing(null)} disabled={closingBusy}>
                      {t("family.discountBack")}
                    </Button>
                    <Button type="button" size="xs" variant="destructive" className="gap-1" onClick={() => void confirmClosing()} disabled={closingBusy || (closing.mode === "end" && !endsOn)} data-testid={`discount-confirm-${d.id}`}>
                      {closingBusy && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                      {closing.mode === "end" ? t("family.endDiscountConfirm") : t("family.cancelDiscountConfirm")}
                    </Button>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/**
 * What a family carried in from before the system: an old amount they owe (becomes a charge on their
 * account), or money they already had with the academy (pays their charges first — never counted as
 * money in, never added to a treasury account).
 */
/**
 * مستحق يدوي (Lingo 2026-11-21): a charge typed by hand on one child (or the family), for a month,
 * when nothing raised it on its own. It lands on the family's account like any other charge.
 */
function ManualChargeModal({
  open,
  guardianId,
  today,
  kids,
  currency,
  onClose,
  onDone,
}: {
  open: boolean;
  guardianId: string;
  today: string;
  kids: { id: string; name: string; groups: FamilyAccount["children"][number]["groups"] }[];
  currency: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const t = useTranslations("accounting");
  const locale = useLocale();
  const [studentId, setStudentId] = useState(kids.length === 1 ? kids[0]!.id : "");
  const [description, setDescription] = useState("");
  const [amount, setAmount] = useState("");
  const [period, setPeriod] = useState(today.slice(0, 7));
  // The group picked from the child's list (Lingo 2026-11-22): it fills the description and the
  // amount, both still editable. Typing over the description lets go of it.
  const [groupId, setGroupId] = useState<string | null>(null);
  const groups = kids.find((k) => k.id === studentId)?.groups ?? [];
  const groupText = (name: string, ym: string) => (/^\d{4}-\d{2}$/.test(ym) ? `${name} — ${monthLabel(ym, locale)}` : name);

  function pickGroup(g: (typeof groups)[number]) {
    setGroupId(g.id);
    setDescription(groupText(g.name, period));
    if (g.price_minor !== null && (g.currency ?? currency) === currency) setAmount(toMajorText(g.price_minor));
  }

  function pickStudent(id: string) {
    setStudentId(id);
    setGroupId(null);
  }

  function pickPeriod(ym: string) {
    setPeriod(ym);
    const g = groups.find((x) => x.id === groupId);
    if (g) setDescription(groupText(g.name, ym));
  }
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const minor = Math.round(Number.parseFloat(amount.replace(",", ".")) * 100);
  const valid = Number.isFinite(minor) && minor > 0 && description.trim().length >= 2;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      await addFamilyCharge(guardianId, { student_id: studentId || null, description: description.trim(), amount_minor: minor, period: period || null, currency });
      setDescription("");
      setAmount("");
      setGroupId(null);
      onDone(t("family.charge.saved", { amount: formatMoney({ amount: minor, currency }, locale) }));
    } catch (err) {
      setError(apiErrorMessage(err, t("family.discountFailed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={t("family.charge.title")} description={t("family.charge.description")} size="sm">
      <form onSubmit={(e) => void save(e)} className="space-y-3" data-testid="charge-form">
        <label className="block text-sm font-medium">
          {t("family.charge.student")}
          <select className={cn(fieldClass, "mt-1.5")} value={studentId} onChange={(e) => pickStudent(e.target.value)} data-testid="charge-student">
            <option value="">{t("family.charge.wholeFamily")}</option>
            {kids.map((k) => (
              <option key={k.id} value={k.id}>
                {k.name}
              </option>
            ))}
          </select>
        </label>
        {groups.length > 0 && (
          <div className="space-y-1.5">
            <span className="block text-sm font-medium">{t("family.charge.groups")}</span>
            <div className="flex flex-wrap gap-1.5" data-testid="charge-groups">
              {groups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => pickGroup(g)}
                  aria-pressed={groupId === g.id}
                  className={cn(
                    "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                    groupId === g.id ? "border-primary bg-primary/10 text-primary" : "hover:bg-muted",
                  )}
                  data-testid={`charge-group-${g.id}`}
                >
                  {g.name}
                  {g.price_minor !== null && <span className="text-muted-foreground ms-1 tabular-nums">{formatMoney({ amount: g.price_minor, currency: g.currency ?? currency }, locale)}</span>}
                </button>
              ))}
            </div>
          </div>
        )}
        <label className="block text-sm font-medium">
          {t("family.charge.what")}
          <input
            className={cn(fieldClass, "mt-1.5")}
            maxLength={200}
            value={description}
            onChange={(e) => {
              setDescription(e.target.value);
              setGroupId(null);
            }}
            placeholder={t("family.charge.whatPlaceholder")}
            data-testid="charge-description"
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="block text-sm font-medium">
            {t("family.charge.amount", { currency })}
            <input className={cn(fieldClass, "mt-1.5 text-lg font-semibold")} inputMode="decimal" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="charge-amount" />
          </label>
          <label className="block text-sm font-medium">
            {t("family.charge.month")}
            <input type="month" className={cn(fieldClass, "mt-1.5")} value={period} onChange={(e) => pickPeriod(e.target.value)} data-testid="charge-period" />
          </label>
        </div>
        {/* It is what they owe, not money taken: collecting it is the Collect button, as for any charge. */}
        <p className="text-muted-foreground text-xs" data-testid="charge-amount-hint">{t("family.charge.amountHint")}</p>
        <p className="text-muted-foreground text-xs">{t("family.charge.hint")}</p>
        {error && <AlertBanner variant="error" message={error} />}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
            {t("collect.cancel")}
          </Button>
          <Button type="submit" disabled={busy || !valid} data-testid="charge-save">
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {t("family.charge.save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

function OpeningBalanceModal({
  open,
  guardianId,
  currency,
  onClose,
  onDone,
}: {
  open: boolean;
  guardianId: string;
  currency: string;
  onClose: () => void;
  onDone: (message: string) => void;
}) {
  const t = useTranslations("accounting");
  const locale = useLocale();
  const [kind, setKind] = useState<"DUE" | "CREDIT">("DUE");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const minor = Math.round(Number.parseFloat(amount.replace(",", ".")) * 100);
  const valid = Number.isFinite(minor) && minor > 0;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return;
    setBusy(true);
    setError(null);
    try {
      await addOpeningBalance(guardianId, { kind, amount_minor: minor, currency, note: note.trim() || null });
      setAmount("");
      setNote("");
      onDone(t(kind === "DUE" ? "family.opening.savedDue" : "family.opening.savedCredit", { amount: formatMoney({ amount: minor, currency }, locale) }));
    } catch (err) {
      setError(apiErrorMessage(err, t("family.discountFailed")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={t("family.opening.title")} description={t("family.opening.description")} size="sm">
      <form onSubmit={(e) => void save(e)} className="space-y-3" data-testid="opening-form">
        <div className="grid grid-cols-1 gap-2">
          {(["DUE", "CREDIT"] as const).map((k) => (
            <label key={k} className={cn("flex cursor-pointer items-start gap-2 rounded-xl border p-3 text-sm", kind === k && "border-primary bg-primary/5")}>
              <input type="radio" name="opening-kind" className="accent-primary mt-0.5" checked={kind === k} onChange={() => setKind(k)} data-testid={`opening-kind-${k}`} />
              <span>
                <span className="font-semibold">{t(`family.opening.${k}`)}</span>
                <span className="text-muted-foreground block text-xs">{t(`family.opening.${k}Hint`)}</span>
              </span>
            </label>
          ))}
        </div>
        <label className="block text-sm font-medium">
          {t("collect.amount", { currency })}
          <input className={cn(fieldClass, "mt-1.5 text-lg font-semibold")} inputMode="decimal" dir="ltr" value={amount} onChange={(e) => setAmount(e.target.value)} data-testid="opening-amount" />
        </label>
        <label className="block text-sm font-medium">
          {t("collect.note")}
          <input className={cn(fieldClass, "mt-1.5")} maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("family.opening.notePlaceholder")} data-testid="opening-note" />
        </label>
        {error && <AlertBanner variant="error" message={error} />}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
            {t("collect.cancel")}
          </Button>
          <Button type="submit" disabled={busy || !valid} data-testid="opening-save">
            {busy && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {t("family.opening.save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
