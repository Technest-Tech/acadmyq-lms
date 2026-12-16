"use client";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, useEffect, useRef } from "react";
import { CalendarDays, Menu, X } from "lucide-react";
import { LocaleSwitcher } from "@/components/locale-switcher";
import type { MarketingContent } from "@/content/marketing/types";

export function PublicNav({
  ar,
  nav,
  brand,
}: {
  ar: boolean;
  nav: MarketingContent["nav"];
  brand: MarketingContent["brand"];
}) {
  const [open, setOpen] = useState(false);
  const path = usePathname();
  const toggle = useRef<HTMLButtonElement>(null);
  const links = [
    [
      path === "/academy-management"
        ? "/academy-management#features"
        : "/#features",
      ar ? "المميزات" : "Features",
    ],
    ["/academy-management", nav.academyManagement],
    ["/course-platform", nav.coursePlatform],
    [
      path === "/course-platform" ? "/course-platform#pricing" : "/#pricing",
      nav.pricing,
    ],
    ["/#custom", ar ? "موقع مخصوص" : "Custom sites"],
    ["/#questions", ar ? "الأسئلة" : "FAQ"],
  ] as const;
  useEffect(() => setOpen(false), [path]);
  return (
    <header
      className="aq-nav"
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          setOpen(false);
          toggle.current?.focus();
        }
      }}
    >
      <div className="aq-width">
        <Link
          href="/"
          className="aq-logo"
          aria-label={brand.homeLabel}
          onClick={() => setOpen(false)}
        >
          <Image src="/logo.png" width={52} height={40} alt="" priority />
          {brand.name}
        </Link>
        <nav aria-label={nav.primaryLabel} id="aq-links" data-open={open}>
          {links.map(([href, label]) => (
            <Link
              key={href}
              href={href}
              onClick={() => setOpen(false)}
              aria-current={path === href ? "page" : undefined}
            >
              {label}
            </Link>
          ))}
          <a className="aq-login-mobile" href="/login">
            {nav.login}
          </a>
        </nav>
        <div className="aq-tools">
          <LocaleSwitcher compact />
          <a className="aq-login" href="/login">
            {nav.login}
          </a>
          <Link
            className="aq-btn primary"
            href={
              path === "/course-platform"
                ? "/contact?product=courses"
                : path === "/academy-management"
                  ? "/contact?product=management"
                  : "/contact"
            }
            onClick={() => setOpen(false)}
          >
            <CalendarDays size={17} />
            {ar ? "احجز مكالمة أو ميتنج" : "Book a call or meeting"}
          </Link>
          <button
            type="button"
            ref={toggle}
            className="aq-menu"
            aria-label={open ? nav.closeMenu : nav.openMenu}
            aria-expanded={open}
            aria-controls="aq-links"
            onClick={() => setOpen((v) => !v)}
          >
            {open ? <X /> : <Menu />}
          </button>
        </div>
      </div>
    </header>
  );
}
