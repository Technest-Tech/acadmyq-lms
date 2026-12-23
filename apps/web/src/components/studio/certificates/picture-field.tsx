"use client";

import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import type { CertificatePicture } from "@/lib/studio-api";
import { StudioIconButton } from "../button";
import { StudioFileButton } from "../quizzes/quiz-media";

/** One uploaded picture of a certificate: what it is now, another in its place, or none. */
export function PictureField({
  label,
  hint,
  value,
  onChange,
  onBusy,
}: {
  label: string;
  hint: string;
  value: CertificatePicture | null;
  onChange: (picture: CertificatePicture | null) => void;
  onBusy: (busy: boolean) => void;
}) {
  const t = useTranslations("studio.certificates.picture");
  return (
    <div role="group" aria-label={label} className="grid min-w-0 grid-cols-1 gap-2">
      <p className="text-studio-ink text-sm font-bold">{label}</p>
      <div className="flex flex-wrap items-center gap-2.5">
        {value !== null && (
          <>
            <span className="border-studio-rule-strong rounded-studio-control flex h-16 max-w-full items-center border bg-white px-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={value.url} alt={label} className="block max-h-12 w-auto max-w-48 object-contain" />
            </span>
            <StudioIconButton icon={X} label={t("remove", { label })} onClick={() => onChange(null)} />
          </>
        )}
        <StudioFileButton
          kind="IMAGE"
          label={t(value === null ? "upload" : "replace")}
          name={t(value === null ? "uploadNamed" : "replaceNamed", { label })}
          onFile={({ id, url }) => onChange({ id, url })}
          onBusy={onBusy}
        />
      </div>
      <p className="text-studio-muted text-[13px] leading-[1.7]">{hint}</p>
    </div>
  );
}
