"use client";

import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLearn } from "@/components/learn/context";
import { learnCatalog, type LearnCourseCard } from "@/lib/learn-api";

/**
 * The catalogue (docs/lms/09), for both looks: loading it, the search, the facets, the sort, the two
 * densities, and which of those tools are worth showing at all.
 *
 * All of it runs client-side on purpose. A catalogue is tens of rows, already in memory after one
 * request; a round-trip per keystroke or per facet click would be strictly slower and would put
 * load on the API for no gain.
 *
 * Those tools are for finding a course among many. A trainer with one or two courses has nothing
 * to search or sort, and around a single card they are most of the page, so they come in only
 * once the catalogue has BROWSE_TOOLS_FROM courses (docs/lms/v1, V1-08).
 */

/** Up to three courses sit on one row, all in view: search, filters, sorting and layouts start here. */
const BROWSE_TOOLS_FROM = 4;

export const CATALOGUE_SORTS = [
  "newest",
  "popular",
  "longest",
  "shortest",
  "priceLow",
  "priceHigh",
  "az",
] as const;

export type CatalogueSort = (typeof CATALOGUE_SORTS)[number];
export type CataloguePrice = "all" | "free" | "paid";
export type CatalogueLength = "any" | "short" | "medium" | "long";
/** "" = every level / every topic. Both facets only exist when the catalogue actually varies. */
export type CatalogueLevel = "" | NonNullable<LearnCourseCard["level"]>;

const HOUR = 3600;

