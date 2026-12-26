"use client";

import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  MoreHorizontal,
  Trash2,
  Undo2,
  Wallet,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { createPortal } from "react-dom";
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import type { InvoiceRow } from "@/app/(app)/invoices/screen";
import { useAuth } from "@/components/auth-provider";
import { DeleteInvoiceModal } from "@/components/invoices/delete-invoice-modal";
import { MarkPaidModal } from "@/components/invoices/mark-paid-modal";
import { UndoPaymentModal } from "@/components/invoices/undo-payment-modal";
import { useInvoiceUrl } from "@/components/invoices/use-invoice-url";
import { Button } from "@/components/ui/button";
import { billPayMessage } from "@/lib/api";
import { cn } from "@/lib/utils";

// ── Menu item ────────────────────────────────────────────────────────────────

function MenuItem({
  icon: Icon,
  label,
  onClick,
  href,
  tone = "default",
}: {
  icon: typeof Eye;
  label: string;
  onClick?: () => void;
  href?: string;
  tone?: "default" | "primary" | "danger";
}) {
  const cls = cn(
    "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-start text-sm transition-colors",
    tone === "primary"
      ? "text-primary hover:bg-primary/8"
      : tone === "danger"
        ? "text-destructive hover:bg-destructive/10"
        : "text-foreground hover:bg-muted",
  );
  const inner = (
    <>
      <Icon className="size-4 shrink-0 opacity-70" aria-hidden />
      <span className="flex-1 truncate">{label}</span>
    </>
  );
  if (href) {
    return (
      <a
        role="menuitem"
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={cls}
        onClick={onClick}
      >
        {inner}
      </a>
    );
  }
  return (
    <button type="button" role="menuitem" className={cls} onClick={onClick}>
      {inner}
    </button>
  );
}

// ── Row actions ──────────────────────────────────────────────────────────────

export interface InvoiceRowActionsProps {
  row: InvoiceRow;
  /** Open the full detail modal. */
  onView: () => void;
  /** Called after a mutation (mark-paid, delete) so the list + stats refresh. */
  onChanged: () => void;
}

/**
 * The per-bill action cluster shown at the end of every invoice row (Sprint 9 revamp):
 * "Mark paid" and "copy" on a bill still owed ("View" on any other), plus a kebab menu of the rest. Mark-paid
 * runs inline via the MarkPaidModal; the heavier send-WhatsApp flow stays in the detail modal.
 */
