"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useLearn } from "@/components/learn/context";
import { useHeroCta } from "@/components/learn/storefront";
import { learnCatalog, type LearnCourseCard } from "@/lib/learn-api";

/** The hero's buttons, decided. Both looks draw exactly these. */
export interface SiteHomeCta {
  /** `href: null` = it opens the "use a code" window. */
  primary: { label: string; href: string | null };
  secondary: { kind: "free" | "contact" | "booking"; label: string; href: string } | null;
  /** Offer the code as a quiet link: it is a side door here, not the headline. */
  codeLink: boolean;
}

/**
 * What the landing page has to show (docs/lms/09), for both looks: the courses, which of them earn
 * a band of their own, and where the hero's buttons go.
 *
 * The course COLLECTIONS (free / popular) are built from real rows only, and each only appears when
 * it says something the main grid didn't. A "most popular" rail on a catalogue of four courses is
 * just the same four courses in a different order — and a popularity claim nobody has earned yet.
 */
export function useSiteHome(
  /** What the server already loaded; null only when that fetch failed. */
  initialCourses: LearnCourseCard[] | null,
) {
  const t = useTranslations("learn");
  const { academy, site } = useLearn();
  const cta = useHeroCta();
  const [courses, setCourses] = useState<LearnCourseCard[] | null>(initialCourses);
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => {
    setFailed(false);
    learnCatalog(academy)
      .then((r) => setCourses(r.courses))
      .catch(() => setFailed(true));
  }, [academy]);

  useEffect(() => {
    if (initialCourses === null) load();
  }, [initialCourses, load]);

  const all = useMemo(() => courses ?? [], [courses]);
  const featured = all.slice(0, 6);
  const hasMore = all.length > featured.length;

  // Both extra rails are only worth their vertical space once the main grid is truncated —
  // otherwise they re-print courses the visitor can already see.
  const free = hasMore ? all.filter((c) => c.is_free).slice(0, 3) : [];
  const popular = useMemo(() => {
    if (!hasMore) return [];
    const enrolled = all.filter((c) => (c.learner_count ?? 0) > 0);
    // Three real enrolments-carrying courses is the floor for calling anything "most popular".
    return enrolled.length < 3
      ? []
      : [...enrolled].sort((a, b) => (b.learner_count ?? 0) - (a.learner_count ?? 0)).slice(0, 3);
  }, [all, hasMore]);

  // A site with one course has no catalogue to browse: the button that would lead to a list of one
  // opens the course itself. Only the default "browse" button is re-pointed. One the client aimed
  // at their code, their booking form or their contact page stays where they aimed it, and their
  // own words for the button stay on it.
  const only = all.length === 1 ? (all[0] ?? null) : null;
  const catalogueHref = `/learn/${academy}/courses`;
  const onlyHref =
    only !== null && cta.primaryAction === null && cta.primaryHref === catalogueHref
      ? `/learn/${academy}/c/${only.slug}`
      : null;
  const redeem = cta.primaryAction === "redeem";
  const primaryHref = redeem ? null : (onlyHref ?? cta.primaryHref ?? catalogueHref);

  const heroCta: SiteHomeCta = {
    primary: {
      href: primaryHref,
      label:
        onlyHref !== null ? site.hero.cta_label?.trim() || t("catalog.view") : cta.primaryLabel,
    },
    // Two buttons side by side never open the same page (the one course is also the free one). A
    // first button that opens the code window goes to no page, so it never cancels the second.
    secondary: cta.secondary && cta.secondary.href !== primaryHref ? cta.secondary : null,
    codeLink: cta.codeLink && !redeem,
  };

  return {
    /** null = not known yet. */
    courses,
    failed,
    retry: load,
    empty: courses !== null && all.length === 0,
    only,
    featured,
    hasMore,
    free,
    popular,
    cta: heroCta,
  };
}
