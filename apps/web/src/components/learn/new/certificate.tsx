"use client";

import { Check, Copy, Download, Printer } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import {
  CERTIFICATE_PRINT_CSS,
  CertificateCapture,
  CertificateDocument,
  noCertificateWords,
  ScaledCertificate,
} from "@/components/learn/certificate-bits";
import { useLearn, useLearnHref } from "@/components/learn/context";
import { LearnBackLink } from "@/components/learn/new/pay";
import {
  LearnButton,
  LearnContainer,
  LearnEmpty,
  LearnFailed,
  LearnNote,
  LearnSkeleton,
} from "@/components/learn/new/ui";
import { LinkedinIcon } from "@/components/learn/social-icons";
import { useCertificate } from "@/components/learn/use-certificate";

/**
 * On paper there is only the certificate: of this look's frame, nothing but the page itself stays,
 * so neither the lapsed line nor the WhatsApp button is printed over it.
 */
const PRINT_ALONE = `
@media print {
  .learn-new, .learn-new > div, .learn-new main { min-height: 0 !important; }
  .learn-new > div > :not(main) { display: none !important; }
}
`;

/**
 * The page around a certificate in the new look. The document is the same one the classic page
 * shows, down to the pixel: ../certificate-bits.tsx.
 */
export function LearnCertificatePage({ slug }: { slug: string }) {
  const t = useTranslations("learn");
  const href = useLearnHref();
  const { requireAuth } = useLearn();
  const { cert, images, missing, dateLabel, lang, state, load, captureRef, share, ...pdf } = useCertificate(slug);

  if (state === "loading") return <Loading />;
  if (state === "auth") {
    return (
      <Alone>
        <LearnEmpty title={t("certificate.signInNeeded")} hint={t("certificate.signInHint")}>
          <LearnButton size="md" onClick={() => requireAuth(load)}>
            {t("certificate.signIn")}
          </LearnButton>
        </LearnEmpty>
      </Alone>
    );
  }
  if (state === "missing") {
    const words = noCertificateWords(missing, t);
    return (
      <Alone>
        <LearnEmpty title={words.title} hint={words.hint}>
          <LearnButton size="md" arrow href={href(`/watch/${slug}`)}>
            {words.action}
          </LearnButton>
        </LearnEmpty>
      </Alone>
    );
  }
  if (state === "error" || !cert) {
    return (
      <Alone>
        <LearnFailed message={t("certificate.failed")} onRetry={load} />
      </Alone>
    );
  }

  const printed = { cert, images, dateLabel, lang };

  return (
    <section className="certificate-page relative overflow-hidden pt-4 pb-14 sm:pb-20">
      <style>{CERTIFICATE_PRINT_CSS + PRINT_ALONE}</style>

      <LearnContainer className="certificate-print-shell">
        <div className="certificate-page-actions">
          <LearnBackLink href={href("/me")}>{t("nav.myLearning")}</LearnBackLink>
          <div className="mt-2 mb-7 flex flex-wrap items-end justify-between gap-x-10 gap-y-5 sm:mb-9">
            <div className="min-w-0 max-w-2xl">
              <h1 className="text-[2rem] leading-[1.35] font-bold text-balance sm:text-[2.5rem]">
                {t("certificate.pageTitle")}
              </h1>
              <p className="text-learn-muted mt-1.5 leading-relaxed break-words sm:text-lg">
                {t("new.library.certificateOf", { title: cert.course_title })}
              </p>
            </div>
            <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
              <LearnButton
                icon={Download}
                loading={pdf.downloading}
                onClick={() => void pdf.download()}
              >
                {t(pdf.downloading ? "certificate.downloading" : "certificate.download")}
              </LearnButton>
              <LearnButton kind="outline" icon={Printer} onClick={() => window.print()}>
                {t("certificate.print")}
              </LearnButton>
            </div>
          </div>
        </div>

        {pdf.downloadError && (
          <LearnNote tone="bad" className="certificate-alert mb-6">
            {t("certificate.downloadFailed")}
          </LearnNote>
        )}

        <div className="certificate-stage bg-learn-tint rounded-learn p-3 sm:p-8 lg:p-12">
          <ScaledCertificate className="rounded-none">
            <CertificateDocument {...printed} />
          </ScaledCertificate>
        </div>

        <dl className="certificate-page-meta mt-6 flex flex-wrap gap-x-12 gap-y-4">
          <Fact label={t("certificate.issued")}>{dateLabel}</Fact>
          <Fact label={t("certificate.serial")}>
            <bdi dir="ltr" className="break-all select-all">
              {cert.serial}
            </bdi>
          </Fact>
        </dl>

        {share && (
          <div className="certificate-page-meta border-learn-rule mt-8 border-t pt-7">
            <h2 className="text-lg font-bold">{t("certificate.shareTitle")}</h2>
            <p className="text-learn-muted mt-1 max-w-2xl text-[0.9375rem] leading-relaxed">{t("certificate.shareHint")}</p>
            <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
              <LearnButton kind="outline" size="md" icon={share.copied ? Check : Copy} onClick={() => void share.copy()}>
                {t(share.copied ? "certificate.linkCopied" : "certificate.copyLink")}
              </LearnButton>
              <LearnButton kind="outline" size="md" href={share.linkedin}>
                <LinkedinIcon />
                {t("certificate.linkedin")}
              </LearnButton>
            </div>
            <a
              href={share.url}
              dir="ltr"
              className="text-learn-accent mt-4 inline-block text-sm break-all underline underline-offset-4"
            >
              {share.url}
            </a>
          </div>
        )}
      </LearnContainer>

      <CertificateCapture innerRef={captureRef} {...printed} />
    </section>
  );
}

function Alone({ children }: { children: ReactNode }) {
  return <LearnContainer className="py-14 sm:py-20">{children}</LearnContainer>;
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-learn-muted text-[0.9375rem]">{label}</dt>
      <dd className="font-bold break-words">{children}</dd>
    </div>
  );
}

function Loading() {
  const t = useTranslations("learn.catalog");
  return (
    <LearnContainer className="py-10 sm:py-14">
      <div role="status">
        <span className="sr-only">{t("loading")}</span>
        <LearnSkeleton className="mb-8 h-11 w-64 max-w-full" />
        <LearnSkeleton className="aspect-[1123/794] w-full" />
      </div>
    </LearnContainer>
  );
}
