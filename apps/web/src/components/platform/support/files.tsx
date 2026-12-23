"use client";

import { Paperclip, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef } from "react";
import type { Composer } from "@/components/support/support-ui";
import { SUPPORT_FILE_ACCEPT } from "@/lib/support-api";

/** The files going with a reply or a new ticket: picked, listed, and each taken back. */
export function PickFiles({ composer, disabled = false }: { composer: Composer; disabled?: boolean }) {
  const t = useTranslations("support.composer");
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="pf-acts">
      <input
        ref={input}
        type="file"
        multiple
        accept={SUPPORT_FILE_ACCEPT}
        hidden
        data-testid="ticket-files"
        onChange={(e) => {
          composer.addFiles(e.target.files);
          e.target.value = "";
        }}
      />
      <button type="button" className="pf-btn" disabled={disabled} onClick={() => input.current?.click()}>
        <Paperclip size={16} aria-hidden />
        {t("attach")}
      </button>
      {composer.files.map((file, i) => (
        <span key={`${file.name}-${i}`} className="pf-tag pf-gray" data-testid="ticket-file">
          <bdi>{file.name}</bdi>
          <button type="button" aria-label={t("remove", { name: file.name })} onClick={() => composer.removeFile(i)}>
            <X size={13} aria-hidden />
          </button>
        </span>
      ))}
    </div>
  );
}
