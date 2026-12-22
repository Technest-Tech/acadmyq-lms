"use client";

import { useLocale } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CERT_HEIGHT,
  CERT_WIDTH,
  type CertLang,
} from "@/components/certificates/certificate-designs";
import { useLearn } from "@/components/learn/context";
import { normalizeColor } from "@/components/learn/theme";
import type { CertificateContent } from "@/lib/api";
import { learnCertificate, LearnApiError, type LearnCertificate } from "@/lib/learn-api";

/**
 * A learner's certificate, for both looks: whether there is one, what is printed on it, and the PDF.
 * The certificate is one document: neither look changes anything on it (certificate-bits.tsx).
 */
export function useCertificate(slug: string) {
  const locale = useLocale();
  const lang: CertLang = locale === "ar" ? "ar" : "en";
  const { academy, site, siteName } = useLearn();

  const [cert, setCert] = useState<LearnCertificate | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "auth" | "missing" | "error">("loading");
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const captureRef = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    setState("loading");
    learnCertificate(academy, slug)
      .then((certificate) => {
        setCert(certificate);
        setState("ready");
      })
      .catch((error) => {
        if (error instanceof LearnApiError && error.status === 401) setState("auth");
        else if (error instanceof LearnApiError && error.status === 404) setState("missing");
        else setState("error");
      });
  }, [academy, slug]);

  useEffect(() => {
    load();
  }, [load]);

  const dateLabel = useMemo(() => {
    if (!cert?.issued_at) return "—";
    const date = new Date(cert.issued_at);
    if (Number.isNaN(date.getTime())) return cert.issued_at;
    return new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(date);
  }, [cert?.issued_at, locale]);

  const content = useMemo<CertificateContent | null>(() => {
    if (!cert) return null;
    return {
      academyNameEn: siteName,
      academyNameAr: siteName,
      titleEn: "Certificate of Completion",
      titleAr: "شهادة إتمام",
      presentationEn: "This verified credential is proudly awarded to",
      presentationAr: "تُمنح هذه الشهادة الموثّقة بكل فخر إلى",
      bodyEn: `In recognition of successfully completing “${cert.course_title}” and demonstrating exceptional commitment to learning.`,
      bodyAr: `تقديرًا لإتمام دورة «${cert.course_title}» بنجاح وإظهار التزام متميّز بالتعلّم.`,
      signatoryNameEn: siteName,
      signatoryNameAr: siteName,
      signatoryTitleEn: "Academic Administration",
      signatoryTitleAr: "الإدارة الأكاديمية",
      accentColor: normalizeColor(site.brand.color),
    };
  }, [cert, site.brand.color, siteName]);

  const handleDownload = useCallback(async () => {
    const node = captureRef.current;
    if (!node || !cert) return;
    setDownloading(true);
    setDownloadError(false);
    try {
      // The certificate uses the tenant font. Waiting for it prevents a capture from starting while
      // the browser is still swapping the fallback font, which can make canvas export fail on Safari.
      await document.fonts?.ready;
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );

      const [{ jsPDF }, html2canvasModule] = await Promise.all([
        import("jspdf"),
        import("html2canvas-pro"),
      ]);
      const canvas = await html2canvasModule.default(node, {
        scale: 2,
        width: CERT_WIDTH,
        height: CERT_HEIGHT,
        windowWidth: CERT_WIDTH,
        windowHeight: CERT_HEIGHT,
        backgroundColor: "#FBF7EC",
        useCORS: true,
        logging: false,
      });
      const image = canvas.toDataURL("image/png");
      const pdf = new jsPDF({
        orientation: "landscape",
        unit: "px",
        format: [CERT_WIDTH, CERT_HEIGHT],
      });
      pdf.addImage(image, "PNG", 0, 0, CERT_WIDTH, CERT_HEIGHT);
      const safeName = `${cert.learner_name}-${cert.course_title}-certificate`
        .replace(/[^\p{L}\p{N}_-]+/gu, "_")
        .slice(0, 120);
      const blob = pdf.output("blob");
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${safeName}.pdf`;
      anchor.style.display = "none";
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
    } catch (error) {
      console.error("Certificate PDF export failed", error);
      setDownloadError(true);
    } finally {
      setDownloading(false);
    }
  }, [cert]);

  return {
    cert,
    content,
    dateLabel,
    lang,
    state,
    load,
    captureRef,
    downloading,
    downloadError,
    download: handleDownload,
  };
}
