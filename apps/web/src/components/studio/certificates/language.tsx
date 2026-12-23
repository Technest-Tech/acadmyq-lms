"use client";

import { useTranslations } from "next-intl";
import type { CertLang } from "@/components/certificates/certificate-designs";
import { StudioSegmented } from "../segmented";

/** Which of its two languages a certificate is shown or printed in. */
export function CertificateLanguage({ lang, onLang }: { lang: CertLang; onLang: (lang: CertLang) => void }) {
  const t = useTranslations("studio.certificates.language");
  return (
    <StudioSegmented<CertLang>
      label={t("label")}
      value={lang}
      onChange={onLang}
      options={[
        { value: "ar", label: t("ar") },
        { value: "en", label: t("en") },
      ]}
      className="justify-self-start"
    />
  );
}
