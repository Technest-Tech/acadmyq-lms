"use client";

import {
  ArrowLeft,
  Award,
  CalendarDays,
  Check,
  Copy,
  Download,
  Fingerprint,
  Loader2,
  LockKeyhole,
  Printer,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import {
  CERTIFICATE_PRINT_CSS,
  CertificateCapture,
  CertificateDocument,
  noCertificateWords,
  ScaledCertificate,
} from "@/components/learn/certificate-bits";
import { useLearn, useLearnLook } from "@/components/learn/context";
import { LearnCertificatePage } from "@/components/learn/new/certificate";
import { Container } from "@/components/learn/sections";
import { LinkedinIcon } from "@/components/learn/social-icons";
import { useCertificate } from "@/components/learn/use-certificate";

/**
 * Premium, printable course-completion credential. What is on it and how it is saved is
 * `useCertificate`; this file is the classic page around it, components/learn/new/certificate.tsx
 * the new one.
 */
export default function CertificatePage() {
  const { slug } = useParams<{ slug: string }>();
  return useLearnLook() === "new" ? (
    <LearnCertificatePage slug={slug} />
  ) : (
    <ClassicCertificate slug={slug} />
  );
}

function ClassicCertificate({ slug }: { slug: string }) {
  const t = useTranslations("learn.certificate");
  const tLearn = useTranslations("learn");
  const { academy, requireAuth } = useLearn();
  const { cert, images, missing, dateLabel, lang, state, load, captureRef, share, ...pdf } = useCertificate(slug);
  const { downloading, downloadError, download } = pdf;

  if (state === "loading") return <CertificateLoading />;

  if (state === "auth") {
    return (
      <CertificateState
        icon={<LockKeyhole className="size-7" aria-hidden />}
        eyebrow={t("privateCredential")}
        title={t("signInNeeded")}
        body={t("signInHint")}
        action={
          <button
            type="button"
            onClick={() => requireAuth(load)}
            className="bg-primary text-primary-foreground inline-flex h-11 items-center justify-center rounded-xl px-5 text-sm font-bold shadow-md transition-all hover:-translate-y-px hover:opacity-95"
          >
            {t("signIn")}
          </button>
        }
      />
    );
  }

  if (state === "missing") {
    const words = noCertificateWords(missing, tLearn);
    return (
      <CertificateState
        icon={<Award className="size-7" aria-hidden />}
        eyebrow={t(missing.why === "none" || missing.why === "revoked" ? "credential" : "achievementInProgress")}
        title={words.title}
        body={words.hint}
        action={
          <Link
            href={`/learn/${academy}/watch/${slug}`}
            className="bg-primary text-primary-foreground inline-flex h-11 items-center justify-center gap-2 rounded-xl px-5 text-sm font-bold shadow-md transition-all hover:-translate-y-px hover:opacity-95"
          >
            <ArrowLeft className="size-4 rtl:rotate-180" aria-hidden />
            {words.action}
          </Link>
        }
      />
    );
  }

  if (state === "error" || !cert) {
    return (
      <CertificateState
        icon={<Award className="size-7" aria-hidden />}
        eyebrow={t("credential")}
        title={t("failed")}
        body={t("failedHint")}
      />
    );
  }

  const printed = { cert, images, dateLabel, lang };

  return (
    <section className="certificate-page relative isolate overflow-hidden py-10 sm:py-14">
      <style>{CERTIFICATE_PRINT_CSS}</style>
      <div className="certificate-backdrop pointer-events-none absolute inset-0 -z-10">
        <div className="absolute inset-x-0 top-0 h-96 bg-gradient-to-b from-[var(--brand-soft)] to-transparent" />
        <div className="absolute -top-32 -end-24 size-96 rounded-full bg-[var(--brand-soft)] blur-3xl" />
        <div className="absolute top-40 -start-28 size-80 rounded-full bg-amber-100/60 blur-3xl" />
      </div>

      <Container className="certificate-print-shell">
        <div className="certificate-page-actions mb-7 flex flex-col gap-5 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-2xl">
            <span className="text-primary inline-flex items-center gap-2 rounded-full bg-[var(--brand-soft)] px-3 py-1.5 text-xs font-bold tracking-wide uppercase">
              <ShieldCheck className="size-4" aria-hidden />
              {t("verified")}
            </span>
            <h1 className="mt-4 text-3xl font-extrabold tracking-tight sm:text-4xl">
              {t("pageTitle")}
            </h1>
            <p className="text-muted-foreground mt-2 text-sm leading-relaxed sm:text-base">
              {t("pageSubtitle")}
            </p>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => window.print()}
              className="border-input bg-card hover:border-primary/40 hover:text-primary inline-flex h-11 items-center gap-2 rounded-xl border px-4 text-sm font-semibold shadow-sm transition-colors"
            >
              <Printer className="size-4" aria-hidden />
              {t("print")}
            </button>
            <button
              type="button"
              onClick={() => void download()}
              disabled={downloading}
              className="bg-primary text-primary-foreground inline-flex h-11 items-center gap-2 rounded-xl px-5 text-sm font-bold shadow-md transition-all hover:-translate-y-px hover:opacity-95 disabled:pointer-events-none disabled:opacity-60"
            >
              {downloading ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Download className="size-4" aria-hidden />
              )}
              {downloading ? t("downloading") : t("download")}
            </button>
          </div>
        </div>

        {downloadError && (
          <div className="certificate-alert border-destructive/30 bg-destructive/5 text-destructive mb-5 rounded-xl border px-4 py-3 text-sm">
            {t("downloadFailed")}
          </div>
        )}

        <div className="certificate-stage rounded-[2rem] border border-white/10 bg-slate-950 p-2.5 shadow-[0_35px_90px_-38px_rgba(15,23,42,0.65)] sm:p-4">
          <ScaledCertificate>
            <CertificateDocument {...printed} />
          </ScaledCertificate>
        </div>

        <div className="certificate-page-meta mt-5 grid gap-3 sm:grid-cols-3">
          <CredentialFact
            icon={<ShieldCheck className="size-5" aria-hidden />}
            label={t("status")}
            value={t("verifiedCredential")}
          />
          <CredentialFact
            icon={<CalendarDays className="size-5" aria-hidden />}
            label={t("issued")}
            value={dateLabel}
          />
          <CredentialFact
            icon={<Fingerprint className="size-5" aria-hidden />}
            label={t("credentialId")}
            value={cert.serial}
            mono
          />
        </div>

        {share && (
          <div className="certificate-page-meta bg-card mt-3 rounded-2xl border p-5 shadow-sm">
            <h2 className="text-base font-bold">{t("shareTitle")}</h2>
            <p className="text-muted-foreground mt-1 max-w-2xl text-sm leading-relaxed">{t("shareHint")}</p>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => void share.copy()}
                className="border-input bg-card hover:border-primary/40 hover:text-primary inline-flex h-11 items-center gap-2 rounded-xl border px-4 text-sm font-semibold shadow-sm transition-colors"
              >
                {share.copied ? <Check className="size-4" aria-hidden /> : <Copy className="size-4" aria-hidden />}
                {t(share.copied ? "linkCopied" : "copyLink")}
              </button>
              <a
                href={share.linkedin}
                target="_blank"
                rel="noopener noreferrer"
                className="border-input bg-card hover:border-primary/40 hover:text-primary inline-flex h-11 items-center gap-2 rounded-xl border px-4 text-sm font-semibold shadow-sm transition-colors"
              >
                <LinkedinIcon className="size-4" />
                {t("linkedin")}
              </a>
            </div>
            <a href={share.url} dir="ltr" className="text-primary mt-3 inline-block text-sm break-all underline underline-offset-4">
              {share.url}
            </a>
          </div>
        )}
      </Container>

      <CertificateCapture innerRef={captureRef} {...printed} />
    </section>
  );
}

