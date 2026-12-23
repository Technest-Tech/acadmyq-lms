"use client";

import { ArrowLeft, ArrowRight, ChevronDown, Inbox, Search, X, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, type MouseEvent, type ReactNode, type SelectHTMLAttributes } from "react";
import { formatNumber } from "@/lib/money";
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
  wide = false,
  keepOpen = false,
  children,
  ...rest
}: {
  title: ReactNode;
  onClose: () => void;
  drawer?: boolean;
  wide?: boolean;
  /** Something long is typed in it: a press beside the card does not throw it away. */
  keepOpen?: boolean;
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
      className={cn("pf-ui pf-dialog", drawer && "pf-drawer", wide && "pf-wide")}
      aria-labelledby="pf-dialog-title"
      data-testid={rest["data-testid"]}
      onCancel={(e) => {
        e.preventDefault();
        close.current();
      }}
      onMouseDown={(e) => {
        // On the dim part itself, not a drag that ended there from inside a field.
        if (e.target === ref.current && !keepOpen) close.current();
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

/** A white card with its name and, at the other end of the same line, what is done from it. */
export function PfPanel({
  title,
  action,
  className,
  children,
  ...rest
}: {
  title?: ReactNode;
  action?: ReactNode;
  className?: string;
  children: ReactNode;
  "data-testid"?: string;
}) {
  return (
    <section className={cn("pf-panel", className)} data-testid={rest["data-testid"]}>
      {title !== undefined && (
        <div className="pf-panel-head">
          <h2>{title}</h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

/** One line of facts: its name, its value, and the button that changes it. */
export function PfDetail({
  label,
  hint,
  action,
  children,
  ...rest
}: {
  label: ReactNode;
  hint?: ReactNode;
  action?: ReactNode;
  children?: ReactNode;
  "data-testid"?: string;
}) {
  return (
    <div className="pf-detail" data-testid={rest["data-testid"]}>
      <span>
        {label}
        {hint !== undefined && hint !== null && hint !== "" && <small>{hint}</small>}
      </span>
      {children !== undefined && children !== null && <b>{children}</b>}
      {action}
    </div>
  );
}

/** «التفاصيل ←»: a panel's way on to the page or tab that says more. */
export function PfMore({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="pf-link">
      {children}
      <ArrowLeft size={15} className="pf-flip" aria-hidden />
    </Link>
  );
}

/** «رجوع», on top of what was opened inside a tab. */
export function PfBack({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} className="pf-link pf-back" data-testid="back">
      <ArrowRight size={16} className="pf-flip" aria-hidden />
      {children}
    </Link>
  );
}

/**
 * A number under its name; a link when there is a page that explains it. Where that is another tab of the same
 * page, `onPick` takes the plain click, as the tabs do; with no page at all, `onPick` explains it on the spot.
 */
export function PfMetric({
  label,
  value,
  note,
  icon,
  tone = "blue",
  href,
  onPick,
  ...rest
}: {
  label: string;
  value: ReactNode;
  note?: ReactNode;
  icon: LucideIcon;
  tone?: Tone;
  href?: string;
  onPick?: () => void;
  "data-testid"?: string;
}) {
  const body = (
    <>
      <span>
        <PfBadge icon={icon} tone={tone} size={17} />
        {label}
      </span>
      <strong>{value}</strong>
      {note !== undefined && note !== null && note !== "" && <small>{note}</small>}
    </>
  );
  if (href === undefined && onPick !== undefined) {
    return (
      <button type="button" className="pf-metric" data-testid={rest["data-testid"]} onClick={onPick}>
        {body}
      </button>
    );
  }
  return href === undefined ? (
    <div className="pf-metric" data-testid={rest["data-testid"]}>
      {body}
    </div>
  ) : (
    <Link href={href} className="pf-metric" data-testid={rest["data-testid"]} scroll={onPick === undefined} onClick={onPick && plainClick(onPick)}>
      {body}
    </Link>
  );
}

/** A link's plain click, taken by the page itself; one that asks for a new tab is left to the browser. */
const plainClick = (act: () => void) => (e: MouseEvent) => {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  act();
};

export interface PfTab {
  key: string;
  label: ReactNode;
  href: string;
}

/**
 * The tabs of one page. Each is a link, so a tab can be opened on its own, shared, and gone back to. A page
 * that keeps its own filters takes the plain click itself (`onPick`) and leaves the rest to the link.
 */
export function PfTabs({
  label,
  tabs,
  current,
  onPick,
  ...rest
}: {
  label: string;
  tabs: readonly PfTab[];
  current: string;
  onPick?: (key: string) => void;
  "data-testid"?: string;
}) {
  return (
    <nav className="pf-tabs" style={{ marginBottom: 0 }} aria-label={label} data-testid={rest["data-testid"]}>
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          scroll={false}
          data-tab={tab.key}
          aria-current={tab.key === current ? "page" : undefined}
          onClick={onPick && plainClick(() => onPick(tab.key))}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}

export function PfEmpty({ title, children }: { title: ReactNode; children?: ReactNode }) {
  return (
    <div className="pf-empty">
      <Inbox aria-hidden />
      <strong>{title}</strong>
      {children}
    </div>
  );
}

export function PfQuery({
  value,
  onChange,
  placeholder,
  ...rest
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  "data-testid"?: string;
}) {
  return (
    <label className="pf-query">
      <Search size={17} aria-hidden />
      <input
        type="search"
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        data-testid={rest["data-testid"]}
        onChange={(e) => onChange(e.target.value)}
      />
    </label>
  );
}

/** How much of a limit is used: the numbers over a line that turns orange near it and red at it. */
export function PfMeter({ used, limit, unit = "" }: { used: number; limit: number | null; unit?: string }) {
  const t = useTranslations("platform");
  const locale = useLocale();
  const n = (value: number) => formatNumber(value, locale);
  if (limit === null) return <>{`${n(used)}${unit} · ${t("noLimit")}`}</>;
  const share = limit > 0 ? used / limit : used > 0 ? 1 : 0;
  return (
    <div className="pf-meter">
      <span>{`${n(used)} / ${n(limit)}${unit}`}</span>
      <div>
        <i style={{ width: `${Math.min(100, Math.round(share * 100))}%` }} data-level={share >= 1 ? "full" : share >= 0.8 ? "near" : "ok"} />
      </div>
    </div>
  );
}

export function PfSwitch({
  on,
  label,
  disabled,
  onChange,
  ...rest
}: {
  on: boolean;
  label: string;
  disabled?: boolean;
  onChange: (on: boolean) => void;
  "data-testid"?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      className="pf-switch"
      aria-checked={on}
      aria-label={label}
      disabled={disabled}
      data-testid={rest["data-testid"]}
      onClick={() => onChange(!on)}
    >
      <i aria-hidden />
    </button>
  );
}
