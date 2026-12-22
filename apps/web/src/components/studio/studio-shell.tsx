"use client";

import {
  Bell,
  Building2,
  CalendarCheck2,
  Check,
  ChevronDown,
  ChevronLeft,
  CircleHelp,
  Cloud,
  ExternalLink,
  KeyRound,
  Languages,
  LayoutGrid,
  LifeBuoy,
  LogOut,
  Monitor,
  Moon,
  PanelRight,
  PencilLine,
  ReceiptText,
  Sun,
  X,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { ChangePasswordModal } from "@/components/change-password-modal";
import { useHelp } from "@/components/help/help-provider";
import { ClockChangeNotice, DeviceClockNotice } from "@/components/scheduling/clock-notices";
import { TermBreakNotice } from "@/components/term-break/term-break-notice";
import { useTheme, type Theme } from "@/components/theme-provider";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipProvider } from "@/components/ui/tooltip";
import { WhatsAppDownNotice } from "@/components/whatsapp/whatsapp-down-notice";
import { LOCALE_COOKIE, locales } from "@/i18n/config";
import { applyWorkspaceTheme, clearWorkspaceTheme, rememberWorkspace } from "@/lib/branding";
import { formatNumber } from "@/lib/money";
import { roleLabel } from "@/lib/roles";
import { cn } from "@/lib/utils";
import { StudioButton, StudioIconButton } from "./button";
import { StudioCount, StudioMeter } from "./feedback";
import { formatBytes } from "./format";
import {
  STUDIO_NAV_GROUPS,
  STUDIO_PLAN_HREF,
  studioActiveItem,
  studioNavFor,
  studioNavMatches,
  type StudioNavItem,
  type StudioNavKey,
} from "./nav";
import { StudioDataProvider, useStudioData } from "./studio-data";

const COLLAPSED_KEY = "studio.sidebarCollapsed";

/**
 * The studio's frame: what a course-platform account (`lms.only`, see ./account.ts) works in
 * instead of the school app's shell. The approved design's white sidebar (workspace, platform
 * settings, the storage meter, the account) and top bar (the breadcrumb, "preview my site", the
 * bell, the help), around whatever page is open.
 *
 * It keeps the old shell's LAYOUT CONTRACT, because pages that have not been redrawn yet still
 * live inside it: the frame is exactly the viewport and never scrolls; `<main>` is the one
 * scroller, so a page's own `sticky top-0` bar sticks under the top bar as it always did; the
 * content is a centred column with the page padding around it.
 *
 * Mounted by the (app) layout through `StudioGate`, so like the old shell it mounts once per
 * session and stays mounted across navigations.
 */
export function StudioShell({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider>
      <StudioDataProvider>
        <StudioFrame>{children}</StudioFrame>
      </StudioDataProvider>
    </TooltipProvider>
  );
}

