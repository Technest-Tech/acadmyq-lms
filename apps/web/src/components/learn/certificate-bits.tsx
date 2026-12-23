"use client";

import { useTranslations } from "next-intl";
import { useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import {
  CERT_HEIGHT,
  CERT_WIDTH,
  type CertLang,
} from "@/components/certificates/certificate-designs";
import type { PrintImages } from "@/components/certificates/print-images";
import { PrintedCertificate } from "@/components/certificates/printed";
import type { NoCertificate } from "@/components/learn/use-certificate";
import type { LearnCertificate } from "@/lib/learn-api";

/**
 * The certificate itself, drawn once for both looks: the visible document and the generated PDF use
 * the same fixed A4 landscape renderer, so the learner downloads exactly what they see.
 */

/** Printing the page prints the certificate alone: these class names go on what surrounds it. */
export const CERTIFICATE_PRINT_CSS = `
@media print {
  @page { size: A4 landscape; margin: 0; }
  html, body { width: ${CERT_WIDTH}px; height: ${CERT_HEIGHT}px; background: white !important; }
  .learn-site header,
  .learn-site footer,
  .certificate-page-actions,
  .certificate-page-meta,
  .certificate-backdrop,
  .certificate-alert { display: none !important; }
  .certificate-page { padding: 0 !important; background: white !important; }
  .certificate-print-shell { width: ${CERT_WIDTH}px !important; max-width: none !important; padding: 0 !important; margin: 0 !important; }
  .certificate-stage { padding: 0 !important; border: 0 !important; border-radius: 0 !important; background: transparent !important; box-shadow: none !important; }
  .certificate-scale-frame { width: ${CERT_WIDTH}px !important; height: ${CERT_HEIGHT}px !important; overflow: visible !important; border: 0 !important; border-radius: 0 !important; }
  .certificate-scale-inner { transform: none !important; }
}
`;

/** What stands where the certificate would be, and the way on from there. */
export function noCertificateWords(
  missing: NoCertificate,
  t: ReturnType<typeof useTranslations<"learn">>,
): { title: string; hint: string; action: string } {
  switch (missing.why) {
    case "none":
      return { title: t("certificate.none"), hint: t("certificate.noneHint"), action: t("certificate.backToCourse") };
    case "revoked":
      return { title: t("certificate.revoked"), hint: t("certificate.revokedHint"), action: t("certificate.backToCourse") };
    case "average":
      return {
        title: t("certificate.averageLow"),
        hint: t("certificate.averageLowHint", { average: missing.average, needed: missing.needed }),
        action: t("certificate.backToCourse"),
      };
    case "lessons":
      return { title: t("certificate.notEarned"), hint: t("certificate.notEarnedHint"), action: t("certificate.keepLearning") };
  }
}

export interface CertificateDocumentProps {
  cert: LearnCertificate;
  images: PrintImages;
  dateLabel: string;
  lang: CertLang;
}

export function CertificateDocument({ cert, images, dateLabel, lang }: CertificateDocumentProps) {
  const t = useTranslations("learn.certificate");
  return (
    <PrintedCertificate
      print={cert}
      verifyUrl={cert.verify_url}
      recipientName={cert.learner_name}
      dateLabel={dateLabel}
      lang={lang}
      courseTitle={cert.course_title}
      serialLabel={`${t("serial")}: ${cert.serial}`}
      {...images}
    />
  );
}

/** The full-size copy the PDF is taken from, kept off-screen. */
export function CertificateCapture({
  innerRef,
  ...printed
}: CertificateDocumentProps & { innerRef: Ref<HTMLDivElement> }) {
  return (
    <div
      aria-hidden
      style={{
        position: "fixed",
        top: 0,
        left: -(CERT_WIDTH + 64),
        width: CERT_WIDTH,
        height: CERT_HEIGHT,
        pointerEvents: "none",
        background: "#FBF7EC",
      }}
    >
      <div ref={innerRef} style={{ width: CERT_WIDTH, height: CERT_HEIGHT }}>
        <CertificateDocument {...printed} />
      </div>
    </div>
  );
}

/** The document at the width there is, never larger than it was drawn. */
export function ScaledCertificate({
  className = "rounded-[1.35rem]",
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.5);

  useLayoutEffect(() => {
    const element = wrapRef.current;
    if (!element) return;
    const update = () => setScale(Math.min(1, (element.clientWidth || CERT_WIDTH) / CERT_WIDTH));
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={wrapRef}
      dir="ltr"
      className={`certificate-scale-frame overflow-hidden ${className} bg-white`}
      style={{ height: CERT_HEIGHT * scale }}
    >
      <div
        className="certificate-scale-inner"
        style={{
          width: CERT_WIDTH,
          height: CERT_HEIGHT,
          transform: `scale(${scale})`,
          transformOrigin: "top left",
        }}
      >
        {children}
      </div>
    </div>
  );
}
