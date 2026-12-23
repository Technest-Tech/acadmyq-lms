"use client";

import { useRef, useState, type ReactNode } from "react";
import { createPortal, flushSync } from "react-dom";
import {
  captureCertificate,
  createCertificatePdf,
  safeFileName,
  saveBlob,
  settleForCapture,
} from "@/components/certificates/export";
import { CERT_HEIGHT, CERT_WIDTH, type CertLang } from "@/components/certificates/kit";
import { printImages, type PrintImages } from "@/components/certificates/print-images";
import { PrintedCertificate, serialLine } from "@/components/certificates/printed";
import { certificateDate } from "@/components/learn/use-certificate";
import type { PrintableCertificate } from "@/lib/studio-api";

/** One certificate that was issued, drawn as its learner has it. */
export function IssuedCertificate({
  certificate,
  images,
  lang,
}: {
  certificate: PrintableCertificate;
  images: PrintImages;
  lang: CertLang;
}) {
  return (
    <PrintedCertificate
      print={certificate}
      verifyUrl={certificate.verify_url}
      recipientName={certificate.learner_name}
      dateLabel={certificateDate(certificate.issued_on, lang)}
      lang={lang}
      courseTitle={certificate.course_title}
      serialLabel={serialLine(lang, certificate.serial)}
      {...images}
    />
  );
}

/**
 * Certificates to one PDF, a page each. They are drawn one after another in a full-size place off the
 * screen: put `stage` anywhere in the page. `progress` is null when nothing is being made.
 */
export function useCertificatePdf() {
  const [drawn, setDrawn] = useState<{ certificate: PrintableCertificate; images: PrintImages; lang: CertLang } | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const stopped = useRef(false);

  async function save(
    read: () => Promise<PrintableCertificate[]>,
    { lang, name }: { lang: CertLang; name: (certificates: PrintableCertificate[]) => string[] },
  ): Promise<"saved" | "stopped" | "failed"> {
    stopped.current = false;
    setProgress({ done: 0, total: 0 });
    try {
      const certificates = await read();
      if (certificates.length === 0) return "failed";
      const pdf = await createCertificatePdf();
      // The certificates of a course share their pictures.
      const pictures = new Map<string, Promise<PrintImages>>();
      for (const [index, certificate] of certificates.entries()) {
        if (stopped.current) return "stopped";
        const key = JSON.stringify([certificate.logo_url, certificate.signature_urls]);
        const reading = pictures.get(key) ?? printImages(certificate);
        pictures.set(key, reading);
        const images = await reading;
        // On the page before it is photographed.
        flushSync(() => {
          setProgress({ done: index, total: certificates.length });
          setDrawn({ certificate, images, lang });
        });
        await settleForCapture();
        const canvas = await captureCertificate(stage.current!);
        if (index > 0) pdf.addPage([CERT_WIDTH, CERT_HEIGHT], "landscape");
        // One is kept lossless; fifty of those would be a file nobody can send.
        if (certificates.length === 1) pdf.addImage(canvas.toDataURL("image/png"), "PNG", 0, 0, CERT_WIDTH, CERT_HEIGHT);
        else pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", 0, 0, CERT_WIDTH, CERT_HEIGHT);
      }
      if (stopped.current) return "stopped";
      saveBlob(pdf.output("blob"), `${safeFileName(...name(certificates))}.pdf`);
      return "saved";
    } catch (error) {
      console.error("Certificate PDF export failed", error);
      return "failed";
    } finally {
      setProgress(null);
      setDrawn(null);
    }
  }

  // On the page itself, never inside the dialog that asked: the library photographs a copy of the page,
  // and in the copy a dialog's opening motion starts again, which printed the certificate shrunk.
  const capture: ReactNode =
    drawn &&
    createPortal(
      <div
        aria-hidden
        dir="ltr"
        style={{ position: "fixed", top: 0, left: -(CERT_WIDTH + 64), width: CERT_WIDTH, height: CERT_HEIGHT, pointerEvents: "none" }}
      >
        <div ref={stage} style={{ width: CERT_WIDTH, height: CERT_HEIGHT }}>
          <IssuedCertificate {...drawn} />
        </div>
      </div>,
      document.body,
    );

  return { save, progress, stop: () => (stopped.current = true), stage: capture };
}
