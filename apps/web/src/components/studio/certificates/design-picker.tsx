"use client";

import { Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { memo, useDeferredValue } from "react";
import { CERTIFICATE_DESIGNS, type CertificateDesign, type CertLang } from "@/components/certificates/certificate-designs";
import { ScaledCertificate } from "@/components/certificates/editor-fields";
import { PrintedCertificate } from "@/components/certificates/printed";
import type { CertificateContent } from "@/lib/api";
import { cn } from "@/lib/utils";

/** Every design a course may use, each drawn with the trainer's own words and colour. */
export function DesignPicker({
  numbers,
  value,
  onChange,
  content,
  verifyUrl,
  lang,
  recipientName,
}: {
  numbers: readonly number[];
  value: number;
  onChange: (design: number) => void;
  content: CertificateContent;
  verifyUrl: string | null;
  lang: CertLang;
  recipientName: string;
}) {
  const t = useTranslations("studio.certificates.design");
  // Drawing them all takes longer than a keystroke: they follow the typing, they do not hold it.
  const settled = useDeferredValue(content);
  return (
    <div role="group" aria-label={t("title")} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
      {CERTIFICATE_DESIGNS.filter((design) => numbers.includes(design.number)).map((design) => (
        <Thumb
          key={design.number}
          design={design}
          selected={design.number === value}
          onSelect={onChange}
          content={settled}
          verifyUrl={verifyUrl}
          lang={lang}
          recipientName={recipientName}
        />
      ))}
    </div>
  );
}

const Thumb = memo(function Thumb({
  design,
  selected,
  onSelect,
  content,
  verifyUrl,
  lang,
  recipientName,
}: {
  design: CertificateDesign;
  selected: boolean;
  onSelect: (design: number) => void;
  content: CertificateContent;
  verifyUrl: string | null;
  lang: CertLang;
  recipientName: string;
}) {
  const t = useTranslations("certificates.designs");
  const name = t(`${design.key}.name` as "noor.name");
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={name}
      onClick={() => onSelect(design.number)}
      className="studio-focus studio-press rounded-studio-control group grid min-w-0 grid-cols-1 gap-1.5 text-start"
    >
      <span
        aria-hidden
        className={cn(
          "rounded-studio-control relative block overflow-hidden border",
          selected ? "border-studio-blue outline-studio-blue outline-2" : "border-studio-rule-strong",
        )}
      >
        <ScaledCertificate>
          <PrintedCertificate print={{ design: design.number, content }} verifyUrl={verifyUrl} recipientName={recipientName} dateLabel="" lang={lang} />
        </ScaledCertificate>
        {selected && (
          <span className="bg-studio-blue text-studio-surface absolute end-1.5 top-1.5 flex size-6 items-center justify-center rounded-full">
            <Check className="size-4" strokeWidth={2.6} />
          </span>
        )}
      </span>
      <span className={cn("text-[13px] font-bold [overflow-wrap:anywhere]", selected ? "text-studio-blue-ink" : "text-studio-ink")}>{name}</span>
    </button>
  );
});
