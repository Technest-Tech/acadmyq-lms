"use client";

import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useToast } from "@/components/ui/toast";
import { useWhatsAppNumber } from "@/components/whatsapp/use-whatsapp-number";
import { errorMessage } from "@/components/finance/finance-format";
import { connectPlatformWhatsApp, getPlatformWhatsApp, logoutPlatformWhatsApp, setPlatformNotifyPhone, testPlatformWhatsApp } from "@/lib/api";
import { PfFormDialog } from "../form-dialog";
import { PfDetail, PfDialog, PfPanel, PfTag } from "../parts";

const NUMBER = { get: getPlatformWhatsApp, connect: connectPlatformWhatsApp, logout: logoutPlatformWhatsApp };

type Step = "pair" | "unlink" | "phone" | null;

/** Our own WhatsApp number: it confirms bookings to the visitor and reminds the office of them. */
export function BookingWhatsApp() {
  const t = useTranslations("platform.sales.number");
  const words = useTranslations("settings.whatsapp");
  const tForm = useTranslations("platform.form");
  const toast = useToast();
  const { wa, state, connected, watching, busy, error, connect, unlink, load } = useWhatsAppNumber(NUMBER);
  const [step, setStep] = useState<Step>(null);
  const [notify, setNotify] = useState<string | null>(null);
  const [testing, setTesting] = useState(false);

  // Read again whenever the link changes: our own number is only known once it has paired.
  const [linked, setLinked] = useState<string | null>(null);
  useEffect(() => {
    getPlatformWhatsApp()
      .then((answer) => {
        setLinked(answer.phone);
        setNotify(answer.notify_phone);
      })
      .catch(() => {});
  }, [state]);
  // Linked: the code has done its work.
  useEffect(() => {
    if (connected) setStep((now) => (now === "pair" ? null : now));
  }, [connected]);

  const test = async () => {
    setTesting(true);
    try {
      const { sent } = await testPlatformWhatsApp();
      if (sent) toast.success(t("tested"));
      else toast.error(t("notTested"));
    } catch (e) {
      toast.error(errorMessage(e, tForm("failed")));
    } finally {
      setTesting(false);
    }
  };
  const unknown = state === "unknown" || (state === null && error !== null);

  return (
    <PfPanel title={t("title")} data-testid="booking-whatsapp">
      <div className="pf-pad">
        <PfDetail
          label={t("ours")}
          hint={t("oursHint")}
          action={
            unknown ? (
              <button type="button" className="pf-btn" disabled={busy} onClick={() => void load()}>
                {words("retry")}
              </button>
            ) : state === null ? null : connected ? (
              <button type="button" className="pf-btn pf-danger" disabled={busy} onClick={() => setStep("unlink")} data-testid="number-unlink">
                {t("unlink")}
              </button>
            ) : (
              <button
                type="button"
                className="pf-btn pf-primary"
                disabled={busy}
                onClick={() => {
                  setStep("pair");
                  void connect();
                }}
                data-testid="number-link"
              >
                {t("link")}
              </button>
            )
          }
        >
          {unknown ? (
            <PfTag tone="orange">{t("unknown")}</PfTag>
          ) : state === null ? (
            "…"
          ) : (
            <>
              {connected && (wa?.phone ?? linked) !== null && <bdi dir="ltr">+{wa?.phone ?? linked}</bdi>} <PfTag tone={connected ? "green" : "red"}>{t(connected ? "connected" : "disconnected")}</PfTag>
            </>
          )}
        </PfDetail>
        <PfDetail
          label={t("notify")}
          hint={t("notifyHint")}
          action={
            <div className="pf-acts">
              {connected && notify !== null && (
                <button type="button" className="pf-btn" disabled={testing} onClick={() => void test()} data-testid="number-test">
                  {t("test")}
                </button>
              )}
              <button type="button" className="pf-btn" onClick={() => setStep("phone")} data-testid="number-phone">
                {t("edit")}
              </button>
            </div>
          }
        >
          {notify === null ? "—" : <bdi dir="ltr">{notify}</bdi>}
        </PfDetail>
        {notify !== null && linked !== null && notify === `+${linked}` && <p className="pf-warn">{t("same")}</p>}
      </div>

      {step === "pair" && (
        <PfDialog title={t("link")} onClose={() => setStep(null)} data-testid="number-pair">
          <div className="pf-fields">
            {error !== null && !watching ? (
              <p className="pf-warn" role="alert">
                {words("unreachableTitle")}. {words("unreachableBody")}
              </p>
            ) : (
              <>
                <ol className="pf-explain" style={{ listStyle: "none" }}>
                  <li>{t("step1")}</li>
                  <li>{t("step2")}</li>
                  <li>{t("step3")}</li>
                </ol>
                <div className="pf-slip" style={{ minHeight: 240, justifyContent: "center" }}>
                  {wa?.qr ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={wa.qr} alt={words("qrAlt")} width={230} height={230} style={{ background: "#fff", padding: 8 }} />
                  ) : (
                    <>
                      <Loader2 size={22} className="pf-spin" aria-hidden />
                      {words(state === "connecting" ? "linking" : "generating")}
                    </>
                  )}
                </div>
                <small>{words("waiting")}</small>
              </>
            )}
          </div>
        </PfDialog>
      )}
      {step === "unlink" && (
        <PfFormDialog
          title={t("unlink")}
          explain={t("unlinkExplain")}
          submit={t("unlink")}
          danger
          onClose={() => setStep(null)}
          onSubmit={async () => {
            if (!(await unlink())) throw new Error(tForm("failed"));
          }}
          data-testid="number-unlink-confirm"
        />
      )}
      {step === "phone" && (
        <PfFormDialog
          title={t("notify")}
          explain={t("notifyExplain")}
          fields={[{ name: "phone", label: t("phone"), type: "tel", value: notify ?? "", maxLength: 32, optional: true }]}
          submit={t("save")}
          onClose={() => setStep(null)}
          onSubmit={async ({ phone = "" }) => setNotify((await setPlatformNotifyPhone(phone)).notify_phone)}
          data-testid="number-phone-form"
        />
      )}
    </PfPanel>
  );
}
