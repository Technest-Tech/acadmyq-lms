"use client";

import { useTranslations } from "next-intl";
import { PostGrid } from "@/components/learn/blog-bits";
import { useLearn } from "@/components/learn/context";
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

/**
 * The landing page in the new look: the same blocks in the same order as the classic one, which is
 * the order the site builder lists them in. What each has to show: ../use-site-home.ts and
 * ../site-copy.ts.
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
      <LearnHero
        cta={home.cta}
        courses={home.featured}
        pending={home.courses === null && !home.failed}
        onRedeem={openRedeem}
      />

      <LearnStats />

      <LearnSection id="courses">
        <LearnHeading
          title={t("catalog.title")}
          // "Browse and choose" is said to a visitor who has something to choose between.
          hint={
            home.empty || home.failed
              ? undefined
              : home.only !== null
                ? t("catalog.subtitleOne")
                : t("catalog.subtitle")
          }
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
          <LearnCourseGrid courses={home.featured} />
        )}
      </LearnSection>

      {home.free.length > 0 && (
        <LearnSection ground="tint">
          <LearnHeading title={t("home.free.title")} hint={t("home.free.subtitle")} />
          <LearnCourseGrid courses={home.free} />
        </LearnSection>
      )}

      {home.popular.length > 0 && (
        <LearnSection>
          <LearnHeading title={t("home.popular.title")} hint={t("home.popular.subtitle")} />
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
        <LearnSection ground="sunken">
          <LearnHeading
            title={t("blog.homeTitle")}
            hint={t("blog.homeSubtitle")}
            action={<LearnMoreLink href={`${base}/blog`}>{t("blog.viewAll")}</LearnMoreLink>}
          />
          <PostGrid posts={latestPosts} />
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
