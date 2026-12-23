"use client";

import { BadgeCheck, ImageOff } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { errorMessage, fromMinor, toMinor } from "@/components/finance/finance-format";
import { useToast } from "@/components/ui/toast";
import { approveProof, fetchProofScreenshot, rejectProof } from "@/lib/api";
import { dayText, moneyText } from "./format";
import { PfDialog } from "./parts";
import { deskToday } from "./platform-data";
import type { OpenDue, PaymentProof } from "./types";
import { sumMoney } from "./work";

/**
 * A client's transfer, looked at and decided on the spot: the picture it sent, what it says it paid, and
 * everything open on its account, service by service, so the total here is the total of the lines above it.
 * Approving records the confirmed amount as money from the client (the book pays the oldest due first);
 * rejecting leaves the dues as they were.
 */
export function ProofReview({
  proof,
  dues,
  onClose,
  onDone,
}: {
  proof: PaymentProof;
  /** Every open due of this client, in any scope. */
  dues: ReadonlyArray<Pick<OpenDue, "id" | "service" | "due_on" | "currency" | "remaining_minor">>;
  onClose: () => void;
  onDone: () => void;
}) {
  const t = useTranslations("platform.proof");
  const tProofs = useTranslations("accounts.proofs");
  const tFinance = useTranslations("finance");
  const locale = useLocale();
  const toast = useToast();
  const [amount, setAmount] = useState(proof.amount_minor ? fromMinor(proof.amount_minor) : "");
  const [picture, setPicture] = useState<{ url: string | null; failed: boolean }>({ url: null, failed: false });
  const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let url: string | null = null;
    let alive = true;
    fetchProofScreenshot(proof.id)
      .then((fresh) => {
        url = fresh;
        if (alive) setPicture({ url: fresh, failed: false });
        else URL.revokeObjectURL(fresh);
      })
      .catch(() => alive && setPicture({ url: null, failed: true }));
    return () => {
      alive = false;
      if (url !== null) URL.revokeObjectURL(url);
    };
  }, [proof.id]);

  const total = useMemo(() => sumMoney(dues.map((d) => ({ currency: d.currency, minor: d.remaining_minor }))), [dues]);
  const claimed = proof.amount_minor ? moneyText([{ currency: proof.currency, minor: proof.amount_minor }], locale) : null;

  const decide = async (run: () => Promise<unknown>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await run();
      toast.success(done);
      onDone();
    } catch (e) {
      setError(errorMessage(e, tFinance("form.errors.generic")));
      setBusy(false);
    }
  };

  const approve = (e: FormEvent) => {
    e.preventDefault();
    const minor = toMinor(amount);
    if (minor === null || minor <= 0) {
      setError(tProofs("amountRequired"));
      return;
    }
    void decide(() => approveProof(proof.id, { amount_minor: minor }), tProofs("approved"));
  };

  return (
    <PfDialog title={t("title")} onClose={onClose} data-testid="proof-review">
      <form onSubmit={approve}>
        <div className="pf-fields">
          <div className="pf-explain">
            <div className="pf-spread">
              <b>{proof.academy_name ?? proof.client_name}</b>
              {total.length > 0 && <span data-testid="proof-total">{t("owes", { amount: moneyText(total, locale) })}</span>}
            </div>
            <div className="pf-slip" style={{ marginBlock: 10, background: "var(--pf-surface)" }}>
              {picture.url !== null ? (
                <a href={picture.url} target="_blank" rel="noopener noreferrer" title={tProofs("view")}>
                  {/* eslint-disable-next-line @next/next/no-img-element -- a private object URL */}
                  <img src={picture.url} alt={t("pictureAlt")} />
                </a>
              ) : picture.failed ? (
                <>
                  <ImageOff aria-hidden />
                  <small>{t("noPicture")}</small>
                </>
              ) : (
                <BadgeCheck aria-hidden />
              )}
              <strong>{tFinance(`method.${proof.method}`)}</strong>
              {claimed !== null && <b>{claimed}</b>}
              <small>{dayText(deskToday(new Date(proof.created_at)), locale, { day: "numeric", month: "long", year: "numeric" })}</small>
              {proof.note && <small>{proof.note}</small>}
              {!rejecting && (
                <button type="button" className="pf-link" style={{ color: "var(--pf-red-ink)" }} disabled={busy} onClick={() => setRejecting(true)}>
                  {t("reject")}
                </button>
              )}
            </div>
            {t("explain")}
          </div>

          {dues.length > 0 && (
            <div data-testid="proof-dues">
              {dues.map((due) => (
                <div className="pf-detail" key={due.id}>
                  <span>
                    {tFinance(`service.${due.service}`)}
                    {" · "}
                    {dayText(due.due_on, locale, { day: "numeric", month: "long" })}
                  </span>
                  <b>{moneyText([{ currency: due.currency, minor: due.remaining_minor }], locale)}</b>
                </div>
              ))}
            </div>
          )}

          {!rejecting && (
            <label className="pf-field">
              {tProofs("confirmAmount", { currency: proof.currency })}
              <input
                type="number"
                inputMode="decimal"
                min={0}
                step="any"
                dir="ltr"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                data-testid="proof-amount"
              />
            </label>
          )}
          {rejecting && <p className="pf-warn">{t("rejectAsk")}</p>}
          {error !== null && (
            <p className="pf-warn" role="alert">
              {error}
            </p>
          )}
        </div>
        <div className="pf-foot">
          <button type="button" className="pf-btn" disabled={busy} onClick={() => (rejecting ? setRejecting(false) : onClose())}>
            {t(rejecting ? "back" : "cancel")}
          </button>
          {rejecting ? (
            <button
              type="button"
              className="pf-btn pf-danger"
              disabled={busy}
              onClick={() => void decide(() => rejectProof(proof.id), tProofs("rejected"))}
              data-testid="proof-reject"
            >
              {t("rejectConfirm")}
            </button>
          ) : (
            <button type="submit" className="pf-btn pf-primary" disabled={busy} data-testid="proof-approve">
              {t(busy ? "saving" : "approve")}
            </button>
          )}
        </div>
      </form>
    </PfDialog>
  );
}
