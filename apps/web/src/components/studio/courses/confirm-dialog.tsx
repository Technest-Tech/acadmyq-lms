"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { StudioButton } from "../button";
import { StudioDialog } from "../dialog";
import { StudioNote } from "../feedback";

/** "Are you sure", for what cannot be taken back. A failure is said here, over the question it answers. */
export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  body: ReactNode;
  confirmLabel: string;
  busy: boolean;
  error?: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useTranslations("courses.form");
  return (
    <StudioDialog
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      footer={
        <>
          <StudioButton kind="quiet" onClick={onCancel} disabled={busy}>
            {t("cancel")}
          </StudioButton>
          <StudioButton kind="danger" onClick={onConfirm} disabled={busy} data-testid="confirm-action">
            {confirmLabel}
          </StudioButton>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3">
        {error && <StudioNote tone="bad">{error}</StudioNote>}
        <p className="text-studio-muted text-sm leading-[1.9]">{body}</p>
      </div>
    </StudioDialog>
  );
}
