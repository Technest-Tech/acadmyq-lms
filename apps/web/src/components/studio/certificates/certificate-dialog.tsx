"use client";

import { Ban, Check, Copy, Download, PencilLine, RotateCcw } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";
import type { CertLang } from "@/components/certificates/certificate-designs";
import { ScaledCertificate } from "@/components/certificates/editor-fields";
import { printImages, type PrintImages } from "@/components/certificates/print-images";
import { useCopyLink } from "@/components/courses/course-link";
import {
  CERTIFICATE_NAME_LENGTH,
  CERTIFICATE_REASON_LENGTH,
  useCertificateActions,
} from "@/components/courses/use-certificates";
import { certificateDate } from "@/components/learn/use-certificate";
import { printCertificates, type CertificateRow, type PrintableCertificate } from "@/lib/studio-api";
import { StudioButton } from "../button";
import { fieldClass, StudioField, textareaFieldClass } from "../courses/fields";
import { StudioDialog } from "../dialog";
import { StudioNote, StudioSkeleton } from "../feedback";
import { StudioFact } from "../list-states";
import { CertificateLanguage } from "./language";
import { IssuedCertificate, useCertificatePdf } from "./use-certificate-pdf";

/**
 * One certificate: how it is printed, its PDF and the link that checks it, and what the trainer can
 * do to it. A name is put right on the same number; a certificate is taken back with a reason and can
 * be given back. One that was taken back is not drawn and has no PDF.
 */
export function CertificateDialog({
  certificate,
  canManage,
  onClose,
  onChanged,
}: {
  certificate: CertificateRow;
  canManage: boolean;
  onClose: () => void;
  onChanged: (now: CertificateRow, what: "renamed" | "revoked" | "restored") => void;
}) {
  const t = useTranslations("studio.certificates.register");
  const locale = useLocale();
  const [lang, setLang] = useState<CertLang>(locale === "ar" ? "ar" : "en");
  const [doing, setDoing] = useState<"rename" | "revoke" | null>(null);
  const [name, setName] = useState(certificate.learner_name);
  const [reason, setReason] = useState("");
  const actions = useCertificateActions();
  const drawing = useDrawing(certificate);
  const pdf = useCertificatePdf();
  const [pdfFailed, setPdfFailed] = useState(false);
  const form = useId();
  const valid = certificate.status === "VALID";
  const ready = drawing.state === "ready" ? drawing : null;

  function start(what: "rename" | "revoke" | null) {
    actions.dismiss();
    setName(certificate.learner_name);
    setReason("");
    setDoing(what);
  }

  async function act(run: Promise<CertificateRow | null>, what: "renamed" | "revoked" | "restored") {
    const now = await run;
    if (now === null) return;
    setDoing(null);
    onChanged(now, what);
  }

  const footer =
    doing !== null ? (
      <>
        <StudioButton kind="quiet" disabled={actions.busy} onClick={() => start(null)}>
          {t("back")}
        </StudioButton>
        <StudioButton
          type="submit"
          form={form}
          kind={doing === "revoke" ? "danger" : "primary"}
          disabled={
            actions.busy ||
            (doing === "revoke" ? reason.trim() === "" : name.trim() === "" || name.trim() === certificate.learner_name)
          }
          data-testid="certificate-submit"
        >
          {t(doing === "revoke" ? "revoke.confirm" : "rename.save")}
        </StudioButton>
      </>
    ) : valid ? (
      <>
        {certificate.verify_url !== null && <CopyLink url={certificate.verify_url} />}
        <StudioButton
          kind="primary"
          icon={Download}
          disabled={ready === null || pdf.progress !== null}
          onClick={async () => {
            if (ready === null) return;
            setPdfFailed(false);
            const made = await pdf.save(async () => [ready.certificate], {
              lang,
              name: ([one]) => [one?.learner_name ?? "", one?.course_title ?? ""],
            });
            setPdfFailed(made === "failed");
          }}
          data-testid="certificate-pdf"
        >
          {pdf.progress !== null ? t("pdf.making") : t("pdf.one")}
        </StudioButton>
      </>
    ) : (
      canManage && (
        <StudioButton
          kind="primary"
          icon={RotateCcw}
          disabled={actions.busy}
          onClick={() => void act(actions.restore(certificate.id), "restored")}
          data-testid="certificate-restore"
        >
          {t("restore")}
        </StudioButton>
      )
    );

  return (
    <StudioDialog open onClose={onClose} size="xl" title={t("one", { name: certificate.learner_name })} footer={footer || undefined}>
      <div className="grid grid-cols-1 gap-4" data-testid="certificate-dialog">
        {actions.error !== null && <StudioNote tone="bad">{actions.error}</StudioNote>}
        {pdfFailed && <StudioNote tone="bad">{t("pdf.failed")}</StudioNote>}
        {!valid && (
          <StudioNote tone="bad" icon={Ban} data-testid="certificate-revoked">
            {t("revokedOn", { date: certificate.revoked_on === null ? "" : certificateDate(certificate.revoked_on, locale) })}{" "}
            {certificate.revoked_reason !== null && (
              <>
                {t("column.reason")}: <bdi>{certificate.revoked_reason}</bdi>
              </>
            )}
          </StudioNote>
        )}

        <dl className="grid grid-cols-1 gap-3 text-sm sm:grid-cols-3">
          <StudioFact label={t("column.course")}>
            <bdi>{certificate.course_title}</bdi>
          </StudioFact>
          <StudioFact label={t("column.serial")}>
            <bdi dir="ltr">{certificate.serial}</bdi>
          </StudioFact>
          <StudioFact label={t("column.issued")}>{certificateDate(certificate.issued_on, locale)}</StudioFact>
        </dl>

        {valid && doing !== "revoke" && (
          <div className="grid grid-cols-1 gap-3">
            <CertificateLanguage lang={lang} onLang={setLang} />
            {drawing.state === "failed" ? (
              <StudioNote
                tone="bad"
                action={
                  <StudioButton size="sm" onClick={drawing.retry}>
                    {t("retry")}
                  </StudioButton>
                }
              >
                {t("drawFailed")}
              </StudioNote>
            ) : ready === null ? (
              <StudioSkeleton className="aspect-[1123/794] w-full" />
            ) : (
              <ScaledCertificate className="border-studio-rule-strong border">
                <IssuedCertificate certificate={ready.certificate} images={ready.images} lang={lang} />
              </ScaledCertificate>
            )}
          </div>
        )}

        {doing === "rename" && (
          <form
            id={form}
            onSubmit={(e) => {
              e.preventDefault();
              void act(actions.rename(certificate.id, name), "renamed");
            }}
          >
            <StudioField label={t("rename.label")} hint={t("rename.hint")}>
              {(field) => (
                <input
                  {...field}
                  autoFocus
                  value={name}
                  maxLength={CERTIFICATE_NAME_LENGTH}
                  onChange={(e) => setName(e.target.value)}
                  dir="auto"
                  className={fieldClass}
                />
              )}
            </StudioField>
          </form>
        )}

        {doing === "revoke" && (
          <form
            id={form}
            className="grid grid-cols-1 gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              void act(actions.revoke(certificate.id, reason), "revoked");
            }}
          >
            <p className="text-studio-muted text-sm leading-[1.9]">{t("revoke.effect")}</p>
            <StudioField label={t("revoke.reason")} hint={t("revoke.reasonHint")}>
              {(field) => (
                <textarea
                  {...field}
                  autoFocus
                  rows={3}
                  value={reason}
                  maxLength={CERTIFICATE_REASON_LENGTH}
                  onChange={(e) => setReason(e.target.value)}
                  dir="auto"
                  className={textareaFieldClass}
                />
              )}
            </StudioField>
          </form>
        )}

        {canManage && valid && doing === null && (
          <div className="border-studio-rule flex flex-wrap gap-2 border-t pt-4">
            <StudioButton size="sm" icon={PencilLine} onClick={() => start("rename")}>
              {t("rename.open")}
            </StudioButton>
            <StudioButton size="sm" kind="danger" icon={Ban} onClick={() => start("revoke")}>
              {t("revoke.open")}
            </StudioButton>
          </div>
        )}
      </div>
      {pdf.stage}
    </StudioDialog>
  );
}

