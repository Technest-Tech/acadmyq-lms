"use client";

import { CalendarDays, ChartNoAxesColumn, House, Languages, Lock, NotebookPen, Users, Wallet } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import type { PortalPayload } from "@/lib/portal-api";
import { wordOf } from "@/lib/levels";
import { COPY, type Lang, PARENT_LANG_COOKIE } from "./copy";
import { BillsPage } from "./views/bills";
import { HomePage } from "./views/home";
import { LessonsPage } from "./views/lessons";
import { ReportsPage } from "./views/reports";
import { StudyPage } from "./views/study";
import { HUES, type Hue, initial, isSection, type Section, SECTIONS, useViewerClock, type ViewCtx } from "./ui";

const NAV_ICON: Record<Section, LucideIcon> = {
  home: House,
  lessons: CalendarDays,
  homework: NotebookPen,
  reports: ChartNoAxesColumn,
  bills: Wallet,
};

const FOCUS = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#b8862b]";

/** `/p/{token}` is home; every other page hangs under it by its own name. */
function pathOf(token: string, section: Section): string {
  return `/p/${encodeURIComponent(token)}${section === "home" ? "" : `/${section}`}`;
}

/** The page a path names — null when the path is not this family's page at all. */
function sectionOf(pathname: string): Section | null {
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] !== "p") return null;
  if (parts.length === 2) return "home";
  return parts.length === 3 && isSection(parts[2]) ? parts[2] : null;
}

/**
 * The parent's page, as five pages behind one link: home, lessons, homework and material, reports,
 * the account. The whole family's data arrives once (the server page fetched it), so moving between
 * pages is instant — each page still has its own address (`/p/{token}/lessons`), the back button
 * works, and a page can be bookmarked or opened straight from a message.
 *
 * A parent of several children picks one in the strip under the header and every page narrows to
 * that child; the account is the family's, so it never narrows.
 */
