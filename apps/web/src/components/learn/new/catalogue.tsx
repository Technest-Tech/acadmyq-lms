"use client";

import {
  ChevronDown,
  LayoutGrid,
  Play,
  Rows3,
  Search,
  SlidersHorizontal,
  Ticket,
  X,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { useLearn } from "@/components/learn/context";
import { CourseCover } from "@/components/learn/new/art";
import {
  LearnCourseGrid,
  LearnCourseList,
  LearnCourseSkeletons,
  LearnCourseSpotlight,
} from "@/components/learn/new/course-card";
import { LearnClosingCta } from "@/components/learn/new/sections";
import {
  LearnButton,
  LearnContainer,
  LearnEmpty,
  LearnFailed,
  LearnMoreLink,
  LearnPageHeader,
  learnFieldClass,
} from "@/components/learn/new/ui";
import {
  CATALOGUE_SORTS,
  useCatalogue,
  type Catalogue,
  type CatalogueSort,
} from "@/components/learn/use-catalogue";
import type { LearnCourseCard } from "@/lib/learn-api";
import { formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";

/** The catalogue in the new look. What it lists and which tools it offers: ../use-catalogue.ts. */
export function LearnCatalogue() {
  const t = useTranslations("learn");
  const locale = useLocale();
  const { commerce, openRedeem, learner } = useLearn();
  const list = useCatalogue();
  const { courses, failed, visible, browseTools, courseCount } = list;
  const [only] = visible;

  return (
    <>
      <LearnPageHeader
        title={t("catalog.title")}
        // "Browse and choose" is said to a visitor who has something to choose between.
        hint={
          courseCount === 0
            ? undefined
            : courseCount === 1
              ? t("catalog.subtitleOne")
              : t("catalog.subtitle")
        }
      >
        {browseTools && (
          <>
            <SearchField value={list.query} onChange={list.setQuery} />
            <dl className="mt-5 flex flex-wrap gap-x-8 gap-y-2">
              <Count
                label={t("catalog.courseCountLabel")}
                value={courses === null ? null : formatNumber(list.all.length, locale)}
              />
              <Count
                label={t("catalog.lessonCountLabel")}
                value={courses === null ? null : formatNumber(list.totalLessons, locale)}
              />
            </dl>
          </>
        )}
      </LearnPageHeader>

      {/* Pick up where you left off: the first thing a returning learner looks for. */}
      {learner && list.mine.length > 0 && <Resume courses={list.mine} />}

      <LearnContainer className="py-8 sm:py-12 lg:pb-20">
        {browseTools && <Toolbar list={list} />}

        {failed ? (
          <LearnFailed onRetry={list.retry} />
        ) : courses === null ? (
          <div role="status">
            <span className="sr-only">{t("catalog.loading")}</span>
            <LearnCourseSkeletons count={browseTools ? 6 : Math.max(1, courseCount)} />
          </div>
        ) : visible.length === 0 ? (
          <Nothing list={list} />
        ) : visible.length === 1 && only && !browseTools ? (
          <LearnCourseSpotlight course={only} />
        ) : browseTools && list.view === "list" ? (
          <LearnCourseList courses={visible} />
        ) : (
          // Under the tools the columns stay put while the list narrows.
          <LearnCourseGrid courses={visible} className={cn(browseTools && "lg:grid-cols-3")} />
        )}
      </LearnContainer>

      <LearnClosingCta onPrimary={commerce.codes ? openRedeem : undefined} />
    </>
  );
}

function SearchField({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const t = useTranslations("learn");
  return (
    <div className="relative mt-6 max-w-2xl">
      <Search
        className="text-learn-muted pointer-events-none absolute start-4.5 top-1/2 size-5 -translate-y-1/2"
        aria-hidden
      />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        dir="auto"
        placeholder={t("catalog.search")}
        aria-label={t("catalog.search")}
        className={cn(learnFieldClass, "h-14 ps-13 pe-13 text-base")}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange("")}
          aria-label={t("catalog.clearSearch")}
          className="learn-focus text-learn-muted hover:text-learn-ink absolute end-2 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-lg"
        >
          <X className="size-5" aria-hidden />
        </button>
      )}
    </div>
  );
}

function Count({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="flex items-baseline gap-2">
      <dt className="text-learn-muted order-2 text-[0.9375rem]">{label}</dt>
      <dd className="font-learn text-xl font-bold">{value ?? "–"}</dd>
    </div>
  );
}

// ── the tools ─────────────────────────────────────────────────────────────────