export function useCatalogue() {
  const t = useTranslations("learn");
  const locale = useLocale();
  const { academy, stats, isEnrolled } = useLearn();

  const [courses, setCourses] = useState<LearnCourseCard[] | null>(null);
  const [failed, setFailed] = useState(false);

  const [query, setQuery] = useState("");
  const [price, setPrice] = useState<CataloguePrice>("all");
  const [length, setLength] = useState<CatalogueLength>("any");
  const [level, setLevel] = useState<CatalogueLevel>("");
  const [category, setCategory] = useState("");
  const [mineOnly, setMineOnly] = useState(false);
  const [previewOnly, setPreviewOnly] = useState(false);
  const [sort, setSort] = useState<CatalogueSort>("newest");
  const [view, setView] = useState<"grid" | "list">("grid");
  const [filtersOpen, setFiltersOpen] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    learnCatalog(academy)
      .then((r) => setCourses(r.courses))
      .catch(() => setFailed(true));
  }, [academy]);

  useEffect(load, [load]);

  const all = useMemo(() => courses ?? [], [courses]);
  const mine = useMemo(() => all.filter((c) => isEnrolled(c.id)), [all, isEnrolled]);
  // Facets only earn their space when the catalogue actually varies along them.
  const hasPaid = all.some((c) => !c.is_free);
  const hasFree = all.some((c) => c.is_free);
  const hasDurations = all.some((c) => (c.duration_seconds ?? 0) > 0);
  const hasPreviews = all.some((c) => (c.preview_count ?? 0) > 0);
  // Derived from the rows themselves: a client who never set a level gets no level facet, and the
  // topic list is their own vocabulary rather than a taxonomy the platform imposed.
  const levels = useMemo(
    () =>
      (["BEGINNER", "INTERMEDIATE", "ADVANCED", "ALL_LEVELS"] as const).filter((value) =>
        all.some((c) => c.level === value),
      ),
    [all],
  );
  const categories = useMemo(
    () =>
      [...new Set(all.map((c) => c.category?.trim()).filter((v): v is string => !!v))].sort(
        (a, b) => a.localeCompare(b, locale),
      ),
    [all, locale],
  );
  const totalLessons = all.reduce((sum, course) => sum + course.lesson_count, 0);
  // Until the catalogue arrives, the site document's own count of published courses stands in for
  // it: the tools neither flash on a one-course site nor turn up late on a full one.
  const courseCount = courses !== null ? all.length : stats.courses;
  const browseTools = courseCount >= BROWSE_TOOLS_FROM;

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();

    const filtered = all.filter((c) => {
      // No tools on screen means nothing the visitor could have set, or could now clear.
      if (!browseTools) return true;
      if (mineOnly && !isEnrolled(c.id)) return false;
      if (price === "free" && !c.is_free) return false;
      if (price === "paid" && c.is_free) return false;
      if (previewOnly && (c.preview_count ?? 0) === 0) return false;
      if (level !== "" && c.level !== level) return false;
      if (category !== "" && (c.category ?? "").trim() !== category) return false;

      const seconds = c.duration_seconds ?? 0;
      if (length === "short" && !(seconds > 0 && seconds < HOUR)) return false;
      if (length === "medium" && !(seconds >= HOUR && seconds < 3 * HOUR)) return false;
      if (length === "long" && !(seconds >= 3 * HOUR)) return false;

      if (needle === "") return true;
      return (
        c.title.toLowerCase().includes(needle) ||
        (c.subtitle ?? "").toLowerCase().includes(needle) ||
        (c.category ?? "").toLowerCase().includes(needle)
      );
    });

    const at = (c: LearnCourseCard) => new Date(c.published_at ?? 0).getTime();
    const seconds = (c: LearnCourseCard) => c.duration_seconds ?? 0;

    return [...filtered].sort((a, b) => {
      switch (sort) {
        case "popular":
          return (b.learner_count ?? 0) - (a.learner_count ?? 0) || at(b) - at(a);
        case "longest":
          return seconds(b) - seconds(a);
        case "shortest":
          return seconds(a) - seconds(b);
        case "priceLow":
          return a.price_minor - b.price_minor;
        case "priceHigh":
          return b.price_minor - a.price_minor;
        case "az":
          return a.title.localeCompare(b.title, locale);
        default:
          return at(b) - at(a);
      }
    });
  }, [
    all,
    browseTools,
    query,
    price,
    length,
    level,
    category,
    mineOnly,
    previewOnly,
    sort,
    isEnrolled,
    locale,
  ]);

  /** What is narrowing the list now, each with the way to take it off. */
  const active: { key: string; label: string; clear: () => void }[] = [
    ...(price !== "all"
      ? [
          {
            key: "price",
            label: t(`catalog.price${price === "free" ? "Free" : "Paid"}`),
            clear: () => setPrice("all"),
          },
        ]
      : []),
    ...(length !== "any"
      ? [{ key: "length", label: t(`catalog.length.${length}`), clear: () => setLength("any") }]
      : []),
    ...(mineOnly
      ? [{ key: "mine", label: t("catalog.tabMine"), clear: () => setMineOnly(false) }]
      : []),
    ...(level !== ""
      ? [{ key: "level", label: t(`catalog.level.${level}`), clear: () => setLevel("") }]
      : []),
    ...(category !== ""
      ? [{ key: "category", label: category, clear: () => setCategory("") }]
      : []),
    ...(previewOnly
      ? [{ key: "preview", label: t("catalog.hasPreview"), clear: () => setPreviewOnly(false) }]
      : []),
  ];

  const clearAll = () => {
    setPrice("all");
    setLength("any");
    setLevel("");
    setCategory("");
    setMineOnly(false);
    setPreviewOnly(false);
    setQuery("");
  };

  return {
    /** null = still loading. */
    courses,
    failed,
    retry: load,
    all,
    mine,
    visible,
    totalLessons,
    courseCount,
    browseTools,
    query,
    setQuery,
    price,
    setPrice,
    length,
    setLength,
    level,
    setLevel,
    levels,
    category,
    setCategory,
    categories,
    mineOnly,
    setMineOnly,
    previewOnly,
    setPreviewOnly,
    sort,
    setSort,
    view,
    setView,
    filtersOpen,
    setFiltersOpen,
    shows: {
      price: hasPaid && hasFree,
      length: hasDurations,
      preview: hasPreviews,
      mine: mine.length > 0,
    },
    active,
    /** The list is narrowed, so "nothing here" is the visitor's to undo. */
    filtering: browseTools && (query.trim() !== "" || active.length > 0),
    clearAll,
  };
}

export type Catalogue = ReturnType<typeof useCatalogue>;
