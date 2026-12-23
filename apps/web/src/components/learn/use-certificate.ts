"use client";

import { useLocale } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CertLang } from "@/components/certificates/certificate-designs";
import {
  captureCertificate,
  createCertificatePdf,
  safeFileName,
  saveBlob,
  settleForCapture,
} from "@/components/certificates/export";
import { CERT_HEIGHT, CERT_WIDTH } from "@/components/certificates/kit";
import { printImages, type PrintImages } from "@/components/certificates/print-images";
import { useLearn } from "@/components/learn/context";
import { useCopyText } from "@/components/learn/use-checkout";
import { learnCertificate, LearnApiError, type LearnCertificate } from "@/lib/learn-api";

/** Why there is no certificate here yet. */
export type NoCertificate =
  | { why: "lessons" }
  /** The trainer gives none for this course. */
  | { why: "none" }
  /** The trainer took it back, and finishing again gives no other. */
  | { why: "revoked" }
  /** Every lesson is done; the average of the quizzes is below what the certificate takes. */
  | { why: "average"; needed: number; average: number };

function whyNot(error: LearnApiError): NoCertificate {
  const body = error.body as { code?: string; needed?: number; average?: number } | null | undefined;
  if (body?.code === "certificate_not_offered") return { why: "none" };
  if (body?.code === "certificate_revoked") return { why: "revoked" };
  if (body?.code === "certificate_average_low") {
    return { why: "average", needed: body.needed ?? 0, average: body.average ?? 0 };
  }
  return { why: "lessons" };
}

/** The day a certificate was given (`YYYY-MM-DD`), in the page's language. The same day everywhere. */
export function certificateDate(day: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}

/** LinkedIn's own form for a new certificate, filled in. */
export function linkedinCertificateUrl(cert: LearnCertificate, organization: string): string {
  const [year = "", month = ""] = cert.issued_on.split("-");
  const params = new URLSearchParams({
    startTask: "CERTIFICATION_NAME",
    name: cert.course_title,
    organizationName: organization,
    issueYear: year,
    issueMonth: String(Number(month)),
    certId: cert.serial,
    ...(cert.verify_url === null ? {} : { certUrl: cert.verify_url }),
  });
  return `https://www.linkedin.com/profile/add?${params}`;
}

/**
 * A learner's certificate, for both looks: whether there is one, its pictures, and the PDF. What is
 * printed on it is the trainer's choice and comes from the server ready to draw; neither look changes
 * anything on it (certificate-bits.tsx).
 */
export function useCertificate(slug: string) {
  const locale = useLocale();
  const lang: CertLang = locale === "ar" ? "ar" : "en";
  const { academy, siteName } = useLearn();

  const [cert, setCert] = useState<LearnCertificate | null>(null);
  const [images, setImages] = useState<PrintImages>({});
  const [missing, setMissing] = useState<NoCertificate>({ why: "lessons" });
  const [state, setState] = useState<"loading" | "ready" | "auth" | "missing" | "error">("loading");
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const captureRef = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    setState("loading");
    learnCertificate(academy, slug)
      .then(async (certificate) => {
        setImages(await printImages(certificate));
        setCert(certificate);
        setState("ready");
      })
      .catch((error) => {
        if (error instanceof LearnApiError && error.status === 401) setState("auth");
        else if (error instanceof LearnApiError && error.status === 404) {
          setMissing(whyNot(error));
          setState("missing");
        } else setState("error");
      });
  }, [academy, slug]);

  useEffect(() => {
    load();
  }, [load]);

  const dateLabel = cert === null ? "" : certificateDate(cert.issued_on, locale);
  const { copied, copy } = useCopyText(cert?.verify_url ?? null);

  const handleDownload = useCallback(async () => {
    const node = captureRef.current;
    if (!node || !cert) return;
    setDownloading(true);
    setDownloadError(false);
    try {
      await settleForCapture();
      const canvas = await captureCertificate(node);
      const pdf = await createCertificatePdf();
      pdf.addImage(canvas.toDataURL("image/png"), "PNG", 0, 0, CERT_WIDTH, CERT_HEIGHT);
      saveBlob(pdf.output("blob"), `${safeFileName(cert.learner_name, cert.course_title, "certificate")}.pdf`);
    } catch (error) {
      console.error("Certificate PDF export failed", error);
      setDownloadError(true);
    } finally {
      setDownloading(false);
    }
  }, [cert]);

  return {
    cert,
    images,
    missing,
    dateLabel,
    lang,
    state,
    load,
    captureRef,
    downloading,
    downloadError,
    download: handleDownload,
    /** Null where there is no page to send anyone to. */
    share:
      cert === null || cert.verify_url === null
        ? null
        : {
            url: cert.verify_url,
            copied,
            copy,
            linkedin: linkedinCertificateUrl(cert, siteName),
          },
  };
}