function Toolbar({ list }: { list: Catalogue }) {
  const t = useTranslations("learn");
  const id = useId();
  const { filtersOpen, setFiltersOpen, view, setView, active } = list;

  return (
    <div className="mb-8">
      {/* The trainer's own topics, one press away. Everything else waits behind "Filters". */}
      {list.categories.length > 1 && (
        <div
          role="group"
          aria-label={t("catalog.categoryLabel")}
          className="mb-5 flex flex-wrap gap-2"
        >
          <Choice on={list.category === ""} onPick={() => list.setCategory("")}>
            {t("catalog.categoryAny")}
          </Choice>
          {list.categories.map((value) => (
            <Choice
              key={value}
              on={list.category === value}
              onPick={() => list.setCategory(list.category === value ? "" : value)}
            >
              <span dir="auto">{value}</span>
            </Choice>
          ))}
        </div>
      )}

      <div className="border-learn-rule flex flex-wrap items-center gap-x-3 gap-y-3 border-b pb-5">
        <p className="text-learn-muted me-auto text-[0.9375rem]" role="status">
          {list.courses === null
            ? list.failed
              ? null
              : t("catalog.loading")
            : t("catalog.resultCount", { count: list.visible.length })}
        </p>

        <button
          type="button"
          onClick={() => setFiltersOpen((v) => !v)}
          aria-expanded={filtersOpen}
          aria-controls={`${id}-filters`}
          className={cn(
            "learn-focus learn-press rounded-learn-control hover:border-learn-accent hover:text-learn-accent inline-flex h-11 items-center gap-2 border px-4 text-[0.9375rem] font-bold",
            filtersOpen || active.length > 0
              ? "border-learn-accent text-learn-accent"
              : "border-learn-rule-strong",
          )}
        >
          <SlidersHorizontal className="size-4" aria-hidden />
          {t("catalog.filters")}
          {active.length > 0 && (
            <span className="bg-learn-tint-strong flex size-6 items-center justify-center rounded-full text-xs">
              {active.length}
            </span>
          )}
        </button>

        <span className="relative">
          <label className="sr-only" htmlFor={`${id}-sort`}>
            {t("catalog.sort")}
          </label>
          <select
            id={`${id}-sort`}
            value={list.sort}
            onChange={(e) => list.setSort(e.target.value as CatalogueSort)}
            className={cn(learnFieldClass, "h-11 w-auto appearance-none pe-10 font-bold")}
          >
            {CATALOGUE_SORTS.map((value) => (
              <option key={value} value={value}>
                {t(`catalog.sortBy.${value}`)}
              </option>
            ))}
          </select>
          <ChevronDown
            className="pointer-events-none absolute end-3.5 top-1/2 size-4 -translate-y-1/2"
            aria-hidden
          />
        </span>

        <div className="hidden sm:flex">
          <ViewButton
            icon={LayoutGrid}
            label={t("catalog.gridView")}
            on={view === "grid"}
            onPick={() => setView("grid")}
          />
          <ViewButton
            icon={Rows3}
            label={t("catalog.listView")}
            on={view === "list"}
            onPick={() => setView("list")}
          />
        </div>
      </div>

      {filtersOpen && (
        <div
          id={`${id}-filters`}
          className="learn-reveal border-learn-rule grid grid-cols-1 gap-x-10 gap-y-6 border-b py-6 lg:grid-cols-2"
        >
          <Filters list={list} />
        </div>
      )}

      {active.length > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2">
          {active.map(({ key, label, clear }) => (
            <button
              key={key}
              type="button"
              onClick={clear}
              className="learn-focus learn-press bg-learn-tint text-learn-accent hover:bg-learn-tint-strong inline-flex min-h-10 items-center gap-2 rounded-full px-4 text-[0.9375rem] font-bold"
            >
              <span dir="auto">{label}</span>
              <X className="size-4" aria-hidden />
            </button>
          ))}
          <LearnButton kind="quiet" size="md" onClick={list.clearAll}>
            {t("catalog.clearAll")}
          </LearnButton>
        </div>
      )}
    </div>
  );
}

function Filters({ list }: { list: Catalogue }) {
  const t = useTranslations("learn");
  const { shows } = list;

  return (
    <>
      {shows.mine && (
        <FilterGroup title={t("catalog.access")}>
          <Choice on={list.mineOnly} onPick={() => list.setMineOnly(!list.mineOnly)}>
            {t("catalog.tabMine")}
          </Choice>
        </FilterGroup>
      )}
      {shows.price && (
        <FilterGroup title={t("catalog.price")}>
          {(
            [
              ["all", "catalog.priceAll"],
              ["free", "catalog.priceFree"],
              ["paid", "catalog.pricePaid"],
            ] as const
          ).map(([value, label]) => (
            <Choice key={value} on={list.price === value} onPick={() => list.setPrice(value)}>
              {t(label)}
            </Choice>
          ))}
        </FilterGroup>
      )}
      {shows.length && (
        <FilterGroup title={t("catalog.duration")}>
          {(["any", "short", "medium", "long"] as const).map((value) => (
            <Choice key={value} on={list.length === value} onPick={() => list.setLength(value)}>
              {t(`catalog.length.${value}`)}
            </Choice>
          ))}
        </FilterGroup>
      )}
      {/* A filter with one option filters nothing. */}
      {list.levels.length > 1 && (
        <FilterGroup title={t("catalog.levelLabel")}>
          <Choice on={list.level === ""} onPick={() => list.setLevel("")}>
            {t("catalog.levelAny")}
          </Choice>
          {list.levels.map((value) => (
            <Choice key={value} on={list.level === value} onPick={() => list.setLevel(value)}>
              {t(`catalog.level.${value}`)}
            </Choice>
          ))}
        </FilterGroup>
      )}
      {shows.preview && (
        <FilterGroup title={t("catalog.content")}>
          <Choice on={list.previewOnly} onPick={() => list.setPreviewOnly(!list.previewOnly)}>
            {t("catalog.hasPreview")}
          </Choice>
        </FilterGroup>
      )}
    </>
  );
}

