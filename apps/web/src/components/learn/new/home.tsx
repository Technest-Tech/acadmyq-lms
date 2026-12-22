"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { useLearn } from "@/components/learn/context";
import { LearnPostGrid } from "@/components/learn/new/blog";
import {
  LearnCourseGrid,
  LearnCourseSkeletons,
  LearnCourseSpotlight,
} from "@/components/learn/new/course-card";
import {
  LearnAbout,
  LearnBooking,
  LearnClosingCta,
  LearnFaq,
  LearnFeatures,
  LearnHero,
  LearnInstructors,
  LearnStats,
  LearnSteps,
  LearnTestimonials,
} from "@/components/learn/new/sections";
import {
  LearnButton,
  LearnEmpty,
  LearnFailed,
  LearnHeading,
  LearnMoreLink,
  LearnSection,
} from "@/components/learn/new/ui";
import { useSiteHome } from "@/components/learn/use-site-home";
import type { LearnCourseCard, LearnPostCard } from "@/lib/learn-api";
import { cn } from "@/lib/utils";

/**
 * The landing page in the new look: a photograph and a headline, then the courses, then whatever the
 * trainer has written about themselves, in the order the site builder lists it. A block nobody has
 * written stays off the page (sections.tsx). The rules: ../use-site-home.ts and ../site-copy.ts.
 */
export function LearnHome({
  initialCourses,
  latestPosts,
}: {
  initialCourses: LearnCourseCard[] | null;
  latestPosts: LearnPostCard[];
}) {
  const t = useTranslations("learn");
  const { academy, site, commerce, openRedeem } = useLearn();
  const home = useSiteHome(initialCourses);
  const base = `/learn/${academy}`;

  return (
    <>
      <LearnHero cta={home.cta} onRedeem={openRedeem} />

      <LearnStats />

      <LearnSection id="courses">
        <LearnHeading
          title={t("catalog.title")}
          action={
            home.hasMore ? (
              <LearnMoreLink href={`${base}/courses`}>{t("catalog.viewAll")}</LearnMoreLink>
            ) : undefined
          }
        />
        {home.failed ? (
          <LearnFailed onRetry={home.retry} />
        ) : home.courses === null ? (
          <LearnCourseSkeletons />
        ) : home.empty ? (
          <LearnEmpty title={t("catalog.emptyTitle")} hint={t("catalog.emptyHint")}>
            {/* Nothing to open yet, so the one useful door is the person behind the site. */}
            {site.pages.contact && (
              <LearnButton kind="outline" size="md" href={`${base}/contact`}>
                {t("nav.contact")}
              </LearnButton>
            )}
          </LearnEmpty>
        ) : home.only !== null ? (
          <LearnCourseSpotlight course={home.only} />
        ) : (
          <Courses all={home.courses} featured={home.featured} />
        )}
      </LearnSection>

      {home.free.length > 0 && (
        <LearnSection ground="sunken">
          <LearnHeading title={t("home.free.title")} />
          <LearnCourseGrid courses={home.free} />
        </LearnSection>
      )}

      {home.popular.length > 0 && (
        <LearnSection>
          <LearnHeading title={t("home.popular.title")} />
          <LearnCourseGrid courses={home.popular} />
        </LearnSection>
      )}

      <LearnBooking />
      <LearnFeatures />
      <LearnSteps />
      {site.pages.about && <LearnAbout />}
      <LearnInstructors />
      <LearnTestimonials />

      {latestPosts.length > 0 && (
        <LearnSection>
          <LearnHeading
            title={t("blog.homeTitle")}
            action={<LearnMoreLink href={`${base}/blog`}>{t("blog.viewAll")}</LearnMoreLink>}
          />
          <LearnPostGrid posts={latestPosts} />
        </LearnSection>
      )}

      <LearnFaq
        limit={5}
        action={
          site.pages.faq ? (
            <LearnMoreLink href={`${base}/faq`}>{t("faq.viewAll")}</LearnMoreLink>
          ) : undefined
        }
      />

      <LearnClosingCta onPrimary={commerce.codes ? openRedeem : undefined} />
    </>
  );
}

/**
 * The newest courses, and one press to see a single subject where the trainer teaches several. The
 * subjects are the trainer's own categories; with one, or with a handful of courses, there is
 * nothing to sort.
 */
function Courses({ all, featured }: { all: LearnCourseCard[]; featured: LearnCourseCard[] }) {
  const t = useTranslations("learn");
  const [subject, setSubject] = useState<string | null>(null);
  const subjects = [...new Set(all.map((course) => course.category?.trim() ?? ""))].filter(Boolean);

  if (all.length < 4 || subjects.length < 2) return <LearnCourseGrid courses={featured} />;

  const shown =
    subject === null
      ? featured
      : all.filter((course) => course.category?.trim() === subject).slice(0, 6);

  return (
    <>
      <div
        role="group"
        aria-label={t("catalog.categoryLabel")}
        className="mb-6 flex flex-wrap gap-2"
      >
        {[null, ...subjects].map((value) => (
          <button
            key={value ?? ""}
            type="button"
            aria-pressed={subject === value}
            onClick={() => setSubject(value)}
            className={cn(
              "learn-focus learn-press rounded-learn-control min-h-10 border px-4 py-1.5 text-[0.9375rem] font-semibold",
              subject === value
                ? "bg-learn-ink border-learn-ink text-white"
                : "border-learn-rule-strong hover:border-learn-ink",
            )}
          >
            <span dir="auto">{value ?? t("catalog.categoryAny")}</span>
          </button>
        ))}
      </div>
      <LearnCourseGrid courses={shown} />
    </>
  );
}
