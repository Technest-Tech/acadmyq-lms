"use client";

import { useTranslations } from "next-intl";
import { useLearn, useLearnHref } from "@/components/learn/context";
import {
  LearnContainer,
  LearnMoreLink,
  LearnNote,
  LearnPageHeader,
} from "@/components/learn/new/ui";

export type DocKey = "terms" | "refund" | "privacy";

/** One policy page in the new look. Whose words they are is decided by the page itself. */
export function LearnLegal({
  doc,
  business,
  body,
  updated,
  others,
}: {
  doc: DocKey;
  business: string;
  body: string;
  updated: string | undefined;
  others: DocKey[];
}) {
  const t = useTranslations("learn");
  const href = useLearnHref();
  const { site } = useLearn();

  return (
    <>
      <LearnPageHeader title={t(`legal.${doc}.title`)} hint={t(`legal.${doc}.subtitle`)}>
        <p className="mt-4 text-[0.9375rem]">
          <bdi className="font-bold break-words">{business}</bdi>
          {updated && (
            <span className="text-learn-muted"> · {t("legal.updated", { date: updated })}</span>
          )}
        </p>
      </LearnPageHeader>
      <LearnContainer className="py-10 sm:py-14 lg:pb-20">
        {/* The trainer's words, as written: their line breaks, and no markup. */}
        <div
          dir="auto"
          className="max-w-3xl text-[1.0625rem] leading-[1.95] break-words whitespace-pre-line"
        >
          {body}
        </div>
        <LearnNote className="mt-10 max-w-3xl">
          {t("legal.responsibility", { name: business })}
        </LearnNote>
        <nav
          aria-label={t("footer.legalHeading")}
          className="border-learn-rule mt-9 flex max-w-3xl flex-wrap gap-x-8 gap-y-1 border-t pt-5"
        >
          {others.map((other) => (
            <LearnMoreLink key={other} href={href(`/legal/${other}`)}>
              {t(`legal.${other}.title`)}
            </LearnMoreLink>
          ))}
          <LearnMoreLink href={href("/courses")}>{t("catalog.browse")}</LearnMoreLink>
          {site.pages.contact && (
            <LearnMoreLink href={href("/contact")}>{t("nav.contact")}</LearnMoreLink>
          )}
        </nav>
      </LearnContainer>
    </>
  );
}
