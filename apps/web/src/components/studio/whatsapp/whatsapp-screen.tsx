"use client";

import { CircleCheck, Lock, QrCode, RefreshCw } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useWhatsAppNumber } from "@/components/whatsapp/use-whatsapp-number";
import { connectAcademyWhatsApp, getAcademyWhatsApp, logoutAcademyWhatsApp } from "@/lib/api";
import { useCapability } from "@/lib/capabilities";
import { getCourseMessages, setCourseMessages } from "@/lib/studio-api";
import { StudioButton } from "../button";
import { ConfirmDialog } from "../courses/confirm-dialog";
import { StudioSwitch } from "../courses/fields";
import { StudioEmpty, StudioNote, StudioSkeleton } from "../feedback";
import { StudioPageHeader, StudioPanel } from "../panel";

const NUMBER = { get: getAcademyWhatsApp, connect: connectAcademyWhatsApp, logout: logoutAcademyWhatsApp };

/** What a buyer hears about, in the order it happens. Mirrors LmsWhatsApp::TEMPLATES. */
const MESSAGES = ["placed", "approved", "rejected", "refunded", "opened"] as const;

/**
 * `/lms/whatsapp`: the trainer links their own number, then turns on the order messages that leave
 * from it. For a client whose plan has WhatsApp, and the owner of the number (`settings.manage`);
 * the server asks for both.
 */
export function StudioWhatsAppScreen() {
  const t = useTranslations("courses");
  const { can } = useAuth();
  const has = useCapability("whatsapp.automation");
  return has && can("settings.manage") ? <WhatsApp /> : <StudioEmpty icon={Lock} title={t("noAccess")} />;
}

function WhatsApp() {
  const t = useTranslations("studio.whatsapp");
  const number = useWhatsAppNumber(NUMBER);

  return (
    <div data-testid="studio-whatsapp">
      <StudioPageHeader title={t("title")} subtitle={t("subtitle")} />
      <div className="grid grid-cols-1 items-start gap-[14px] md:gap-5 lg:grid-cols-2">
        <NumberPanel number={number} />
        <MessagesPanel connected={number.wa === null ? null : number.connected} />
      </div>
    </div>
  );
}

function NumberPanel({ number }: { number: ReturnType<typeof useWhatsAppNumber> }) {
  const t = useTranslations("studio.whatsapp");
  const words = useTranslations("settings.whatsapp");
  const { wa, state, connected, watching, busy, error } = number;
  const [unlinking, setUnlinking] = useState(false);
  const unreachable = `${words("unreachableTitle")}. ${words("unreachableBody")}`;

  return (
    <StudioPanel title={t("number")} data-testid="whatsapp-number">
      {error && !unlinking && (
        <StudioNote tone="bad" className="mb-4">
          {unreachable}
        </StudioNote>
      )}

      {wa === null ? (
        error ? (
          <StudioButton icon={RefreshCw} onClick={() => void number.load()}>
            {words("retry")}
          </StudioButton>
        ) : (
          <StudioSkeleton className="rounded-studio-control h-24 w-full" />
        )
      ) : connected ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3" data-testid="whatsapp-connected">
          <CircleCheck className="text-studio-ok size-6 shrink-0" strokeWidth={1.85} aria-hidden />
          <div className="min-w-0 flex-1 basis-[12em]">
            <p className="text-studio-ink text-sm font-bold">{words("connected")}</p>
            {wa.phone && (
              <p className="text-studio-muted text-sm">
                <bdi dir="ltr">+{wa.phone}</bdi>
              </p>
            )}
          </div>
          <StudioButton kind="quiet" size="sm" disabled={busy} onClick={() => setUnlinking(true)}>
            {words("unlink")}
          </StudioButton>
          <p className="text-studio-muted basis-full text-[13px] leading-[1.7]">{t("keepPhone")}</p>
        </div>
      ) : watching ? (
        <div className="grid justify-items-center gap-4" data-testid="whatsapp-pairing">
          <ol className="text-studio-muted grid w-full gap-1 text-sm leading-[1.9]">
            <li>{words("step1")}</li>
            <li>{words("step2")}</li>
            <li>{words("step3")}</li>
          </ol>
          {wa.qr ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={wa.qr}
              alt={words("qrAlt")}
              width={240}
              height={240}
              className="border-studio-rule rounded-studio-control size-60 border bg-white p-2"
            />
          ) : (
            <StudioSkeleton className="rounded-studio-control size-60" />
          )}
          <p role="status" className="text-studio-muted text-[13px]">
            {wa.qr ? words("waiting") : state === "connecting" ? words("linking") : words("generating")}
          </p>
        </div>
      ) : (
        <div className="grid justify-items-start gap-4" data-testid="whatsapp-disconnected">
          <p className="text-studio-muted text-sm leading-[1.9]">
            {state === "unknown" ? unreachable : t("notLinked")}
          </p>
          {state === "unknown" ? (
            <StudioButton icon={RefreshCw} disabled={busy} onClick={() => void number.load()}>
              {words("retry")}
            </StudioButton>
          ) : (
            <StudioButton kind="primary" icon={QrCode} disabled={busy} onClick={() => void number.connect()} data-testid="whatsapp-connect">
              {t("link")}
            </StudioButton>
          )}
        </div>
      )}

      <ConfirmDialog
        open={unlinking}
        title={words("unlinkTitle")}
        body={t("unlinkBody")}
        confirmLabel={words("unlink")}
        busy={busy}
        error={error && unreachable}
        onCancel={() => {
          number.dismissError();
          setUnlinking(false);
        }}
        onConfirm={() => void number.unlink().then((done) => done && setUnlinking(false))}
      />
    </StudioPanel>
  );
}

/** `connected` is null until the number's state is known: no warning is shown on a guess. */
function MessagesPanel({ connected }: { connected: boolean | null }) {
  const t = useTranslations("studio.whatsapp");
  const tCourses = useTranslations("studio.courses");
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<"loadFailed" | "saveFailed" | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      setEnabled((await getCourseMessages()).enabled);
    } catch {
      setError("loadFailed");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const change = async (next: boolean) => {
    setSaving(true);
    setError(null);
    try {
      setEnabled((await setCourseMessages(next)).enabled);
    } catch {
      setError("saveFailed");
    } finally {
      setSaving(false);
    }
  };

  return (
    <StudioPanel title={t("messages")} data-testid="whatsapp-messages">
      {error && (
        <StudioNote
          tone="bad"
          className="mb-3"
          action={
            enabled === null ? (
              <StudioButton size="sm" onClick={() => void load()}>
                {tCourses("retry")}
              </StudioButton>
            ) : undefined
          }
        >
          {t(error)}
        </StudioNote>
      )}
      {enabled === null ? (
        !error && <StudioSkeleton className="rounded-studio-control h-24 w-full" />
      ) : (
        <>
          <StudioSwitch checked={enabled} disabled={saving} onChange={(next) => void change(next)} label={t("switch")} hint={t("switchHint")} />
          {enabled && connected === false && (
            <StudioNote tone="wait" className="mt-2" data-testid="whatsapp-waiting-number">
              {t("needsNumber")}
            </StudioNote>
          )}
          <ul className="border-studio-rule text-studio-muted mt-3 grid gap-2 border-t pt-4 text-sm leading-[1.8]">
            {MESSAGES.map((key) => (
              <li key={key}>{t(`list.${key}`)}</li>
            ))}
          </ul>
          <p className="text-studio-muted mt-4 text-[13px] leading-[1.7]">{t("phoneNote")}</p>
        </>
      )}
    </StudioPanel>
  );
}
