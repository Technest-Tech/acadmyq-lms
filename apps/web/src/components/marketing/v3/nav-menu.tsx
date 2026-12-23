"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useRef, type CSSProperties, type ReactNode } from "react";
import { LOCALE_COOKIE, type Locale } from "@/i18n/config";

/**
 * The switch to the other language. The design has no such control (it was drawn in Arabic only);
 * the site has two languages, so it sits beside "sign in" as one more quiet text link.
 *
 * Same mechanism as the app's own switcher: the `NEXT_LOCALE` cookie, then a refresh so the server
 * renders the page again in the new language and direction.
 */
export function LangLink({
  to,
  className,
  style,
  children,
}: {
  to: Locale;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const router = useRouter();
  return (
    <button
      type="button"
      lang={to}
      className={className}
      style={style}
      onClick={() => {
        document.cookie = `${LOCALE_COOKIE}=${to};path=/;max-age=31536000;samesite=lax`;
        router.refresh();
      }}
    >
      {children}
    </button>
  );
}

/** The phone menu: a `<details>` that also closes when one of its links is followed. */
export function PhoneMenu({
  label,
  style,
  summaryStyle,
  panelStyle,
  icon,
  children,
}: {
  label: string;
  style: CSSProperties;
  summaryStyle: CSSProperties;
  panelStyle: CSSProperties;
  icon: ReactNode;
  children: ReactNode;
}) {
  const box = useRef<HTMLDetailsElement>(null);
  return (
    <details
      ref={box}
      className="small-only"
      style={style}
      onKeyDown={(e) => {
        if (e.key === "Escape" && box.current?.open) {
          box.current.open = false;
          box.current.querySelector("summary")?.focus();
        }
      }}
    >
      <summary aria-label={label} style={summaryStyle}>
        {icon}
      </summary>
      <div
        style={panelStyle}
        onClick={(e) => {
          if ((e.target as HTMLElement).closest("a,button") && box.current)
            box.current.open = false;
        }}
      >
        {children}
      </div>
    </details>
  );
}

/**
 * The header's links. A link to a place on the home page is a plain anchor, so the browser scrolls
 * to it; a link to a page of its own is set bold while the visitor is on that page.
 */
export function NavLinks({
  links,
}: {
  links: [label: string, href: string][];
}) {
  const path = usePathname();
  return links.map(([label, href]) =>
    href.includes("#") ? (
      <a key={href} href={href} style={{ textDecoration: "none" }}>
        {label}
      </a>
    ) : (
      <Link
        key={href}
        href={href}
        aria-current={path === href ? "page" : undefined}
        style={{
          textDecoration: "none",
          fontWeight: path.startsWith(href) ? 700 : undefined,
        }}
      >
        {label}
      </Link>
    ),
  );
}