/** The address of the page that checks this certificate. */
function CopyLink({ url }: { url: string }) {
  const t = useTranslations("studio.certificates.register");
  const tTools = useTranslations("studio.tools");
  const { copied, copy } = useCopyLink(url);
  return (
    <>
      <StudioButton icon={copied ? Check : Copy} onClick={copy}>
        {copied ? tTools("copied") : t("copyLink")}
      </StudioButton>
      <span role="status" className="sr-only">
        {copied ? tTools("copied") : ""}
      </span>
    </>
  );
}

type Drawing = { state: "reading" } | { state: "failed" } | { state: "ready"; certificate: PrintableCertificate; images: PrintImages };

/** The certificate as it is printed, read again when its name or its state changes. */
function useDrawing({ id, status, learner_name }: CertificateRow) {
  const [drawing, setDrawing] = useState<Drawing>({ state: "reading" });
  const [token, setToken] = useState(0);

  useEffect(() => {
    if (status !== "VALID") return;
    let current = true;
    setDrawing({ state: "reading" });
    printCertificates([id])
      .then(async ({ certificates: [certificate] }) => {
        if (certificate === undefined) throw new Error("The certificate cannot be drawn.");
        const images = await printImages(certificate);
        if (current) setDrawing({ state: "ready", certificate, images });
      })
      .catch(() => current && setDrawing({ state: "failed" }));
    return () => {
      current = false;
    };
  }, [id, status, learner_name, token]);

  return { ...drawing, retry: () => setToken((n) => n + 1) };
}
