"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Modal } from "@/components/ui/modal";

/**
 * The studio's dialog. It IS the product's `Modal` (components/ui/modal.tsx), so it behaves the way
 * every dialog in the panel does: a bottom sheet on a phone and a centred card from `sm` up, focus
 * kept inside and handed back on close, Escape and the backdrop close it, the page behind does not
 * scroll. Do not build another one.
 *
 * The modal renders into `<body>`, outside the shell. The studio's tokens are on `<html>`, so its
 * colours follow by themselves; `themeClassName="studio"` carries the rest (the focus ring, tabular
 * numbers, reduced motion) across the portal.
 *
 * `footer` is the row of actions: the main one last, so it lands at the reading edge.
 */
export function StudioDialog({
  open,
  onClose,
  title,
  description,
  size = "md",
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  size?: "sm" | "md" | "lg" | "xl";
  footer?: ReactNode;
  children: ReactNode;
}) {
  const t = useTranslations("studio.common");
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      description={description}
      size={size}
      footer={footer}
      closeLabel={t("close")}
      themeClassName="studio"
    >
      {children}
    </Modal>
  );
}