export function ParentApp({
  data,
  token,
  initialSection,
  initialLang,
  renderedAt,
}: {
  data: PortalPayload;
  token: string;
  initialSection: Section;
  initialLang: Lang;
  renderedAt: number;
}) {
  const [lang, setLang] = useState<Lang>(initialLang);
  const [section, setSection] = useState<Section>(initialSection);
  const [childId, setChildId] = useState<string | null>(null);
  const { tz, now } = useViewerClock(data.academy.timezone, renderedAt);
  const t = COPY[lang];

  // Back and forward: the address moves first, the page follows it.
  const pathname = usePathname();
  useEffect(() => {
    const named = pathname ? sectionOf(pathname) : null;
    if (named) setSection(named);
  }, [pathname]);
  useEffect(() => {
    const onPop = () => {
      const named = sectionOf(window.location.pathname);
      if (named) setSection(named);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  function go(next: Section) {
    if (next === section) return;
    setSection(next);
    try {
      window.history.pushState(null, "", `${pathOf(token, next)}${window.location.search}`);
      window.scrollTo(0, 0);
    } catch {
      // The page has already switched; the address is a convenience.
    }
  }

  function switchLang() {
    const next: Lang = lang === "ar" ? "en" : "ar";
    setLang(next);
    try {
      document.cookie = `${PARENT_LANG_COOKIE}=${next}; path=/p; max-age=31536000; samesite=lax`;
      const url = new URL(window.location.href);
      url.searchParams.set("lang", next);
      window.history.replaceState(null, "", url);
    } catch {
      // Remembering is a convenience; the page has already switched.
    }
  }

  const hueOf = useMemo(() => {
    const map = new Map<string, Hue>();
    data.children.forEach((c, i) => map.set(c.id, HUES[i % HUES.length]!));
    return map;
  }, [data.children]);
  const nameOf = useMemo(() => new Map(data.children.map((c) => [c.id, c.name])), [data.children]);
  const several = data.children.length > 1;
  // A child who left since the page was opened is not in the list any more: fall back to everyone.
  const picked = childId !== null && nameOf.has(childId) ? childId : null;

  function only<T extends { child_id: string }>(rows: T[]): T[] {
    return picked === null ? rows : rows.filter((r) => r.child_id === picked);
  }

  const kids = picked === null ? data.children : data.children.filter((c) => c.id === picked);
  const homework = only(data.homework);
  const openHomework = homework.filter((h) => h.status === "ASSIGNED").length;
  const unpaid = data.invoices.filter((i) => i.state !== "PAID").length;
  const badge: Partial<Record<Section, number>> = { homework: openHomework, bills: unpaid };

  const ctx: ViewCtx = { lang, tz, now, token, hueOf, nameOf, showChild: several && picked === null, word: wordOf(data.level_label), go };

  return (
    <div dir={lang === "ar" ? "rtl" : "ltr"} lang={lang} className="parent-page min-h-dvh bg-[#f3f5f8] font-sans text-slate-900">
      {/* ── The academy's bar ── */}
      <header className="sticky top-0 z-20 border-b border-[#12233d]/[0.08] bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-2.5">
          <a
            href={pathOf(token, "home")}
            onClick={(e) => {
              e.preventDefault();
              go("home");
            }}
            className={`flex min-w-0 items-center gap-2.5 rounded-lg ${FOCUS}`}
          >
            {data.academy.logo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={data.academy.logo_url} alt="" className="size-9 shrink-0 rounded-lg bg-white object-contain ring-1 ring-[#12233d]/[0.08]" />
            ) : (
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#12233d] text-sm font-bold text-white">{initial(data.academy.name)}</span>
            )}
            <span className="truncate text-[15px] font-bold text-[#12233d]">{data.academy.name}</span>
          </a>
          <button
            type="button"
            onClick={switchLang}
            data-testid="parent-lang"
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium text-slate-600 ring-1 ring-[#12233d]/[0.12] transition-colors hover:bg-slate-50 ${FOCUS}`}
          >
            <Languages className="size-4" aria-hidden />
            {t.otherLang}
          </button>
        </div>

        {/* ── Which child: every page but the account narrows to the one picked ── */}
        {several && section !== "bills" && (
          <div className="mx-auto max-w-5xl px-4 pb-2.5">
            <div className="no-scrollbar flex gap-2 overflow-x-auto" data-testid="parent-child-filter">
              <ChildChip active={picked === null} onClick={() => setChildId(null)}>
                <Users className="size-3.5" aria-hidden />
                {t.all}
              </ChildChip>
              {data.children.map((c) => (
                <ChildChip key={c.id} active={picked === c.id} onClick={() => setChildId(c.id)}>
                  <span className={`size-2 rounded-full ${picked === c.id ? "bg-white" : hueOf.get(c.id)?.dot}`} aria-hidden />
                  {c.name}
                </ChildChip>
              ))}
            </div>
          </div>
        )}
      </header>

      <div className="mx-auto max-w-5xl px-4 lg:flex lg:gap-10">
        {/* ── Wide screens: the pages down the side ── */}
        <nav aria-label={t.nav.home} className="sticky top-28 hidden h-fit w-52 shrink-0 pt-6 lg:block">
          <ul className="space-y-1">
            {SECTIONS.map((key) => (
              <li key={key}>
                <NavLink section={key} current={section} token={token} go={go} label={t.nav[key]} badge={badge[key]} layout="side" />
              </li>
            ))}
          </ul>
        </nav>

        <main className="min-w-0 flex-1 pt-5 pb-28 lg:max-w-2xl lg:pt-6 lg:pb-14" data-testid={`parent-page-${section}`}>
          {section === "home" && <HomePage data={data} kids={kids} homework={homework} ctx={ctx} />}
          {section === "lessons" && <LessonsPage upcoming={only(data.upcoming)} recent={only(data.recent)} kids={kids} ctx={ctx} />}
          {section === "homework" && <StudyPage homework={homework} materials={only(data.materials)} recent={only(data.recent)} ctx={ctx} />}
          {section === "reports" && <ReportsPage kids={kids} progress={only(data.progress_reports)} recent={only(data.recent)} ctx={ctx} />}
          {section === "bills" && <BillsPage invoices={data.invoices} balance={data.balance} account={data.family_account} lang={lang} />}

          <footer className="mt-12 space-y-1.5 text-center text-xs text-slate-500">
            <p className="flex items-center justify-center gap-1.5">
              <Lock className="size-3.5 shrink-0" aria-hidden />
              {t.privateNote}
            </p>
            {tz !== data.academy.timezone && <p>{t.timesNote}</p>}
            <p className="text-slate-400">© {data.academy.name}</p>
          </footer>
        </main>
      </div>

      {/* ── Phones: the pages along the bottom, in the thumb's reach ── */}
      <nav
        aria-label={t.nav.home}
        className="fixed inset-x-0 bottom-0 z-20 border-t border-[#12233d]/[0.1] bg-white pb-[env(safe-area-inset-bottom)] lg:hidden"
        data-testid="parent-nav"
      >
        <ul className="mx-auto grid max-w-lg grid-cols-5">
          {SECTIONS.map((key) => (
            <li key={key} className="min-w-0">
              <NavLink section={key} current={section} token={token} go={go} label={t.nav[key]} badge={badge[key]} layout="bar" />
            </li>
          ))}
        </ul>
      </nav>
    </div>
  );
}

/** A real link (it opens in a new tab, it works before the script loads) that switches in place. */
function NavLink({
  section,
  current,
  token,
  go,
  label,
  badge,
  layout,
}: {
  section: Section;
  current: Section;
  token: string;
  go: (next: Section) => void;
  label: string;
  badge?: number;
  layout: "bar" | "side";
}) {
  const Icon = NAV_ICON[section];
  const on = section === current;
  const count = badge !== undefined && badge > 0 ? badge : null;
  const dot = count !== null && (
    <span
      className={`rounded-full bg-[#b8862b] px-1.5 text-[10px] leading-4 font-bold text-white tabular-nums ${layout === "bar" ? "absolute -end-2.5 -top-1.5" : "ms-auto"}`}
      data-testid={`parent-nav-badge-${section}`}
    >
      {count}
    </span>
  );

  return (
    <a
      href={pathOf(token, section)}
      aria-current={on ? "page" : undefined}
      data-testid={`parent-nav-${layout}-${section}`}
      onClick={(e) => {
        // A modified click (new tab, new window) is the browser's.
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
        e.preventDefault();
        go(section);
      }}
      className={
        layout === "bar"
          ? `flex flex-col items-center gap-1 px-1 pt-2.5 pb-2 text-[11px] font-bold transition-colors ${FOCUS} focus-visible:-outline-offset-2 ${on ? "text-[#12233d]" : "text-slate-500"}`
          : `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-bold transition-colors ${FOCUS} ${on ? "bg-[#12233d] text-white" : "text-slate-600 hover:bg-[#12233d]/[0.06] hover:text-[#12233d]"}`
      }
    >
      {layout === "bar" ? (
        <>
          <span className={`relative flex h-7 w-12 items-center justify-center rounded-full transition-colors ${on ? "bg-[#12233d] text-white" : ""}`}>
            <Icon className="size-[18px]" aria-hidden />
            {dot}
          </span>
          <span className="max-w-full truncate">{label}</span>
        </>
      ) : (
        <>
          <Icon className="size-[18px] shrink-0" aria-hidden />
          {label}
          {dot}
        </>
      )}
    </a>
  );
}

function ChildChip({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-bold transition-colors ${FOCUS} ${
        active ? "bg-[#12233d] text-white" : "bg-[#12233d]/[0.05] text-slate-700 hover:bg-[#12233d]/[0.1]"
      }`}
    >
      {children}
    </button>
  );
}
