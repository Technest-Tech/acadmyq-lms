"use client";

import { BadgeCheck, BadgeX, FileQuestion } from "lucide-react";
import { useTranslations } from "next-intl";
import { useLearnHref } from "@/components/learn/context";
import { LearnButton, LearnContainer, LearnFailed, LearnSkeleton } from "@/components/learn/new/ui";
import { useCertificateCheck } from "@/components/learn/use-certificate-check";
import { cn } from "@/lib/utils";

/**
 * Whether a certificate is real, for whoever scanned it: the answer first, then what the paper in their
 * hand should say.
 */
export function LearnVerify({ serial }: { serial: string }) {
  const t = useTranslations("learn");
  const href = useLearnHref();
  const { state, title, hint, facts, retry } = useCertificateCheck(serial);
  if (state === "loading") {
    return (
      <LearnContainer className="py-12 sm:py-16">
        <div role="status" className="mx-auto max-w-2xl">
          <span className="sr-only">{t("catalog.loading")}</span>
          <LearnSkeleton className="h-10 w-64 max-w-full" />
          <LearnSkeleton className="mt-8 h-56 w-full" />
        </div>
      </LearnContainer>
    );
  }
  if (state === "failed") {
    return (
      <LearnContainer className="py-14 sm:py-20">
        <LearnFailed message={hint} onRetry={retry} />
      </LearnContainer>
    );
  }

  const Icon = state === "valid" ? BadgeCheck : state === "revoked" ? BadgeX : FileQuestion;
  return (
    <LearnContainer className="py-12 sm:py-16">
      <div className="mx-auto max-w-2xl">
        <div className="flex items-start gap-4">
          <span
            className={cn(
              "flex size-13 shrink-0 items-center justify-center rounded-full",
              state === "valid" && "bg-learn-ok-tint text-learn-ok",
              state === "revoked" && "bg-learn-bad-tint text-learn-bad",
              state === "unknown" && "bg-learn-sunken text-learn-muted",
            )}
          >
            <Icon className="size-7" aria-hidden />
          </span>
          <div className="min-w-0">
            <h1 className="text-[1.75rem] leading-[1.35] font-bold text-balance sm:text-[2.125rem]">{title}</h1>
            <p className="text-learn-muted mt-1.5 leading-relaxed break-words">{hint}</p>
          </div>
        </div>

        {facts.length > 0 && (
          <dl className="border-learn-rule rounded-learn mt-8 grid grid-cols-1 border sm:grid-cols-2">
            {facts.map(({ key, label, value }) => (
              <div
                key={key}
                className={cn(
                  "border-learn-rule min-w-0 border-t px-5 py-4 first:border-t-0 sm:px-6",
                  (key === "learner" || key === "course") && "sm:col-span-2",
                )}
              >
                <dt className="text-learn-muted text-[0.9375rem]">{label}</dt>
                <dd className={cn("mt-0.5 font-bold break-words", key === "learner" && "text-xl")}>
                  {key === "serial" ? <bdi dir="ltr">{value}</bdi> : <bdi>{value}</bdi>}
                </dd>
              </div>
            ))}
          </dl>
        )}

        <div className="mt-8">
          <LearnButton kind="outline" size="md" arrow href={href("/courses")}>
            {t("verify.toCourses")}
          </LearnButton>
        </div>
      </div>
    </LearnContainer>
  );
}
