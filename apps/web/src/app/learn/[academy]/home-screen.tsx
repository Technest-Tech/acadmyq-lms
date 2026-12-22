"use client";

import { ArrowRight, Ticket } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { PostGrid } from "@/components/learn/blog-bits";
import { BookingBand } from "@/components/learn/booking-band";
import { useLearn, useLearnLook } from "@/components/learn/context";
import { CourseGrid, CourseGridSkeleton } from "@/components/learn/course-card";
import {
  AboutSplit,
  Container,
  CtaBand,
  CtaButton,
  FaqAccordion,
  FeatureGrid,
  Hero,
  InstructorGrid,
  Section,
  SectionHeading,
  StatsBand,
  StepsRail,
  TestimonialGrid,
} from "@/components/learn/sections";
import { LearnHome } from "@/components/learn/new/home";
import { useSiteHome } from "@/components/learn/use-site-home";
import type { LearnCourseCard, LearnPostCard } from "@/lib/learn-api";

/**
 * The academy's landing page (docs/lms/09) — the same section order for every LMS client: what they
 * teach, proof, the courses themselves, why here, how access works, who teaches, what students say,
 * the usual questions, and one closing ask. A client fills in as much as they want; sections with
 * nothing to show remove themselves.
 *
 * The catalogue arrives as a prop: `page.tsx` loads it on the server so the hero's preview card and
 * the course grid are already right on the first frame. The browser fetch below is the fallback for
 * the one case the server could not cover — the API was unreachable when the page was rendered.
 *
 * Which courses and which hero buttons it shows is `useSiteHome`; this file is the classic drawing,
 * components/learn/new/home.tsx the course platform's.
 */
export function SiteHome({
  /** What the server already loaded; null only when that fetch failed. */
  initialCourses,
  /** The newest three blog posts (docs/lms/12) — the strip hides itself when there are none. */
  latestPosts = [],
}: {
  initialCourses: LearnCourseCard[] | null;
  latestPosts?: LearnPostCard[];
}) {
  return useLearnLook() === "new" ? (
    <LearnHome initialCourses={initialCourses} latestPosts={latestPosts} />
  ) : (
    <ClassicHome initialCourses={initialCourses} latestPosts={latestPosts} />
  );
}

