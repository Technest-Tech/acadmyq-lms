"use client";

import {
  ChevronDown,
  GraduationCap,
  LogOut,
  Menu,
  Receipt,
  Ticket,
  UserRound,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";
import { useLearn } from "@/components/learn/context";
import { initialOf } from "@/components/learn/new/art";
import { LearnMenu, learnMenuItemClass, useDismiss } from "@/components/learn/new/menu";
import { isCurrent, splitNav } from "@/components/learn/new/nav";
import { LearnButton, LearnContainer } from "@/components/learn/new/ui";
import {
  SiteLogo,
  useFooterFacts,
  useNavItems,
  useSocialLinks,
  useUnreadNotices,
} from "@/components/learn/site-chrome";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { cn } from "@/lib/utils";

/**
 * The header, the phone menu and the footer of the new look. What they list (the pages, the contact
 * rows, the policies) comes from ../site-chrome.tsx, the same hooks the classic ones read.
 */

/** The other language as one 44px button. */
function LanguageButton() {
  return (
    <span className="[&>button]:hover:text-learn-accent [&>button]:hover:bg-learn-tint [&>button]:rounded-learn-control [&>button]:size-11 [&>button]:text-sm">
      <LocaleSwitcher compact />
    </span>
  );
}

/** The trainer's mark and name, leading home. */
function Brand({ size }: { size: number }) {
  const { academy, siteName, site } = useLearn();
  const hasLogo = Boolean(site.brand.logo_mark_url || site.brand.logo_url);
  return (
    <Link
      href={`/learn/${academy}`}
      className="learn-focus flex min-h-11 min-w-0 items-center gap-3 rounded-lg"
    >
      {/* With no logo the name is the mark, set a step larger. */}
      {hasLogo && <SiteLogo size={size} className="rounded-learn-control" />}
      <span
        dir="auto"
        className={cn(
          "font-learn line-clamp-2 min-w-0 leading-snug font-bold break-words",
          hasLogo ? "text-[1.125rem]" : "text-[1.375rem]",
        )}
      >
        {siteName}
      </span>
    </Link>
  );
}

export function LearnHeader() {
  const t = useTranslations("learn");
  const { academy, commerce, lapsed, learner, openAuth, openRedeem } = useLearn();
  const pathname = usePathname();
  const items = useNavItems();
  const { bar, more } = splitNav(items);
  const base = `/learn/${academy}`;
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useDismiss(open, () => setOpen(false), root, toggle);

  // In the bar only where a code is THE way in. Where the site also sells, it is a side door, and it
  // waits in the menu, the footer and on the course page.
  const codeFirst = commerce.codes && !commerce.checkout && !commerce.free;

  return (
    <header
      ref={root}
      id="site-header"
      className="bg-learn-ground border-learn-rule sticky top-0 z-40 border-b"
    >
      <LearnContainer className="flex h-18 items-center gap-3 lg:gap-6">
        <div className="min-w-0 flex-1 basis-0">
          <Brand size={44} />
        </div>

        <nav aria-label={t("nav.menu")} className="hidden h-full shrink-0 min-[70rem]:flex">
          {bar.map((item) => {
            const current = isCurrent(item.href, pathname, base);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "learn-focus relative flex h-full max-w-[12rem] items-center rounded px-3 text-[0.9375rem] font-bold transition-colors",
                  current ? "text-learn-accent" : "text-learn-ink hover:text-learn-accent",
                )}
              >
                <span dir="auto" className="truncate">
                  {item.label}
                </span>
                {current && (
                  <span
                    aria-hidden
                    className="bg-learn-accent absolute inset-x-3 -bottom-px h-[3px] rounded-t-full"
                  />
                )}
              </Link>
            );
          })}
          {more.length > 0 && (
            <div className="flex items-center">
              <LearnMenu
                triggerClassName={cn(
                  "flex h-11 items-center gap-1.5 rounded px-3 text-[0.9375rem] font-bold hover:text-learn-accent",
                  more.some((item) => isCurrent(item.href, pathname, base)) && "text-learn-accent",
                )}
                trigger={
                  <>
                    {t("new.more")}
                    <ChevronDown className="size-4" aria-hidden />
                  </>
                }
              >
                {() => <NavLinks items={more} pathname={pathname} base={base} />}
              </LearnMenu>
            </div>
          )}
        </nav>

        <div className="flex shrink-0 items-center justify-end gap-1.5 min-[70rem]:flex-1 min-[70rem]:basis-0">
          <span className="hidden sm:block">
            <LanguageButton />
          </span>
          {codeFirst && (
            <LearnButton
              kind="outline"
              size="md"
              icon={Ticket}
              onClick={openRedeem}
              className="hidden whitespace-nowrap md:inline-flex"
            >
              {t("redeem.cta")}
            </LearnButton>
          )}
          {learner ? (
            <AccountMenu />
          ) : (
            <button
              type="button"
              onClick={() => openAuth("login")}
              className="learn-focus learn-press bg-learn-brand text-learn-on-brand border-learn-brand-edge hover:bg-learn-brand-strong rounded-learn-control inline-flex h-11 min-w-11 items-center justify-center border text-[0.9375rem] font-bold whitespace-nowrap sm:px-5"
            >
              <UserRound className="size-5 sm:hidden" aria-hidden />
              <span className="max-sm:sr-only">{t("auth.signIn")}</span>
            </button>
          )}
          <button
            ref={toggle}
            type="button"
            aria-label={t("nav.menu")}
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="learn-focus learn-press hover:bg-learn-tint rounded-learn-control flex size-11 items-center justify-center min-[70rem]:hidden"
          >
            {open ? <X className="size-6" aria-hidden /> : <Menu className="size-6" aria-hidden />}
          </button>
        </div>
      </LearnContainer>

      {open && (
        <>
          <div
            aria-hidden
            className="bg-learn-ink/40 fixed inset-0 top-18 -z-10 h-dvh min-[70rem]:hidden"
            onClick={() => setOpen(false)}
          />
          {/* Its own scroll: a long menu on a short phone never loses its last row. */}
          <div className="learn-reveal bg-learn-ground border-learn-rule shadow-learn-pop absolute inset-x-0 top-full max-h-[calc(100dvh-4.5rem)] overflow-y-auto border-t pb-[env(safe-area-inset-bottom)] min-[70rem]:hidden">
            <LearnContainer className="py-4">
              <nav aria-label={t("nav.menu")}>
                <NavLinks items={items} pathname={pathname} base={base} large />
              </nav>
              <div className="border-learn-rule mt-3 flex flex-col gap-2.5 border-t pt-4 sm:flex-row sm:flex-wrap">
                {learner ? (
                  <LearnButton href={`${base}/me`} size="md" icon={GraduationCap}>
                    {t("nav.myLearning")}
                  </LearnButton>
                ) : (
                  <>
                    <LearnButton
                      size="md"
                      onClick={() => {
                        setOpen(false);
                        openAuth("login");
                      }}
                    >
                      {t("auth.signIn")}
                    </LearnButton>
                    {!lapsed && (
                      <LearnButton
                        kind="outline"
                        size="md"
                        onClick={() => {
                          setOpen(false);
                          openAuth("register");
                        }}
                      >
                        {t("auth.register")}
                      </LearnButton>
                    )}
                  </>
                )}
                {commerce.codes && (
                  <LearnButton
                    kind="quiet"
                    size="md"
                    icon={Ticket}
                    onClick={() => {
                      setOpen(false);
                      openRedeem();
                    }}
                  >
                    {t("redeem.cta")}
                  </LearnButton>
                )}
                <span className="self-center sm:hidden">
                  <LanguageButton />
                </span>
              </div>
            </LearnContainer>
          </div>
        </>
      )}
    </header>
  );
}