export function InvoiceRowActions({
  row,
  onView,
  onChanged,
}: InvoiceRowActionsProps) {
  const t = useTranslations("invoices");
  const locale = useLocale();
  const { can } = useAuth();

  const [open, setOpen] = useState(false);
  const [style, setStyle] = useState<CSSProperties>({});
  const [markPaidOpen, setMarkPaidOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [undoOpen, setUndoOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  const btnRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Something left to pay on it: a centre's bill stays open even once it is paid in full.
  const owes = row.status !== "VOID" && row.status !== "PAID" && row.total_minor > row.amount_paid_minor;
  const canPay = owes && can("invoice.mark_paid");
  const canUndo = row.can_undo_payment === true && can("invoice.mark_paid");
  // A custom bill raised by mistake, nothing paid on it (the API's own rule) — whoever raises bills.
  const canDelete = row.can_delete === true && can("invoice.create");
  const invoiceUrl = useInvoiceUrl();
  const publicUrl = invoiceUrl(row.public_token);
  // A hand-made bill still owed is copied as its ready WhatsApp message; any other as its link.
  const payMessage = billPayMessage(row.pay_message, locale);

  function openMenu() {
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    const width = 208;
    setStyle({
      position: "fixed",
      top: rect.bottom + 6,
      left: Math.max(8, rect.right - width),
      width,
      zIndex: 9999,
    });
    setOpen(true);
  }

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (
        !btnRef.current?.contains(e.target as Node) &&
        !menuRef.current?.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    function onScroll() {
      setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open]);

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(payMessage ?? publicUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard blocked — no-op */
    }
  }

  const menu: ReactNode = open
    ? createPortal(
        <div
          ref={menuRef}
          style={style}
          role="menu"
          className="border-border bg-popover animate-in fade-in-0 zoom-in-95 overflow-hidden rounded-xl border p-1 shadow-xl"
        >
          <MenuItem
            icon={Eye}
            label={t("viewDetails")}
            tone="primary"
            onClick={() => {
              setOpen(false);
              onView();
            }}
          />
          <div className="bg-border/60 my-1 h-px" aria-hidden />
          <MenuItem
            icon={copied ? Check : Copy}
            label={copied ? t("copied") : payMessage ? t("copyMessage") : t("copyLink")}
            onClick={() => void copyLink()}
          />
          <MenuItem
            icon={ExternalLink}
            label={t("viewPublicPage")}
            href={publicUrl}
            onClick={() => setOpen(false)}
          />
          {canUndo && (
            <>
              <div className="bg-border/60 my-1 h-px" aria-hidden />
              <MenuItem
                icon={Undo2}
                label={t("undo.action")}
                tone="danger"
                onClick={() => {
                  setOpen(false);
                  setUndoOpen(true);
                }}
              />
            </>
          )}
          {canDelete && (
            <>
              <div className="bg-border/60 my-1 h-px" aria-hidden />
              <MenuItem
                icon={Trash2}
                label={t("deleteInvoice")}
                tone="danger"
                onClick={() => {
                  setOpen(false);
                  setDeleteOpen(true);
                }}
              />
            </>
          )}
        </div>,
        document.body,
      )
    : null;

  return (
    <div
      className="flex items-center justify-end gap-1"
      onClick={(e) => e.stopPropagation()}
    >
      {/* The one thing done most on an unpaid bill is a click away; a row click opens the bill. */}
      {canPay ? (
        <Button type="button" size="xs" onClick={() => setMarkPaidOpen(true)} data-testid={`invoice-pay-${row.id}`}>
          <Wallet className="size-3" aria-hidden />
          {t("markPaid")}
        </Button>
      ) : (
        <Button type="button" size="xs" variant="outline" onClick={onView}>
          {t("view")}
        </Button>
      )}
      {owes && (
        <Button
          type="button"
          size="icon-sm"
          variant="ghost"
          onClick={() => void copyLink()}
          aria-label={copied ? t("copied") : payMessage ? t("copyMessage") : t("copyLink")}
          title={payMessage ? t("copyMessage") : t("copyLink")}
          data-testid={`invoice-copy-${row.id}`}
        >
          {copied ? <Check className="size-4 text-emerald-600" aria-hidden /> : <Copy className="size-4" aria-hidden />}
        </Button>
      )}
      <Button
        ref={btnRef}
        type="button"
        size="icon-sm"
        variant="ghost"
        aria-label={t("actions")}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? setOpen(false) : openMenu())}
      >
        <MoreHorizontal className="size-4" aria-hidden />
      </Button>

      {menu}

      <MarkPaidModal
        open={markPaidOpen}
        invoiceId={row.id}
        totalMinor={row.total_minor}
        paidMinor={row.amount_paid_minor}
        payerName={row.guardian_name ?? row.payer_name}
        currency={row.currency}
        onClose={() => setMarkPaidOpen(false)}
        onSuccess={() => {
          setMarkPaidOpen(false);
          onChanged();
        }}
      />

      {canUndo && (
        <UndoPaymentModal
          open={undoOpen}
          invoiceId={row.id}
          payerName={row.guardian_name ?? row.payer_name}
          paidMinor={row.amount_paid_minor}
          currency={row.currency}
          onClose={() => setUndoOpen(false)}
          onDone={() => {
            setUndoOpen(false);
            onChanged();
          }}
        />
      )}

      {canDelete && (
        <DeleteInvoiceModal
          open={deleteOpen}
          invoiceId={row.id}
          payerName={row.payer_name}
          totalMinor={row.total_minor}
          currency={row.currency}
          onClose={() => setDeleteOpen(false)}
          onDeleted={() => {
            setDeleteOpen(false);
            onChanged();
          }}
        />
      )}
    </div>
  );
}
