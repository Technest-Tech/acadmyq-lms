"use client";

import { Bell, CheckCheck, ChevronsUpDown, Clock3, Layers, PanelRight, Search, Sparkles, Undo2, UserRoundPlus, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { ChangePasswordModal } from "@/components/change-password-modal";
import { clientTabHref, initials } from "@/components/clients/client-summary";
import { ClientPaymentModal } from "@/components/finance/client-payment-modal";
import { TooltipProvider } from "@/components/ui/tooltip";
import { markWork } from "@/lib/company-api";
import { applyWorkspaceTheme, clearWorkspaceTheme, rememberWorkspace } from "@/lib/branding";
import { formatNumber } from "@/lib/money";
import { roleLabel } from "@/lib/roles";
import { AccountDialog } from "./account-dialog";
import { Finder } from "./finder";
import { isClientFile, locate, SECTION_GROUPS, sectionsFor, type VisibleSection } from "./nav";
import { dayText } from "./format";
import { PfDetail, PfDialog, PfSelect } from "./parts";
import { PlatformDataProvider, usePlatformData } from "./platform-data";
import { ProofReview } from "./proof-review";
import { homeScope, SCOPES, type Scope } from "./scope";
import { applyStartScreen } from "./start-screen";
import { useTeam } from "./use-team";
import type { WorkItem } from "./work";
import { useWorkActions, WorkActionsContext, type WorkActions } from "./work-actions";
import { AssignDialog, FinishDialog, PostponeDialog } from "./work-dialogs";
import { useWorkText, WorkRow } from "./work-row";

const COLLAPSED_KEY = "platform.sidebarCollapsed";

/**
 * The platform panel's frame (V2, the design chosen on 2026-12-22): the eleven sections, the scope
 * selector, the search, the bell, and around them whatever page is open. A Super Admin outside any
 * academy works in it instead of the school app's shell; `StudioGate` decides.
 *
 * It keeps the old shell's LAYOUT CONTRACT, because sections that are not rebuilt yet still open their
 * present pages inside it: the frame is exactly the viewport and never scrolls, and `<main>` is the one
 * scroller, so a page's own `sticky top-0` bar keeps working.
 */
export function PlatformShell({ children }: { children: ReactNode }) {
  return (
    <TooltipProvider>
      <PlatformDataProvider>
        <PlatformFrame>{children}</PlatformFrame>
      </PlatformDataProvider>
    </TooltipProvider>
  );
}

type Overlay = { type: "finder" | "alerts" | "account" } | { type: "task" | "proof" | "payment" | "postpone" | "assign" | "finish"; item: WorkItem };

function PlatformFrame({ children }: { children: ReactNode }) {
  const t = useTranslations("platform");
  const tRoles = useTranslations("roles");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const { session, can } = useAuth();
  const { sources, settled, scope, setScope, scoped, work, unseen, refresh } = usePlatformData();
  const [menu, setMenu] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [overlay, setOverlay] = useState<Overlay | null>(null);
  const [passwordOpen, setPasswordOpen] = useState(false);
  const workText = useWorkText();
  const aside = useRef<HTMLElement>(null);

  // The panel's look, before paint; remembered, so the next reload's loading screen wears it too.
  useLayoutEffect(() => {
    applyWorkspaceTheme("platform");
    rememberWorkspace("platform");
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
    applyStartScreen(pathname, (href) => router.replace(href));
  }, [pathname, router]);

  useEffect(() => {
    setMenu(false);
    setOverlay(null);
  }, [pathname]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setOverlay((open) => (open?.type === "finder" ? null : { type: "finder" }));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // The open menu takes the keyboard with it on a phone, Escape closes it, and closing hands focus back.
  useEffect(() => {
    if (!menu) return;
    const from = document.activeElement;
    aside.current?.querySelector<HTMLElement>("[data-menu-close]")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      if (from instanceof HTMLElement && from.isConnected) from.focus();
    };
  }, [menu]);

  const sections = useMemo(() => sectionsFor(can), [can]);
  const here = locate(sections, pathname);
  const actions = useMemo<WorkActions>(
    () => ({
      act: (item) => {
        if (item.kind === "proof" && item.proof) setOverlay({ type: "proof", item });
        else if (item.kind === "dues_late" && item.payer) setOverlay({ type: "payment", item });
        else if (item.kind === "task") setOverlay({ type: "finish", item });
        else setOverlay(null);
      },
      manage: (item) => setOverlay({ type: "task", item }),
    }),
    [],
  );

  if (session === null) return null;

  const effective: Scope = scoped ? scope : "all";
  const tickets = sources.tickets.filter((ticket) => {
    if (effective === "all") return true;
    const client = sources.clients.find((c) => c.id === ticket.academy?.id);
    return client !== undefined && homeScope(client) === effective;
  }).length;
  const counts: Partial<Record<VisibleSection["key"], number>> = settled ? { today: work.length, support: tickets } : {};

  const toggleMenu = () => {
    // One control, as in the design: it opens the drawer on a phone and folds the menu on a desk.
    if (window.matchMedia("(max-width: 930px)").matches) {
      setMenu((open) => !open);
      return;
    }
    setCollapsed((prev) => {
      try {
        localStorage.setItem(COLLAPSED_KEY, String(!prev));
      } catch {
        // ignore
      }
      return !prev;
    });
  };

  const close = () => setOverlay(null);
  const settle = () => {
    close();
    refresh();
  };
  const openDues = sources.dues ? [...sources.dues.late, ...sources.dues.week, ...sources.dues.month] : [];

  return (
    <WorkActionsContext.Provider value={actions}>
      <div className="pf-shell" data-testid="platform-shell" data-collapsed={collapsed} data-menu={menu ? "open" : "closed"}>
        {menu && <button type="button" className="pf-veil" aria-label={t("closeMenu")} onClick={() => setMenu(false)} />}

        <aside ref={aside} className="pf-ui pf-aside" data-testid="sidebar" aria-label={t("menu")}>
          <div className="pf-brand">
            <Link href="/admin" aria-label={t("home")}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/logo.png" alt="" />
              <strong>Acadmyq</strong>
            </Link>
            <button type="button" className="pf-ico pf-only-narrow" data-menu-close aria-label={t("closeMenu")} onClick={() => setMenu(false)}>
              <X size={24} aria-hidden />
            </button>
          </div>

          <nav className="pf-nav" data-testid="nav" aria-label={t("sections")}>
            {SECTION_GROUPS.map((group) => {
              const rows = sections.filter((section) => section.group === group);
              if (rows.length === 0) return null;
              return (
                <div key={group} data-nav-group={group}>
                  <small>{t(`group.${group}`)}</small>
                  {rows.map((section) => {
                    const Icon = section.icon;
                    const label = t(`section.${section.key}`);
                    const count = counts[section.key] ?? 0;
                    const named =
                      count > 0
                        ? t("sectionWaiting", { section: label, count, n: formatNumber(count, locale) })
                        : label;
                    return (
                      <Link
                        key={section.key}
                        href={section.href}
                        title={label}
                        aria-label={named}
                        data-nav={section.key}
                        aria-current={here?.section.key === section.key ? "page" : undefined}
                      >
                        <Icon size={19} aria-hidden />
                        <span>{label}</span>
                        {count > 0 && <b>{formatNumber(count, locale)}</b>}
                      </Link>
                    );
                  })}
                </div>
              );
            })}
          </nav>

          <div className="pf-aside-end">
            <button
              type="button"
              className="pf-me"
              data-testid="account"
              aria-haspopup="dialog"
              title={t("account.title")}
              onClick={() => setOverlay({ type: "account" })}
            >
              <span className="pf-avatar" aria-hidden>
                {initials(session.user.fullName)}
              </span>
              <span>
                {session.user.fullName}
                <small>{roleLabel(tRoles, session.role, session.roleName)}</small>
              </span>
              <ChevronsUpDown size={16} aria-hidden />
            </button>
          </div>
        </aside>

        <div className="pf-work">
          <header className="pf-ui pf-top">
            <button type="button" className="pf-ico" aria-label={t("menu")} title={t("menu")} aria-expanded={menu} data-testid="menu-toggle" onClick={toggleMenu}>
              <PanelRight size={20} className="pf-flip" aria-hidden />
            </button>
            <span className="pf-sep" aria-hidden />
            <div className="pf-scope" style={{ color: `var(--pf-scope-${effective})` }} title={scoped ? undefined : t("scopeSoon")}>
              <Layers size={18} aria-hidden />
              <PfSelect
                aria-label={scoped ? t("scopeLabel") : t("scopeSoon")}
                data-testid="scope"
                value={effective}
                disabled={!scoped}
                onChange={(e) => {
                  setScope(e.target.value as Scope);
                  // One client's file has one scope: choosing another is asking for that scope's clients.
                  if (isClientFile(pathname)) router.push("/admin/clients");
                }}
              >
                {SCOPES.map((value) => (
                  <option key={value} value={value}>
                    {t(`scope.${value}`)}
                  </option>
                ))}
              </PfSelect>
            </div>
            <div className="pf-grow" />
            <button type="button" className="pf-finder" aria-label={t("finder.open")} data-testid="finder-open" onClick={() => setOverlay({ type: "finder" })}>
              <Search size={18} aria-hidden />
              <span>{t("finder.open")}</span>
              <kbd>⌘ K</kbd>
            </button>
            <button
              type="button"
              className="pf-ico"
              data-testid="bell"
              aria-label={unseen > 0 ? t("alerts.new", { count: unseen, n: formatNumber(unseen, locale) }) : t("alerts.title")}
              title={t("alerts.title")}
              onClick={() => setOverlay({ type: "alerts" })}
            >
              <Bell size={20} aria-hidden />
              {unseen > 0 && <i data-testid="bell-dot" aria-hidden />}
            </button>
            <Link href="/admin/assistant" className="pf-ico" aria-label={t("section.assistant")} title={t("section.assistant")}>
              <Sparkles size={20} aria-hidden />
            </Link>
          </header>

          <main className="pf-main">
            <div className="pf-body" key={pathname}>
              {here !== null && here.section.pages.length > 1 && (
                <nav className="pf-ui pf-tabs" aria-label={t(`section.${here.section.key}`)} data-testid="section-tabs">
                  {here.section.pages.map((page) => (
                    <Link key={page.key} href={page.href} aria-current={page.key === here.page.key ? "page" : undefined}>
                      {t(`tabs.${page.key}`)}
                    </Link>
                  ))}
                </nav>
              )}
              {children}
            </div>
          </main>
        </div>
      </div>

      {overlay?.type === "finder" && <Finder sections={sections} onClose={close} />}
      {overlay?.type === "alerts" && <Alerts onClose={close} />}
      {overlay?.type === "account" && (
        <AccountDialog
          onClose={close}
          onPassword={() => {
            close();
            setPasswordOpen(true);
          }}
        />
      )}
      {overlay?.type === "task" && (
        <TaskDrawer
          item={overlay.item}
          onPostpone={() => setOverlay({ type: "postpone", item: overlay.item })}
          onAssign={() => setOverlay({ type: "assign", item: overlay.item })}
          onClose={close}
        />
      )}
      {overlay?.type === "postpone" && <PostponeDialog item={overlay.item} title={workText(overlay.item).title} onClose={close} />}
      {overlay?.type === "assign" && <AssignDialog item={overlay.item} title={workText(overlay.item).title} onClose={close} />}
      {overlay?.type === "finish" && <FinishDialog item={overlay.item} onClose={close} />}
      {overlay?.type === "proof" && overlay.item.proof && (
        <ProofReview
          proof={overlay.item.proof}
          dues={openDues.filter((d) => d.client_id === overlay.item.proof?.client_id)}
          onClose={close}
          onDone={settle}
        />
      )}
      <ClientPaymentModal
        open={overlay?.type === "payment"}
        account={overlay?.type === "payment" ? (overlay.item.payer ?? null) : null}
        onClose={close}
        onSaved={settle}
      />
      <ChangePasswordModal open={passwordOpen} onClose={() => setPasswordOpen(false)} />
    </WorkActionsContext.Provider>
  );
}

/** The bell: the same tasks as the list, in the scope in force, with the dot put out once they were read. */
function Alerts({ onClose }: { onClose: () => void }) {
  const t = useTranslations("platform");
  const { work, settled, markSeen } = usePlatformData();
  const { act } = useWorkActions();

  return (
    <PfDialog title={t("alerts.title")} onClose={onClose} drawer data-testid="alerts">
      {work.length > 0 ? (
        work.map((item) => <WorkRow key={item.id} item={item} onAct={act} />)
      ) : (
        <div className="pf-empty">{t(settled ? "alerts.none" : "loading")}</div>
      )}
      <div className="pf-foot">
        <button
          type="button"
          className="pf-btn"
          disabled={work.length === 0}
          onClick={() => {
            markSeen();
            onClose();
          }}
          data-testid="alerts-read"
        >
          <CheckCheck size={17} aria-hidden />
          {t("alerts.markRead")}
        </button>
      </div>
    </PfDialog>
  );
}

/** One task's own drawer: whose it is, who does it, and doing it later or giving it to somebody. */
function TaskDrawer({ item, onPostpone, onAssign, onClose }: { item: WorkItem; onPostpone: () => void; onAssign: () => void; onClose: () => void }) {
  const t = useTranslations("platform.work");
  const locale = useLocale();
  const { act } = useWorkActions();
  const { keepCompany } = usePlatformData();
  const team = useTeam();
  const text = useWorkText()(item);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const bringBack = async () => {
    setBusy(true);
    setFailed(false);
    try {
      keepCompany(await markWork({ item: item.id, put_off_to: null }));
      onClose();
    } catch {
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <PfDialog title={text.title} onClose={onClose} drawer data-testid="task-drawer">
      <div className="pf-fields">
        <div>
          {item.name !== null && (
            <div className="pf-detail">
              <span>{t("owner")}</span>
              <b>
                {item.clientId !== null ? (
                  <Link href={clientTabHref(item.clientId, "overview")} className="pf-link" style={{ fontSize: "inherit" }}>
                    {item.name}
                  </Link>
                ) : (
                  item.name
                )}
              </b>
            </div>
          )}
          <PfDetail label={t("deptLabel")}>{t(`dept.${item.dept}`)}</PfDetail>
          <PfDetail label={t("person")}>{team.nameOf(item.memberId)}</PfDetail>
          {item.until !== null && (
            <PfDetail label={t("until")} hint={item.why}>
              {dayText(item.until, locale, { weekday: "long", day: "numeric", month: "long" })}
            </PfDetail>
          )}
        </div>
        {item.href === null ? (
          <button type="button" className="pf-btn" onClick={() => act(item)}>
            {text.action}
          </button>
        ) : (
          <Link href={item.href} className="pf-btn" onClick={() => act(item)}>
            {text.action}
          </Link>
        )}
        {item.until !== null ? (
          <button type="button" className="pf-btn" disabled={busy} onClick={() => void bringBack()} data-testid="bring-back">
            <Undo2 size={17} aria-hidden />
            {t("bringBack")}
          </button>
        ) : (
          <button type="button" className="pf-btn" onClick={onPostpone} data-testid="task-postpone">
            <Clock3 size={17} aria-hidden />
            {t("postpone")}
          </button>
        )}
        {team.on ? (
          <button type="button" className="pf-btn" onClick={onAssign} data-testid="task-assign">
            <UserRoundPlus size={17} aria-hidden />
            {t("assign")}
          </button>
        ) : (
          <Link href="/admin/team" className="pf-link" onClick={onClose}>
            {t("teamMode")}
          </Link>
        )}
        {failed && (
          <p className="pf-warn" role="alert">
            {t("notSaved")}
          </p>
        )}
      </div>
    </PfDialog>
  );
}