function StudioFrame({ children }: { children: ReactNode }) {
  const t = useTranslations("studio");
  const tHeader = useTranslations("header");
  const locale = useLocale();
  const { session, can } = useAuth();
  const { pendingReceipts, newBookings, papersWaiting } = useStudioData();
  const router = useRouter();
  const pathname = usePathname();
  const [drawer, setDrawer] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(false);
  const sidebar = useRef<HTMLElement>(null);

  // The studio's look, before paint; remembered, so the next reload's loading screen wears it too.
  useLayoutEffect(() => {
    applyWorkspaceTheme("studio");
    rememberWorkspace("studio");
    return clearWorkspaceTheme;
  }, []);

  // Read after mount, never during render: the server has no localStorage to agree with.
  useEffect(() => {
    try {
      setCollapsed(localStorage.getItem(COLLAPSED_KEY) === "true");
    } catch {
      // unavailable storage: the sidebar simply opens wide
    }
  }, []);

  useEffect(() => {
    setDrawer(false);
  }, [pathname]);

  // The open drawer takes the keyboard with it, Escape closes it, and closing hands focus back.
  useEffect(() => {
    if (!drawer) return;
    const from = document.activeElement;
    sidebar.current?.querySelector<HTMLElement>("[data-drawer-close]")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawer(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (from instanceof HTMLElement && from.isConnected) from.focus();
    };
  }, [drawer]);

  // A course platform has no school dashboard and no school settings: both bare URLs land on the
  // studio's own home, exactly as the old shell sent them.
  const leaving = pathname === "/dashboard" || pathname === "/settings";
  useEffect(() => {
    if (leaving) router.replace("/lms");
  }, [leaving, router]);

  const capabilities = session?.capabilities ?? null;
  const items = studioNavFor(can, capabilities);
  const active = studioActiveItem(items, pathname);

  // "More tools" opens by itself on one of its own pages, so the sidebar always shows where you are.
  const inTools = active?.group === "tools";
  useEffect(() => {
    if (inTools) setToolsOpen(true);
  }, [inTools]);

  if (session === null) return null;

  const badgeFor = (key: StudioNavKey): { count: number; label: string } | null => {
    if (key === "lmsSales" && pendingReceipts > 0) {
      return { count: pendingReceipts, label: t("nav.receiptsWaiting", { count: pendingReceipts }) };
    }
    if (key === "lmsBookings" && newBookings > 0) {
      return { count: newBookings, label: t("nav.bookingsWaiting", { count: newBookings }) };
    }
    if (key === "lmsQuizzes" && papersWaiting > 0) {
      return { count: papersWaiting, label: t("nav.papersWaiting", { count: papersWaiting }) };
    }
    return null;
  };

  const toggleSidebar = () => {
    // One control, as in the design: it opens the drawer on a phone and folds the rail on a desk.
    if (window.matchMedia("(min-width: 1024px)").matches) {
      setCollapsed((prev) => {
        const next = !prev;
        try {
          localStorage.setItem(COLLAPSED_KEY, String(next));
        } catch {
          // ignore
        }
        return next;
      });
    } else {
      setDrawer(true);
    }
  };

  const navRow = (item: StudioNavItem) => {
    const on = studioNavMatches(item, pathname);
    const badge = badgeFor(item.key);
    const label = t(`nav.${item.key}`);
    const Icon = item.icon;
    const link = (
      <Link
        key={item.key}
        href={item.href}
        data-nav={item.key}
        data-active={on || undefined}
        aria-current={on ? "page" : undefined}
        className={cn(
          "studio-focus studio-press relative my-1 flex min-h-[45px] w-full items-center gap-[13px] rounded-studio-control px-3 text-sm font-bold xl:px-[15px]",
          collapsed && "lg:justify-center lg:px-0",
          on ? "bg-studio-tint text-studio-blue" : "text-studio-subtle hover:bg-studio-sunken hover:text-studio-blue-ink",
        )}
      >
        <Icon className="size-5 shrink-0" aria-hidden strokeWidth={1.85} />
        <span className={cn("min-w-0 flex-1 [overflow-wrap:anywhere]", collapsed && "lg:sr-only")}>{label}</span>
        {badge !== null && (
          <>
            <StudioCount value={badge.count} label={badge.label} className={cn(collapsed && "lg:hidden")} />
            {collapsed && (
              <span className="bg-studio-blue absolute end-2 top-2 hidden size-2 rounded-full lg:block" aria-hidden />
            )}
          </>
        )}
      </Link>
    );
    return collapsed ? (
      <Tooltip key={item.key} content={label} side={locale === "ar" ? "left" : "right"}>
        {link}
      </Tooltip>
    ) : (
      link
    );
  };

  const groupHead = (label: string) => (
    <p className={cn("text-studio-muted px-3 pt-[17px] pb-[9px] text-xs font-bold lg:pt-7 xl:px-[15px]", collapsed && "lg:sr-only")}>
      {label}
    </p>
  );

  const tools = items.filter((item) => item.group === "tools");
  const toolsWaiting = tools.reduce((sum, item) => sum + (badgeFor(item.key)?.count ?? 0), 0);

  return (
    <div className="studio bg-studio-back flex h-dvh w-full overflow-hidden" data-testid="studio-shell">
      {drawer && (
        <button
          type="button"
          aria-label={t("shell.closeMenu")}
          onClick={() => setDrawer(false)}
          className="bg-studio-scrim fixed inset-0 z-30 lg:hidden"
        />
      )}

      {/* ── Sidebar ──────────────────────────────────────────────────────────────────────── */}
      <aside
        ref={sidebar}
        data-testid="sidebar"
        data-open={drawer}
        data-collapsed={collapsed}
        aria-label={t("shell.sidebar")}
        className={cn(
          "bg-studio-surface border-studio-rule fixed inset-y-0 start-0 z-40 flex w-[255px] max-w-[86vw] shrink-0 flex-col overflow-y-auto border-e px-[18px]",
          "ease-studio transition-[transform,visibility] duration-200 lg:static lg:z-auto lg:max-w-none lg:translate-x-0",
          collapsed ? "lg:w-20 lg:px-3" : "lg:w-[215px] xl:w-[244px]",
          // Off-canvas and out of the tab order on a phone until the drawer opens.
          drawer ? "translate-x-0" : "max-lg:invisible max-lg:ltr:-translate-x-full max-lg:rtl:translate-x-full",
        )}
      >
        <div className={cn("flex min-h-[65px] shrink-0 items-center justify-between px-[6px] lg:min-h-[81px] xl:px-[13px]", collapsed && "lg:justify-center lg:px-0")}>
          <Link href="/lms" dir="ltr" aria-label={t("shell.home")} className="studio-focus text-studio-ink flex items-center gap-2 rounded-md">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/logo.png" alt="" className="w-[42px] shrink-0 object-contain" />
            <span className={cn("text-[26px] leading-[1.1] font-bold tracking-[-1px] [font-family:'Helvetica_Neue',Arial,sans-serif]", collapsed && "lg:hidden")}>
              Acadmyq
            </span>
          </Link>
          <StudioIconButton icon={X} label={t("shell.closeMenu")} data-drawer-close onClick={() => setDrawer(false)} className="lg:hidden" />
        </div>

        <nav data-testid="nav" aria-label={t("shell.nav")} className="mb-auto">
          {STUDIO_NAV_GROUPS.filter((group) => group !== "tools").map((group) => {
            const rows = items.filter((item) => item.group === group);
            if (rows.length === 0) return null;
            return (
              <div key={group} data-nav-group={group}>
                {groupHead(t(`nav.group.${group}`))}
                {rows.map(navRow)}
              </div>
            );
          })}

          {/* What the design does not draw and the product has: kept, one click down. */}
          {tools.length > 0 && (
            <div data-nav-group="tools" className={cn("mt-[17px] lg:mt-7", collapsed && "lg:mt-3")}>
              <button
                type="button"
                data-testid="studio-more-tools"
                aria-expanded={toolsOpen}
                aria-controls="studio-tools"
                onClick={() => setToolsOpen((v) => !v)}
                title={collapsed ? t("nav.group.tools") : undefined}
                className={cn(
                  "studio-focus studio-press text-studio-muted hover:bg-studio-sunken hover:text-studio-blue-ink flex min-h-[41px] w-full items-center gap-[13px] rounded-studio-control px-3 text-xs font-bold xl:px-[15px]",
                  collapsed && "lg:justify-center lg:px-0",
                )}
              >
                <LayoutGrid className={cn("hidden size-5 shrink-0", collapsed && "lg:block")} aria-hidden strokeWidth={1.85} />
                <span className={cn("flex-1 text-start", collapsed && "lg:sr-only")}>{t("nav.group.tools")}</span>
                {!toolsOpen && toolsWaiting > 0 && (
                  <StudioCount value={toolsWaiting} label={t("nav.toolsWaiting", { count: toolsWaiting })} className={cn(collapsed && "lg:hidden")} />
                )}
                <ChevronDown
                  className={cn("size-4 shrink-0 transition-transform", toolsOpen && "rotate-180", collapsed && "lg:hidden")}
                  aria-hidden
                />
              </button>
              <div id="studio-tools" hidden={!toolsOpen}>
                {tools.map(navRow)}
              </div>
            </div>
          )}
        </nav>

        <StorageMeter collapsed={collapsed} />

        {session.role === "SUPER_ADMIN" && session.academyId !== null && <EnteredAcademy collapsed={collapsed} />}

        <AccountMenu collapsed={collapsed} />
      </aside>

      {/* ── Work area ────────────────────────────────────────────────────────────────────── */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="bg-studio-surface border-studio-rule flex h-[61px] shrink-0 items-center justify-between gap-2 border-b px-[15px] sm:gap-3 md:h-[65px] md:px-[3.45%] lg:h-[74px]">
          <div className="flex min-w-0 items-center gap-1.5 text-[13px] sm:gap-3 sm:text-sm">
            <StudioIconButton
              icon={PanelRight}
              label={tHeader("menu")}
              data-testid="studio-menu"
              aria-expanded={drawer}
              onClick={toggleSidebar}
              className="-ms-2 ltr:[&_svg]:-scale-x-100"
            />
            <nav aria-label={tHeader("breadcrumb")} data-testid="breadcrumb" className="flex min-w-0 items-center gap-1.5 sm:gap-3">
              <Crumb active={active} pathname={pathname} />
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-[3px] sm:gap-2">
            <PreviewSite />
            <span className="bg-studio-rule mx-1 hidden h-[23px] w-px min-[380px]:block sm:mx-2.5" aria-hidden />
            <NotificationsBell />
            <HelpControl />
          </div>
        </header>

        <main className="relative min-w-0 flex-1 overflow-auto">
          <div key={pathname} className="animate-page-enter mx-auto w-[calc(100%-32px)] max-w-[1320px] pt-[21px] pb-5 md:w-[93.1%] md:pt-[34px]">
            {/* The same notices the old shell raised above a page; each one decides for itself. */}
            <DeviceClockNotice className="mb-3" />
            <ClockChangeNotice pathname={pathname} className="mb-3" />
            <WhatsAppDownNotice pathname={pathname} className="mb-3" />
            <TermBreakNotice pathname={pathname} className="mb-4" />
            {/* On its way to /lms: the school's dashboard is not drawn (or its data asked for) first. */}
            {leaving ? null : children}
          </div>
        </main>
      </div>
    </div>
  );
}

/** Where you are: the studio, then the nav row's name, or a link back to its list on a page under it. */
function Crumb({ active, pathname }: { active: StudioNavItem | undefined; pathname: string }) {
  const t = useTranslations("studio");
  const tHeader = useTranslations("header");
  const strong = "text-studio-ink min-w-0 truncate font-bold";

  // The pages with no row of their own in the sidebar.
  const unlisted = pathname === STUDIO_PLAN_HREF ? t("plan.title") : pathname === "/help" ? tHeader("help") : null;
  const here = active !== undefined && pathname === active.href ? t(`nav.${active.key}`) : unlisted;
  if (here === null && active === undefined) return <strong className={strong}>{t("shell.name")}</strong>;

  const parent = (
    <>
      <span className="text-studio-muted hidden shrink-0 md:inline">{t("shell.name")}</span>
      <ChevronLeft className="text-studio-faint hidden size-[15px] shrink-0 md:block ltr:rotate-180" aria-hidden />
    </>
  );
  if (here !== null || active === undefined) {
    return (
      <>
        {parent}
        <strong className={strong}>{here}</strong>
      </>
    );
  }

  return (
    <>
      {parent}
      {/* On a phone the bar has room for one name: the section's, which is also the way back. */}
      <Link
        href={active.href}
        className="studio-focus text-studio-ink sm:text-studio-muted hover:text-studio-blue-ink inline-flex min-h-10 min-w-0 items-center rounded font-bold sm:shrink-0"
      >
        <span className="truncate">{t(`nav.${active.key}`)}</span>
      </Link>
      <ChevronLeft className="text-studio-faint hidden size-[15px] shrink-0 sm:block ltr:rotate-180" aria-hidden />
      <strong className={cn(strong, "hidden sm:block")}>{tHeader("details")}</strong>
    </>
  );
}

/** "Preview my site": the trainer's real address, in a new tab. Absent until the site has one. */
function PreviewSite() {
  const t = useTranslations("studio");
  const { dashboard } = useStudioData();
  const url = dashboard?.site.url ?? null;
  if (url === null) return null;

  return (
    <StudioButton
      href={url}
      external
      size="sm"
      icon={ExternalLink}
      aria-label={t("shell.preview")}
      data-testid="studio-preview"
      className="text-studio-ink min-w-10 gap-[7px] px-[9px] text-xs sm:gap-[9px] sm:px-[13px] sm:text-[13px] [&_svg]:size-4"
    >
      <span className="hidden min-[380px]:inline">{t("shell.preview")}</span>
    </StudioButton>
  );
}

/**
 * The bell: what is waiting on this person, from the same live counts as the sidebar, each line
 * leading to where it is dealt with. It does NOT open `/notifications`: that page's tabs are a
 * school's (cancelled lessons, overdue reports) and the server keeps course-sale rows off it, so
 * for a trainer it is always empty. Not drawn for someone who may see neither orders nor bookings and
 * has no papers to mark.
 */
function NotificationsBell() {
  const t = useTranslations("studio");
  const router = useRouter();
  const { pendingReceipts, newBookings, papersWaiting, seesOrders, seesBookings } = useStudioData();
  if (!seesOrders && !seesBookings && papersWaiting === 0) return null;

  const waiting = pendingReceipts + newBookings + papersWaiting;
  const label = waiting > 0 ? `${t("shell.notifications")}: ${t("nav.toolsWaiting", { count: waiting })}` : t("shell.notifications");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger>
        <button
          type="button"
          data-testid="studio-bell"
          aria-label={label}
          title={t("shell.notifications")}
          className="studio-focus studio-press text-studio-subtle hover:bg-studio-sunken hover:text-studio-blue-ink relative inline-flex size-10 shrink-0 items-center justify-center rounded-[9px]"
        >
          <Bell className="size-[21px]" aria-hidden strokeWidth={1.85} />
          {waiting > 0 && (
            <span
              data-testid="studio-bell-dot"
              className="bg-studio-blue border-studio-surface absolute end-[7px] top-[7px] size-2.5 rounded-full border"
              aria-hidden
            />
          )}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="studio max-w-[calc(100vw-1.5rem)] min-w-64">
        <DropdownMenuLabel>
          <p className="text-studio-ink text-sm font-bold">{t("shell.notifications")}</p>
          {waiting === 0 && <p className="text-studio-muted mt-1 text-[13px]">{t("shell.nothingWaiting")}</p>}
        </DropdownMenuLabel>
        {pendingReceipts > 0 && (
          <DropdownMenuItem onClick={() => router.push("/lms/sales")} closeOnClick className="min-h-10" data-testid="studio-bell-receipts">
            <ReceiptText aria-hidden />
            {t("nav.receiptsWaiting", { count: pendingReceipts })}
          </DropdownMenuItem>
        )}
        {newBookings > 0 && (
          <DropdownMenuItem onClick={() => router.push("/lms/bookings")} closeOnClick className="min-h-10" data-testid="studio-bell-bookings">
            <CalendarCheck2 aria-hidden />
            {t("nav.bookingsWaiting", { count: newBookings })}
          </DropdownMenuItem>
        )}
        {papersWaiting > 0 && (
          <DropdownMenuItem onClick={() => router.push("/lms/quizzes")} closeOnClick className="min-h-10" data-testid="studio-bell-papers">
            <PencilLine aria-hidden />
            {t("nav.papersWaiting", { count: papersWaiting })}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** The "?": the help written for the page on screen, in the product's own help drawer. */
function HelpControl() {
  const tHelp = useTranslations("help");
  const { openHelp, pageTopic, unseen } = useHelp();

  return (
    <button
      type="button"
      data-testid="header-help"
      data-has-topic={pageTopic !== null}
      aria-label={tHelp("button")}
      title={tHelp("button")}
      onClick={() => openHelp()}
      className="studio-focus studio-press text-studio-subtle hover:bg-studio-sunken hover:text-studio-blue-ink relative inline-flex size-10 shrink-0 items-center justify-center rounded-[9px]"
    >
      <CircleHelp className="size-[21px]" aria-hidden strokeWidth={1.85} />
      {unseen && (
        <span
          data-testid="header-help-dot"
          className="bg-studio-blue border-studio-surface absolute end-[7px] top-[7px] size-2 rounded-full border"
          aria-hidden
        />
      )}
    </button>
  );
}

/**
 * Storage used against the plan's limit, from the real usage the server reports. With no limit set
 * it says so and draws no bar: a bar needs a whole to be a part of. Opens the plan page.
 */
function StorageMeter({ collapsed }: { collapsed: boolean }) {
  const t = useTranslations("studio");
  const locale = useLocale();
  const { dashboard } = useStudioData();
  const storage = dashboard?.storage;
  if (!storage) return null;

  const used = formatBytes(storage.used_bytes, locale);
  const limit = storage.limit_bytes === null ? null : formatBytes(storage.limit_bytes, locale);
  const percent =
    storage.limit_bytes !== null && storage.limit_bytes > 0
      ? Math.min(999, Math.round((storage.used_bytes / storage.limit_bytes) * 100))
      : null;
  const sentence = limit === null ? t("storage.usedNoLimit", { used }) : t("storage.usedOf", { used, limit });

  return (
    <Link
      href={STUDIO_PLAN_HREF}
      data-testid="studio-storage"
      data-state={storage.state ?? "ok"}
      aria-label={`${t("storage.title")}: ${sentence}`}
      className={cn(
        "studio-focus group mx-[10px] mt-7 mb-6 block rounded-md text-[13px]",
        collapsed && "lg:hidden",
      )}
    >
      <span className="flex items-center justify-between gap-2">
        <span className="text-studio-ink group-hover:text-studio-blue-ink flex items-center gap-2.5 font-bold">
          <Cloud className="size-[18px] shrink-0" aria-hidden strokeWidth={1.85} />
          {t("storage.title")}
        </span>
        {percent !== null && (
          <span dir="ltr" className="text-studio-muted text-xs">
            {formatNumber(percent, locale)}%
          </span>
        )}
      </span>
      {storage.limit_bytes !== null && (
        <StudioMeter value={storage.used_bytes} max={storage.limit_bytes} label={sentence} className="mt-[11px] mb-2" />
      )}
      <span className={cn("text-studio-muted block text-xs leading-[1.7]", storage.limit_bytes === null && "mt-2")}>{sentence}</span>
    </Link>
  );
}

/** A Super Admin working inside this client: said plainly, with the way back. */
function EnteredAcademy({ collapsed }: { collapsed: boolean }) {
  const tHeader = useTranslations("header");
  const { exitAcademy } = useAuth();

  return (
    <div
      data-testid="entered-academy"
      className={cn(
        "bg-studio-wait-tint text-studio-wait rounded-studio-control mb-3 flex items-center justify-between gap-2 px-3 py-1 text-xs font-bold",
        collapsed && "lg:justify-center lg:px-0",
      )}
    >
      <span className={cn(collapsed && "lg:sr-only")}>{tHeader("enteredAcademy")}</span>
      <button
        type="button"
        onClick={() => void exitAcademy()}
        aria-label={tHeader("exitAcademy")}
        className="studio-focus inline-flex min-h-10 items-center gap-1.5 rounded-md px-1 underline underline-offset-4"
      >
        <LogOut className={cn("hidden size-4", collapsed && "lg:block")} aria-hidden />
        <span className={cn(collapsed && "lg:sr-only")}>{tHeader("exit")}</span>
      </button>
    </div>
  );
}

const THEMES: readonly { value: Theme; icon: typeof Sun }[] = [
  { value: "light", icon: Sun },
  { value: "dark", icon: Moon },
  { value: "system", icon: Monitor },
];

/**
 * The account, at the foot of the sidebar, and everything that is about the person or the account
 * rather than the work: the plan, the language, the look, the password, help, and the way out.
 */
function AccountMenu({ collapsed }: { collapsed: boolean }) {
  const t = useTranslations("studio");
  const tAuth = useTranslations("auth");
  const tHeader = useTranslations("header");
  const tLocale = useTranslations("locale");
  const tTheme = useTranslations("theme");
  const tRoles = useTranslations("roles");
  const locale = useLocale();
  const router = useRouter();
  const { session, can, signOut, exitAcademy, changeLocale } = useAuth();
  const { theme, setTheme } = useTheme();
  const { dashboard } = useStudioData();
  const [passwordOpen, setPasswordOpen] = useState(false);
  if (session === null) return null;

  const role = session.role === "ACADEMY_OWNER" ? t("account.owner") : roleLabel(tRoles, session.role, session.roleName);
  const initial = Array.from(session.user.fullName.trim())[0]?.toUpperCase() ?? "";
  const other = locales.find((l) => l !== locale) ?? locales[0];
  const siteUrl = dashboard?.site.url ?? null;

  const switchLocale = () => {
    document.cookie = `${LOCALE_COOKIE}=${other};path=/;max-age=31536000;samesite=lax`;
    void changeLocale(other).catch(() => {});
    router.refresh();
  };

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger>
          <button
            type="button"
            data-testid="studio-account"
            aria-label={t("account.menu", { name: session.user.fullName })}
            className={cn(
              "studio-focus studio-press border-studio-rule hover:bg-studio-sunken flex w-full shrink-0 items-center gap-[11px] border-t px-[9px] py-[19px] text-start",
              collapsed && "lg:justify-center lg:px-0",
            )}
          >
            <span className="bg-studio-tint text-studio-blue-ink flex size-[38px] shrink-0 items-center justify-center rounded-full text-base font-extrabold" aria-hidden>
              {initial}
            </span>
            <span className={cn("min-w-0 flex-1 leading-[1.5]", collapsed && "lg:hidden")}>
              <strong className="text-studio-ink block truncate text-sm">{session.user.fullName}</strong>
              <span className="text-studio-muted block truncate text-xs">{role}</span>
            </span>
            <ChevronDown className={cn("text-studio-subtle size-4 shrink-0", collapsed && "lg:hidden")} aria-hidden />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="studio min-w-60 [&_[role=menuitem]]:min-h-10">
          <DropdownMenuLabel>
            <div data-testid="current-user">
              <p className="text-foreground truncate text-sm font-semibold">{session.user.fullName}</p>
              <p className="text-muted-foreground truncate text-xs">{session.user.email}</p>
              {session.academy?.displayName && (
                <p className="text-muted-foreground mt-1 truncate text-xs">{session.academy.displayName}</p>
              )}
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {can("course.read") && (
            <DropdownMenuItem onClick={() => router.push(STUDIO_PLAN_HREF)} closeOnClick data-testid="studio-account-plan">
              <Cloud aria-hidden />
              {t("plan.title")}
            </DropdownMenuItem>
          )}
          {siteUrl !== null && (
            <DropdownMenuItem onClick={() => window.open(siteUrl, "_blank", "noreferrer")} closeOnClick>
              <ExternalLink aria-hidden />
              {t("shell.preview")}
            </DropdownMenuItem>
          )}
          <DropdownMenuItem onClick={() => setPasswordOpen(true)} closeOnClick data-testid="change-password">
            <KeyRound aria-hidden />
            {tAuth("changePassword")}
          </DropdownMenuItem>
          <DropdownMenuItem onClick={() => router.push("/help")} closeOnClick data-testid="studio-account-help">
            <LifeBuoy aria-hidden />
            {tHeader("help")}
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={switchLocale} closeOnClick data-testid="studio-account-locale">
            <Languages aria-hidden />
            <span lang={other}>{tLocale(other)}</span>
          </DropdownMenuItem>
          {THEMES.map(({ value, icon: Icon }) => (
            <DropdownMenuItem key={value} onClick={() => setTheme(value)} data-testid={`studio-theme-${value}`}>
              <Icon aria-hidden />
              <span className="flex-1">
                {tTheme("label")}: {tTheme(value)}
              </span>
              <Check className={cn("text-primary size-3.5", theme === value ? "opacity-100" : "opacity-0")} aria-hidden />
            </DropdownMenuItem>
          ))}
          {session.role === "SUPER_ADMIN" && session.academyId !== null && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => void exitAcademy()} closeOnClick>
                <Building2 aria-hidden />
                {tHeader("exitAcademy")}
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => void signOut()} destructive closeOnClick data-testid="studio-account-signout">
            <LogOut aria-hidden />
            {tAuth("signOut")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <ChangePasswordModal open={passwordOpen} onClose={() => setPasswordOpen(false)} />
    </>
  );
}