function ClassicHome({
  initialCourses,
  latestPosts,
}: {
  initialCourses: LearnCourseCard[] | null;
  latestPosts: LearnPostCard[];
}) {
  const t = useTranslations("learn");
  const { academy, site, commerce, openRedeem } = useLearn();
  const { courses, failed, empty, only, featured, hasMore, free, popular, cta } =
    useSiteHome(initialCourses);

  return (
    <>
      <Hero
        course={featured[0] ?? null}
        pending={courses === null && !failed}
        actions={
          <>
            {cta.primary.href === null ? (
              <CtaButton onClick={openRedeem}>
                <Ticket className="size-4" aria-hidden />
                {cta.primary.label}
              </CtaButton>
            ) : (
              <CtaButton href={cta.primary.href}>
                {cta.primary.label}
                <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
              </CtaButton>
            )}
            {cta.secondary && (
              <CtaButton variant="onDark" href={cta.secondary.href}>
                {cta.secondary.label}
              </CtaButton>
            )}
          </>
        }
        footnote={
          // The access code, demoted to a sentence. On a code-only site `useHeroCta` promotes it
          // back to the primary button instead — the copy follows the business, not the other way.
          cta.codeLink ? (
            <button
              type="button"
              onClick={openRedeem}
              className="inline-flex items-center gap-1.5 font-semibold underline decoration-current/40 underline-offset-4 transition-opacity hover:opacity-80 focus-visible:ring-2 focus-visible:ring-current focus-visible:outline-none"
            >
              <Ticket className="size-4" aria-hidden />
              {t("hero.haveCode")}
            </button>
          ) : null
        }
      />

      <StatsBand />

      <Section id="courses">
        <SectionHeading
          eyebrow={t("catalog.eyebrow")}
          title={t("catalog.title")}
          // "Browse and choose" is said to a visitor who has something to choose between.
          subtitle={
            empty
              ? undefined
              : only !== null
                ? t("catalog.subtitleOne")
                : t("catalog.subtitle")
          }
        />

        {failed ? (
          <p className="text-muted-foreground py-10 text-center text-sm">
            {t("errors.generic")}
          </p>
        ) : courses === null ? (
          <CourseGridSkeleton count={3} />
        ) : featured.length === 0 ? (
          <div className="rounded-2xl border border-dashed px-6 py-16 text-center">
            <p className="font-semibold">{t("catalog.emptyTitle")}</p>
            <p className="text-muted-foreground mx-auto mt-1.5 max-w-sm text-sm">
              {t("catalog.emptyHint")}
            </p>
            {/* Nothing to open yet, so the one useful door is the person behind the site. */}
            {site.pages.contact && (
              <CtaButton
                variant="outline"
                size="md"
                className="mt-6"
                href={`/learn/${academy}/contact`}
              >
                {t("nav.contact")}
              </CtaButton>
            )}
          </div>
        ) : (
          <>
            <CourseGrid courses={featured} />
            {hasMore && (
              <div className="mt-10 text-center">
                <CtaButton
                  variant="outline"
                  href={`/learn/${academy}/courses`}
                >
                  {t("catalog.viewAll")}
                  <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
                </CtaButton>
              </div>
            )}
          </>
        )}
      </Section>

      {free.length > 0 && (
        <Section tone="tint" divider>
          <SectionHeading
            title={t("home.free.title")}
            subtitle={t("home.free.subtitle")}
          />
          <CourseGrid courses={free} />
        </Section>
      )}

      {popular.length > 0 && (
        <Section tone="muted" divider>
          <SectionHeading
            title={t("home.popular.title")}
            subtitle={t("home.popular.subtitle")}
          />
          <CourseGrid courses={popular} />
        </Section>
      )}

      {/* The client's booking forms (docs/lms/13) right after what they sell: "book a consultation"
          is the next thing a visitor who has just seen the catalogue is ready to do. */}
      <BookingBand tone="tint" divider />

      {/* Each section carries its own background tone so the page has a visual rhythm rather than
          one flat surface, and a divider badge straddles each boundary. Sections that render
          nothing (no instructors, no reviews) take their divider with them — no orphan splitters. */}
      <FeatureGrid tone={free.length > 0 || popular.length > 0 ? "plain" : "muted"} divider />
      <StepsRail tone="tint" divider />
      {site.pages.about && <AboutSplit tone="pattern" divider />}
      <InstructorGrid tone="muted" divider />
      <TestimonialGrid tone="tint" divider />

      {latestPosts.length > 0 && (
        <Section tone="muted" divider>
          <SectionHeading
            eyebrow={t("blog.eyebrow")}
            title={t("blog.homeTitle")}
            subtitle={t("blog.homeSubtitle")}
          />
          <PostGrid posts={latestPosts} />
          <div className="mt-10 text-center">
            <CtaButton variant="outline" href={`/learn/${academy}/blog`}>
              {t("blog.viewAll")}
              <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
            </CtaButton>
          </div>
        </Section>
      )}
      <FaqAccordion limit={5} tone="plain" divider />

      {site.pages.faq && site.faq.show && (
        <Container className="-mt-6 text-center sm:-mt-8">
          <Link
            href={`/learn/${academy}/faq`}
            className="text-primary inline-flex items-center gap-1.5 rounded text-sm font-semibold hover:underline focus-visible:ring-2 focus-visible:outline-none"
          >
            {t("faq.viewAll")}
            <ArrowRight className="size-4 rtl:rotate-180" aria-hidden />
          </Link>
        </Container>
      )}

      {/* The site's single closing ask — the footer no longer repeats it (site-chrome.tsx). */}
      <CtaBand onPrimary={commerce.codes ? openRedeem : undefined} />
    </>
  );
}