function NavLinks({
  items,
  pathname,
  base,
  large = false,
}: {
  items: { href: string; label: string }[];
  pathname: string | null;
  base: string;
  large?: boolean;
}) {
  return (
    <ul>
      {items.map((item) => {
        const current = isCurrent(item.href, pathname, base);
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              aria-current={current ? "page" : undefined}
              className={cn(
                learnMenuItemClass,
                large && "font-learn min-h-12 text-[1.0625rem]",
                current && "bg-learn-tint text-learn-accent",
              )}
            >
              <span dir="auto" className="min-w-0 break-words">
                {item.label}
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

function AccountMenu() {
  const t = useTranslations("learn");
  const { academy, commerce, learner, logout, openRedeem } = useLearn();
  const unread = useUnreadNotices();
  if (!learner) return null;
  const first = learner.full_name.trim().split(/\s+/)[0] ?? "";

  return (
    <LearnMenu
      triggerClassName="hover:bg-learn-tint rounded-learn-control relative flex h-11 items-center gap-2 px-1.5"
      trigger={
        <>
          <span
            aria-hidden
            className="bg-learn-tint-strong text-learn-accent font-learn flex size-9 items-center justify-center rounded-full text-[0.9375rem] font-bold"
          >
            {initialOf(first)}
          </span>
          <span
            dir="auto"
            className="hidden max-w-28 truncate text-[0.9375rem] font-bold sm:inline"
          >
            {first}
          </span>
          {/* On a phone the letter stands alone, so the name is still said. */}
          <span className="sr-only sm:hidden">{first}</span>
          <ChevronDown className="text-learn-muted hidden size-4 sm:block" aria-hidden />
          {unread > 0 && (
            <span className="bg-learn-bad border-learn-ground absolute start-8 top-0.5 size-3.5 rounded-full border-2">
              <span className="sr-only">{t("orders.noticesTitle")}</span>
            </span>
          )}
        </>
      }
    >
      {(close) => (
        <>
          <div className="border-learn-rule mb-1.5 border-b px-3 pt-1.5 pb-3">
            <p dir="auto" className="font-bold break-words">
              {learner.full_name}
            </p>
            <p dir="auto" className="text-learn-muted text-sm break-all">
              {learner.email}
            </p>
          </div>
          <Link href={`/learn/${academy}/me`} className={learnMenuItemClass}>
            <GraduationCap aria-hidden />
            {t("nav.myLearning")}
          </Link>
          <Link href={`/learn/${academy}/orders`} className={learnMenuItemClass}>
            <Receipt aria-hidden />
            {t("nav.myOrders")}
            {unread > 0 && (
              <span className="bg-learn-bad ms-auto flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-xs font-bold text-white">
                {unread > 9 ? "9+" : unread}
              </span>
            )}
          </Link>
          {commerce.codes && (
            <button
              type="button"
              className={learnMenuItemClass}
              onClick={() => {
                close();
                openRedeem();
              }}
            >
              <Ticket aria-hidden />
              {t("redeem.cta")}
            </button>
          )}
          <button
            type="button"
            className={learnMenuItemClass}
            onClick={() => {
              close();
              void logout();
            }}
          >
            <LogOut aria-hidden />
            {t("auth.logout")}
          </button>
        </>
      )}
    </LearnMenu>
  );
}

// ── footer ────────────────────────────────────────────────────────────────────

const footerLinkClass =
  "learn-focus text-learn-muted hover:text-learn-ink inline-flex min-h-10 items-center rounded text-start text-[0.9375rem] break-words transition-colors";

/** `split`: a long list stands in two columns, so one tall column does not stretch the footer. */
function FooterColumn({
  title,
  split = false,
  children,
}: {
  title: string;
  split?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="min-w-0">
      <h2 className="text-learn-ink mb-3 text-[0.9375rem] font-bold">{title}</h2>
      <ul className={cn(split && "grid grid-cols-2 gap-x-8")}>{children}</ul>
    </div>
  );
}

export function LearnFooter() {
  const t = useTranslations("learn");
  const { site, academy, commerce, lapsed, learner, openAuth, openRedeem } = useLearn();
  const items = useNavItems();
  const socials = useSocialLinks();
  const { note, legalName, contactRows, legalLinks } = useFooterFacts();
  const base = `/learn/${academy}`;
  const splitExplore = items.length + site.footer.links.length > 4;

  return (
    <footer
      id="site-footer"
      // Dark, like the ground the opening photograph stands on: the page closes the way it opens.
      className="learn-night"
      // The course page's bottom bar says how tall it is (useBottomBarInset).
      style={{ paddingBottom: "var(--learn-bottom-bar, 0px)" }}
    >
      <LearnContainer>
        <div
          className={cn(
            "grid grid-cols-1 gap-x-12 gap-y-10 pt-14 pb-12 sm:grid-cols-2 lg:pt-20 lg:pb-16",
            contactRows.length > 0
              ? "lg:grid-cols-[1.6fr_1.5fr_0.9fr_1.3fr]"
              : "lg:grid-cols-[1.8fr_1.5fr_0.9fr]",
          )}
        >
          <div className="min-w-0">
            <Brand size={48} />
            <p
              dir="auto"
              className="text-learn-muted mt-4 max-w-sm text-[0.9375rem] leading-[1.9] break-words"
            >
              {note}
            </p>
            {socials.length > 0 && (
              <ul className="mt-6 flex flex-wrap gap-2.5">
                {socials.map(({ key, href, Icon, label }) => (
                  <li key={key}>
                    <a
                      href={href}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label={label}
                      className="learn-focus learn-press border-learn-rule text-learn-muted hover:border-learn-rule-strong hover:bg-learn-sunken hover:text-learn-ink flex size-11 items-center justify-center rounded-full border"
                    >
                      <Icon className="size-[1.125rem]" />
                    </a>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <FooterColumn title={t("footer.explore")} split={splitExplore}>
            {items.map((item) => (
              <li key={item.href}>
                <Link href={item.href} className={footerLinkClass}>
                  <span dir="auto">{item.label}</span>
                </Link>
              </li>
            ))}
            {site.footer.links.map((link) => {
              const outside = link.href.startsWith("http");
              return (
                <li key={`${link.label}-${link.href}`}>
                  <a
                    href={link.href}
                    target={outside ? "_blank" : undefined}
                    rel={outside ? "noopener noreferrer" : undefined}
                    className={footerLinkClass}
                  >
                    <span dir="auto">{link.label}</span>
                  </a>
                </li>
              );
            })}
          </FooterColumn>

          <FooterColumn title={t("footer.learning")}>
            {learner ? (
              <>
                <li>
                  <Link href={`${base}/me`} className={footerLinkClass}>
                    {t("nav.myLearning")}
                  </Link>
                </li>
                {commerce.checkout && (
                  <li>
                    <Link href={`${base}/orders`} className={footerLinkClass}>
                      {t("nav.myOrders")}
                    </Link>
                  </li>
                )}
              </>
            ) : (
              <>
                <li>
                  <button
                    type="button"
                    onClick={() => openAuth("login")}
                    className={footerLinkClass}
                  >
                    {t("auth.signIn")}
                  </button>
                </li>
                {!lapsed && (
                  <li>
                    <button
                      type="button"
                      onClick={() => openAuth("register")}
                      className={footerLinkClass}
                    >
                      {t("auth.register")}
                    </button>
                  </li>
                )}
              </>
            )}
            {commerce.codes && (
              <li>
                <button type="button" onClick={openRedeem} className={footerLinkClass}>
                  {t("redeem.cta")}
                </button>
              </li>
            )}
          </FooterColumn>

          {contactRows.length > 0 && (
            <FooterColumn title={t("footer.contact")}>
              {contactRows.map(({ Icon, text, href }) => {
                const body = (
                  <>
                    <Icon className="text-learn-accent mt-1 size-4 shrink-0" />
                    <span dir="auto" className="min-w-0 break-words">
                      {text}
                    </span>
                  </>
                );
                return (
                  <li key={text}>
                    {href ? (
                      <a href={href} className={cn(footerLinkClass, "items-start gap-3 py-1.5")}>
                        {body}
                      </a>
                    ) : (
                      <span className="text-learn-muted flex items-start gap-3 py-1.5 text-[0.9375rem]">
                        {body}
                      </span>
                    )}
                  </li>
                );
              })}
            </FooterColumn>
          )}
        </div>

        <div className="border-learn-rule text-learn-muted flex flex-col gap-x-8 gap-y-2 border-t pt-5 pb-24 text-[0.8125rem] sm:pb-7 lg:flex-row lg:items-center">
          {legalLinks.length > 0 && (
            <nav aria-label={t("footer.legalHeading")} className="flex flex-wrap gap-x-6">
              {legalLinks.map(({ doc, label }) => (
                <Link
                  key={doc}
                  href={`${base}/legal/${doc}`}
                  className="learn-focus hover:text-learn-ink inline-flex min-h-10 items-center rounded transition-colors"
                >
                  {label}
                </Link>
              ))}
            </nav>
          )}
          {/* Only where money changes hands here. */}
          {legalLinks.length > 0 && commerce.checkout && (
            <p>{t("footer.paymentsNote", { name: legalName })}</p>
          )}
          {/* Clear of the WhatsApp button, which floats over the end corner. */}
          <p className="lg:ms-auto lg:pe-20">
            <span className="me-4">{t("footer.rights", { name: legalName })}</span>
            {t.rich("footer.poweredByRich", {
              a: (chunks) => (
                <a
                  href="https://acadmyq.com"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="learn-focus text-learn-ink hover:text-learn-accent rounded font-bold transition-colors"
                >
                  {chunks}
                </a>
              ),
            })}
          </p>
        </div>
      </LearnContainer>
    </footer>
  );
}
