"use client";

import { Check, CheckCheck, Image as ImageIcon, Loader2, Receipt, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/components/ui/toast";
import { formatMoney } from "@/lib/money";
import {
  dismissClaim,
  fetchClaimProofUrl,
  recordClaim,
  updateDesk,
  type DeskState,
  type DesksHome,
  type PaymentClaim,
  type PaymentsOptions,
} from "@/lib/whatsapp-desks-api";
import { inputClass, useDeskError, useSince } from "./shared";

const RECENT = 5;

/**
 * تحويلات الواتساب, on the payments desk: the switch, and the payments read off the read numbers.
 * A receipt that left nothing to judgement is already on its bill and is listed as recorded; the
 * others wait here for a person, who opens the picture and puts it on a bill, or says it is done.
 */
export function PaymentClaimsBlock({ desk, home, onChanged }: { desk: DeskState; home: DesksHome; onChanged: () => Promise<void> | void }) {
  const t = useTranslations("whatsappDesks");
  const locale = useLocale();
  const toast = useToast();
  const errorText = useDeskError();
  const since = useSince();

  const saved = desk.payments as PaymentsOptions;
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [recording, setRecording] = useState<PaymentClaim | null>(null);
  const [viewing, setViewing] = useState<{ claim: PaymentClaim; url: string } | null>(null);
  const [all, setAll] = useState(false);

  const waiting = home.claims.filter((c) => c.status === "REVIEW");
  const recorded = home.claims.filter((c) => c.status === "RECORDED");
  const noReader = !home.numbers.some((n) => n.kind === "READ");
  const nobodyHears = !desk.targets.some((x) => x.is_active && x.notices.includes("WA_PAYMENTS"));

  const money = (minor: number, currency: string | null) =>
    currency ? formatMoney({ amount: minor, currency }, locale, { trimZeroDecimals: true }) : String(minor / 100);
  const who = (c: PaymentClaim) => c.payer_name ?? c.name ?? c.phone ?? t("payments.payer.unknown");

  async function run(key: string, work: () => Promise<void>) {
    setBusy(key);
    setError("");
    try {
      await work();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy("");
    }
  }

  const save = (next: PaymentsOptions) =>
    run("options", async () => {
      await updateDesk(desk.desk, { send_line_id: desk.send_line_id, payments: next });
      await onChanged();
      toast.success(t("payments.saved"));
    });

  const view = (claim: PaymentClaim) =>
    run(claim.id, async () => {
      setViewing({ claim, url: await fetchClaimProofUrl(claim.id) });
    });

  const closeView = () => {
    if (viewing) URL.revokeObjectURL(viewing.url);
    setViewing(null);
  };

  const dismiss = (claim: PaymentClaim, done: boolean) =>
    run(claim.id, async () => {
      await dismissClaim(claim.id, done);
      await onChanged();
      toast.success(t("payments.dismissed"));
    });

  const facts = (c: PaymentClaim) => (
    <p className="text-sm">
      {c.amount_minor !== null ? (
        <>
          <span className="font-semibold">{money(c.amount_minor, c.currency)}</span>
          {c.method && <span className="text-muted-foreground"> · {t(`payments.method.${c.method}`)}</span>}
        </>
      ) : (
        <span className="text-muted-foreground">{t("payments.amountUnread")}</span>
      )}
      {c.reference && (
        <span className="text-muted-foreground">
          {" · "}
          {t("payments.reference")} <bdi dir="ltr">{c.reference}</bdi>
        </span>
      )}
    </p>
  );

  return (
    <section className="space-y-3 rounded-xl border p-3" aria-label={t("payments.title")} data-testid="desk-payments">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="flex items-center gap-2 text-sm font-semibold">
            <Receipt className="size-4" aria-hidden />
            {t("payments.title")}
          </h4>
          <p className="text-muted-foreground mt-0.5 text-xs">{t("payments.hint")}</p>
        </div>
        <Switch
          checked={saved.enabled}
          disabled={busy !== ""}
          onChange={(e) => void save({ ...saved, enabled: e.target.checked })}
          aria-label={t("payments.title")}
          data-testid="desk-payments-enabled"
        />
      </div>

      {saved.enabled && (
        <div className="space-y-2">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium">{t("payments.mode.label")}</span>
            <select
              className={inputClass}
              value={saved.mode}
              disabled={busy !== ""}
              onChange={(e) => void save({ ...saved, mode: e.target.value as PaymentsOptions["mode"] })}
              data-testid="desk-payments-mode"
            >
              <option value="AUTO">{t("payments.mode.AUTO")}</option>
              <option value="ASK">{t("payments.mode.ASK")}</option>
            </select>
          </label>
          {saved.mode === "AUTO" && <p className="text-muted-foreground text-xs">{t("payments.rule")}</p>}
          {noReader && <p className="text-xs text-amber-700 dark:text-amber-400">{t("payments.noReader")}</p>}
          {nobodyHears && (
            <p className="text-xs text-amber-700 dark:text-amber-400" data-testid="desk-payments-nobody">
              {t("payments.nobodyHears")}
            </p>
          )}
        </div>
      )}

      {error && <AlertBanner variant="error" message={error} onDismiss={() => setError("")} />}

      {(saved.enabled || waiting.length > 0) && (
        <div className="space-y-2">
          <h5 className="text-sm font-semibold">{t("payments.waitingTitle", { n: waiting.length })}</h5>
          {waiting.length === 0 ? (
            <p className="text-muted-foreground rounded-xl border border-dashed p-3 text-xs">{t("payments.noneWaiting")}</p>
          ) : (
            <ul className="space-y-2">
              {waiting.map((c) => (
                <li key={c.id} className="space-y-2 rounded-xl border p-3" data-testid={`desk-claim-${c.id}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold">
                        {who(c)}
                        <span className="text-muted-foreground font-normal"> · {t(`payments.payer.${c.payer ?? "unknown"}`)}</span>
                      </p>
                      {c.phone && (
                        <p className="text-muted-foreground text-xs">
                          <bdi dir="ltr">{c.phone}</bdi>
                        </p>
                      )}
                    </div>
                    <span className="text-muted-foreground text-xs">
                      {c.at && t("waiting.since", { time: since(c.at) })}
                      {c.line_name && ` · ${c.line_name}`}
                    </span>
                  </div>
                  {facts(c)}
                  {c.reason && <p className="text-xs text-amber-700 dark:text-amber-400">{t(`payments.reason.${c.reason}`)}</p>}
                  {c.note && <p className="text-muted-foreground text-xs">{c.note}</p>}
                  {c.bills.length === 0 && <p className="text-muted-foreground text-xs">{t("payments.noBills")}</p>}
                  <div className="flex flex-wrap items-center gap-2">
                    {c.has_proof && (
                      <Button size="sm" variant="outline" disabled={busy !== ""} onClick={() => void view(c)} data-testid={`desk-claim-view-${c.id}`}>
                        {busy === c.id ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <ImageIcon className="size-3.5" aria-hidden />}
                        {t("payments.viewReceipt")}
                      </Button>
                    )}
                    {c.bills.length > 0 && (
                      <Button size="sm" disabled={busy !== ""} onClick={() => setRecording(c)} data-testid={`desk-claim-record-${c.id}`}>
                        <Check className="size-3.5" aria-hidden />
                        {t("payments.record")}
                      </Button>
                    )}
                    <Button size="sm" variant="outline" disabled={busy !== ""} onClick={() => void dismiss(c, true)} data-testid={`desk-claim-done-${c.id}`}>
                      <CheckCheck className="size-3.5" aria-hidden />
                      {t("payments.done")}
                    </Button>
                    <Button size="sm" variant="ghost" disabled={busy !== ""} onClick={() => void dismiss(c, false)} data-testid={`desk-claim-not-${c.id}`}>
                      <X className="size-3.5" aria-hidden />
                      {t("payments.notPayment")}
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {recorded.length > 0 && (
        <div className="space-y-2" data-testid="desk-claims-recorded">
          <h5 className="text-sm font-semibold">{t("payments.recordedTitle", { n: recorded.length })}</h5>
          <ul className="divide-y rounded-xl border">
            {(all ? recorded : recorded.slice(0, RECENT)).map((c) => (
              <li key={c.id} className="space-y-0.5 px-3 py-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-medium">{who(c)}</span>
                  <span className="text-muted-foreground text-xs">{c.resolved_at && t("waiting.since", { time: since(c.resolved_at) })}</span>
                </div>
                {facts(c)}
                {c.recorded_on.length > 0 && <p className="text-muted-foreground text-xs">{t("payments.recordedOn", { bills: c.recorded_on.join("، ") })}</p>}
              </li>
            ))}
          </ul>
          {!all && recorded.length > RECENT && (
            <Button size="sm" variant="ghost" onClick={() => setAll(true)}>
              {t("payments.showAll", { n: recorded.length })}
            </Button>
          )}
        </div>
      )}

      {viewing && (
        <Modal open onClose={closeView} title={t("payments.receiptTitle", { name: who(viewing.claim) })} closeLabel={t("cancel")} size="lg">
          {/* An object URL of a private file: next/image cannot load it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={viewing.url} alt={t("payments.receiptAlt")} className="mx-auto max-h-[70vh] rounded-lg" data-testid="desk-claim-picture" />
        </Modal>
      )}

      {recording && (
        <RecordDialog
          claim={recording}
          name={who(recording)}
          money={money}
          onClose={() => setRecording(null)}
          onSaved={async () => {
            setRecording(null);
            await onChanged();
            toast.success(t("payments.recorded"));
          }}
        />
      )}
    </section>
  );
}

/** Put a waiting payment on one of its payer's open bills: the receipt's amount, never more than the bill owes. */
function RecordDialog({
  claim,
  name,
  money,
  onClose,
  onSaved,
}: {
  claim: PaymentClaim;
  name: string;
  money: (minor: number, currency: string | null) => string;
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const t = useTranslations("whatsappDesks");
  const errorText = useDeskError();

  // The bill the receipt's amount fits is offered first.
  const first = claim.bills.find((b) => b.remaining_minor === claim.amount_minor && b.currency === claim.currency) ?? claim.bills[0]!;
  const amountFor = (billId: string) => {
    const bill = claim.bills.find((b) => b.id === billId)!;
    return String(Math.min(claim.amount_minor ?? bill.remaining_minor, bill.remaining_minor) / 100);
  };
  const [billId, setBillId] = useState(first.id);
  const [amount, setAmount] = useState(() => amountFor(first.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const bill = claim.bills.find((b) => b.id === billId)!;
  const minor = Math.round(Number(amount) * 100);
  const valid = Number.isFinite(minor) && minor > 0;
  const over = valid && minor > bill.remaining_minor;
  const otherCurrency = claim.currency !== null && claim.currency !== bill.currency;

  async function save() {
    setBusy(true);
    setError("");
    try {
      await recordClaim(claim.id, billId, minor);
      await onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={t("payments.recordTitle", { name })}
      closeLabel={t("cancel")}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {t("cancel")}
          </Button>
          <Button disabled={busy || !valid || over} onClick={() => void save()} data-testid="desk-claim-record-save">
            {busy ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Check className="size-4" aria-hidden />}
            {t("payments.confirmRecord")}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <label className="block space-y-1.5">
          <span className="text-xs font-medium">{t("payments.bill")}</span>
          <select
            className={inputClass}
            value={billId}
            onChange={(e) => {
              setBillId(e.target.value);
              setAmount(amountFor(e.target.value));
              setError("");
            }}
            data-testid="desk-claim-bill"
          >
            {claim.bills.map((b) => (
              <option key={b.id} value={b.id}>
                {t("payments.billOption", { name: b.payer_name ?? name, period: b.period, amount: money(b.remaining_minor, b.currency) })}
              </option>
            ))}
          </select>
        </label>
        <label className="block space-y-1.5">
          <span className="text-xs font-medium">{t("payments.amount", { currency: bill.currency })}</span>
          <input
            className={inputClass}
            inputMode="decimal"
            dir="ltr"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            data-testid="desk-claim-amount"
          />
        </label>
        {over && <p className="text-destructive text-xs">{t("payments.amountOver", { amount: money(bill.remaining_minor, bill.currency) })}</p>}
        {otherCurrency && <p className="text-xs text-amber-700 dark:text-amber-400">{t("payments.otherCurrency", { paid: claim.currency ?? "", bill: bill.currency })}</p>}
        {error && <AlertBanner variant="error" message={error} onDismiss={() => setError("")} />}
      </div>
    </Modal>
  );
}