function CertificateLoading() {
  return (
    <Container className="py-12 sm:py-16">
      <div className="mx-auto max-w-6xl">
        <div className="bg-muted mb-6 h-8 w-64 animate-pulse rounded-xl" />
        <div className="bg-muted aspect-[1123/794] animate-pulse rounded-[2rem]" />
      </div>
    </Container>
  );
}

function CertificateState({
  icon,
  eyebrow,
  title,
  body,
  action,
}: {
  icon: ReactNode;
  eyebrow: string;
  title: string;
  body: string;
  action?: ReactNode;
}) {
  return (
    <section className="relative isolate overflow-hidden py-16 sm:py-24">
      <div
        className="pointer-events-none absolute inset-0 -z-10"
        style={{
          background:
            "linear-gradient(160deg, var(--brand-soft), transparent 64%)",
        }}
      />
      <Container>
        <div className="bg-card mx-auto max-w-lg rounded-3xl border p-7 text-center shadow-[0_24px_70px_-40px_rgba(15,23,42,0.55)] sm:p-10">
          <span className="text-primary mx-auto flex size-14 items-center justify-center rounded-2xl bg-[var(--brand-soft)]">
            {icon}
          </span>
          <p className="text-primary mt-5 text-xs font-bold tracking-wider uppercase">
            {eyebrow}
          </p>
          <h1 className="mt-2 text-2xl font-extrabold tracking-tight">
            {title}
          </h1>
          <p className="text-muted-foreground mx-auto mt-3 max-w-sm text-sm leading-relaxed">
            {body}
          </p>
          {action && <div className="mt-6">{action}</div>}
        </div>
      </Container>
    </section>
  );
}

function CredentialFact({
  icon,
  label,
  value,
  mono = false,
}: {
  icon: ReactNode;
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="bg-card flex min-w-0 items-center gap-3 rounded-2xl border p-4 shadow-sm">
      <span className="text-primary flex size-10 shrink-0 items-center justify-center rounded-xl bg-[var(--brand-soft)]">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="text-muted-foreground block text-[11px] font-semibold tracking-wide uppercase">
          {label}
        </span>
        <span
          className={
            mono
              ? "block truncate font-mono text-xs font-bold"
              : "block truncate text-sm font-bold"
          }
        >
          {value}
        </span>
      </span>
    </div>
  );
}