function FilterGroup({ title, children }: { title: string; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id}>
      <p id={id} className="mb-2.5 font-bold">
        {title}
      </p>
      <div className="flex flex-wrap gap-2">{children}</div>
    </div>
  );
}

/** One answer of a filter: pressed or not. */
function Choice({
  on,
  onPick,
  children,
}: {
  on: boolean;
  onPick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onPick}
      className={cn(
        "learn-focus learn-press min-h-10 rounded-full border px-4 py-1.5 text-[0.9375rem] font-bold",
        on
          ? "border-learn-accent bg-learn-tint text-learn-accent"
          : "border-learn-rule-strong hover:border-learn-accent hover:text-learn-accent",
      )}
    >
      {children}
    </button>
  );
}

function ViewButton({
  icon: Icon,
  label,
  on,
  onPick,
}: {
  icon: LucideIcon;
  label: string;
  on: boolean;
  onPick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      title={label}
      onClick={onPick}
      className={cn(
        "learn-focus learn-press rounded-learn-control flex size-11 items-center justify-center",
        on ? "bg-learn-tint text-learn-accent" : "text-learn-muted hover:text-learn-accent",
      )}
    >
      <Icon className="size-5" aria-hidden />
    </button>
  );
}

// ── the rest ──────────────────────────────────────────────────────────────────

/** The learner's own courses, straight into the player. */
function Resume({ courses }: { courses: LearnCourseCard[] }) {
  const t = useTranslations("learn");
  const { academy } = useLearn();

  return (
    <section className="border-learn-rule border-b">
      <LearnContainer className="py-8">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-x-6">
          <h2 className="text-lg font-bold">{t("catalog.continueLearning")}</h2>
          <LearnMoreLink href={`/learn/${academy}/me`}>{t("nav.myLearning")}</LearnMoreLink>
        </div>
        <ul className="grid grid-cols-1 gap-x-7 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
          {courses.slice(0, 3).map((course) => (
            <li key={course.id} className="min-w-0">
              <Link
                href={`/learn/${academy}/watch/${course.slug}`}
                className="learn-focus group flex min-w-0 items-center gap-4 rounded-xl"
              >
                <span className="relative block aspect-[16/10] w-28 shrink-0 overflow-hidden rounded-xl">
                  <CourseCover course={course} />
                </span>
                <span
                  dir="auto"
                  className="group-hover:text-learn-accent line-clamp-2 min-w-0 flex-1 leading-[1.6] font-bold break-words transition-colors"
                >
                  {course.title}
                </span>
                <Play className="text-learn-accent size-5 shrink-0 fill-current" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </LearnContainer>
    </section>
  );
}

/**
 * Two different nothings: "your filters exclude everything" is the visitor's to undo, "nothing is
 * published yet" is a fact, with the doors that are left: a code they hold, and a person to ask.
 */
function Nothing({ list }: { list: Catalogue }) {
  const t = useTranslations("learn");
  const { academy, site, commerce, openRedeem } = useLearn();

  if (list.filtering) {
    return (
      <LearnEmpty title={t("catalog.noMatchesTitle")} hint={t("catalog.noMatches")}>
        <LearnButton kind="outline" size="md" onClick={list.clearAll}>
          {t("catalog.clearAll")}
        </LearnButton>
      </LearnEmpty>
    );
  }
  return (
    <LearnEmpty title={t("catalog.emptyTitle")} hint={t("catalog.emptyHint")}>
      {(commerce.codes || site.pages.contact) && (
        <>
          {commerce.codes && (
            <LearnButton kind="outline" size="md" icon={Ticket} onClick={openRedeem}>
              {t("redeem.cta")}
            </LearnButton>
          )}
          {site.pages.contact && (
            <LearnButton kind="outline" size="md" href={`/learn/${academy}/contact`}>
              {t("nav.contact")}
            </LearnButton>
          )}
        </>
      )}
    </LearnEmpty>
  );
}
