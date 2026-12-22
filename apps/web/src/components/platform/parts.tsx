"use client";

import { ChevronDown, X, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useRef, type ReactNode, type SelectHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

/** The design's small parts (platform-look.css, `pf-*`), used by the frame and by every rebuilt page. */

export type Tone = "blue" | "green" | "orange" | "red" | "violet" | "gray";

export function PfBadge({ icon: Icon, tone, size = 20 }: { icon: LucideIcon; tone: Tone; size?: number }) {
  return (
    <span className={cn("pf-badge", `pf-${tone}`)} aria-hidden>
      <Icon size={size} />
    </span>
  );
}

export function PfTag({ tone = "gray", children }: { tone?: Tone; children: ReactNode }) {
  return <span className={cn("pf-tag", `pf-${tone}`)}>{children}</span>;
}

export function PfSelect({ children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <span className="pf-select">
      <select {...rest}>{children}</select>
      <ChevronDown size={15} aria-hidden />
    </span>
  );
}

/** «قريبًا»: said on anything the design draws and the product does not do yet. */
export function PfSoon({ className }: { className?: string }) {
  const t = useTranslations("platform");
  return <span className={cn("pf-soon", className)}>{t("soon")}</span>;
}

/**
 * The design's dialog: a card in the middle, or a drawer from the side facing the menu. The browser's own
 * `<dialog>`, so the focus stays inside, Escape closes it and focus goes back where it came from.
 */
export function PfDialog({
  title,
  onClose,
  drawer = false,
  children,
  ...rest
}: {
  title: ReactNode;
  onClose: () => void;
  drawer?: boolean;
  children: ReactNode;
  "data-testid"?: string;
}) {
  const t = useTranslations("platform");
  const ref = useRef<HTMLDialogElement>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return;
    const from = document.activeElement;
    dialog.showModal();
    return () => {
      dialog.close();
      if (from instanceof HTMLElement && from.isConnected) from.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={cn("pf-ui pf-dialog", drawer && "pf-drawer")}
      aria-labelledby="pf-dialog-title"
      data-testid={rest["data-testid"]}
      onCancel={(e) => {
        e.preventDefault();
        close.current();
      }}
      onMouseDown={(e) => {
        // On the dim part itself, not a drag that ended there from inside a field.
        if (e.target === ref.current) close.current();
      }}
    >
      <div>
        <div className="pf-dialog-head">
          <h2 id="pf-dialog-title">{title}</h2>
          <button type="button" className="pf-ico" aria-label={t("close")} title={t("close")} onClick={() => close.current()}>
            <X size={19} aria-hidden />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}
