"use client";

import {
  Award,
  BadgeCheck,
  Download,
  FileText,
  HelpCircle,
  Smartphone,
  Video,
  type LucideIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLearn } from "@/components/learn/context";
import { useFormatDuration } from "@/components/learn/course-bits";
import { learnError } from "@/components/learn/learn-errors";
import { useBottomBarInset, useRequestCodeHref } from "@/components/learn/site-chrome";
import {
  courseAction,
  offersCode,
  orderToContinue,
  salesBlocks,
  useBuyHint,
  type CourseAction,
} from "@/components/learn/storefront";
import {
  LearnApiError,
  learnCatalog,
  learnCourse,
  learnEnrollFree,
  learnOrders,
  type LearnCourseCard,
  type LearnCourseDetail,
  type LearnLesson,
  type LearnOrder,
  type LearnSection,
} from "@/lib/learn-api";
import { courseStats, formatMonthYear, lessonsOf } from "@/lib/learn-format";

/**
 * A course's sales page (docs/lms/09), for both looks: what loads, which ONE action this visitor has
 * right now, and what each button does.
 */
export function useCoursePage(slug: string) {
  const t = useTranslations("learn");
  const locale = useLocale();
  const { academy, site, learner, isEnrolled, openRedeem, requireAuth, refresh } = useLearn();
  const router = useRouter();

  const [data, setData] = useState<LearnCourseDetail | null>(null);
  /** `missing`: there is no such course. `failed`: it could not be loaded, and may be there. */
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null);
  const [others, setOthers] = useState<LearnCourseCard[]>([]);
  const [preview, setPreview] = useState<LearnLesson | null>(null);
  const [joining, setJoining] = useState(false);
  const [joinError, setJoinError] = useState<string | null>(null);
  /** This buyer's unfinished order for THIS course, if they have one (docs/lms/10 §3). */
  const [order, setOrder] = useState<LearnOrder | null>(null);
  // The floating card is the primary CTA; once it scrolls away the bottom bar takes over.
  const cardRef = useRef<HTMLDivElement>(null);
  const [cardVisible, setCardVisible] = useState(true);

  const load = useCallback(() => {
    setData(null);
    setProblem(null);
    learnCourse(academy, slug)
      .then(setData)
      .catch((e: unknown) =>
        setProblem(e instanceof LearnApiError && e.status === 404 ? "missing" : "failed"),
      );
    learnCatalog(academy)
      .then((r) => setOthers(r.courses.filter((c) => c.slug !== slug).slice(0, 3)))
      .catch(() => setOthers([]));
  }, [academy, slug]);

  useEffect(load, [load]);

  // A signed-in visitor may be part-way through buying this course already. Showing them "Buy this
  // course" again would start a second order for something they have already transferred money for,
  // so the card has to know. Anonymous visitors skip the request entirely.
  useEffect(() => {
    if (!learner) {
      setOrder(null);
      return;
    }
    let live = true;
    learnOrders(academy)
      .then((r) => {
        if (!live) return;
        setOrder(orderToContinue(r.orders, slug));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [academy, slug, learner]);

  useEffect(() => {
    const node = cardRef.current;
    if (!node || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => setCardVisible(entries[0]?.isIntersecting ?? true),
      { rootMargin: "-80px 0px 0px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [data]);

  // Named in the sign-in dialog, so the detour explains itself and the visitor knows they will end
  // up back on this course rather than on a generic library page.
  const intent = data ? t("auth.continueTo", { course: data.course.title }) : undefined;

  /**
   * Free course = no code, no paywall: sign in (if needed) and the enrollment is created on the
   * spot. `refresh` re-reads /me, so the card flips to "Continue" without a reload.
   */
  const joinFree = () =>
    requireAuth(async () => {
      setJoinError(null);
      setJoining(true);
      try {
        await learnEnrollFree(academy, slug);
        await refresh();
      } catch (e) {
        setJoinError(learnError(e, t, t("course.enrollFailed")));
      } finally {
        setJoining(false);
      }
    }, intent);

  /**
   * Buy (docs/lms/10 §3). Sign-in comes FIRST — you buy as somebody, and an anonymous visitor
   * landing on a checkout only to be bounced to a login is the worst version of this flow.
   */
  const buy = () => requireAuth(() => router.push(`/learn/${academy}/checkout/${slug}`), intent);

  const sections = useMemo(() => data?.sections ?? [], [data]);
  const stats = useMemo(() => courseStats(sections), [sections]);
  const previews = useMemo(() => lessonsOf(sections).filter((l) => l.is_preview), [sections]);
  // While the bottom purchase bar is up, the floating WhatsApp button lifts clear of it.
  useBottomBarInset(!cardVisible && data !== null);

  const course = data?.course ?? null;
  const enrolled = course !== null && isEnrolled(course.id);

  return {
    academy,
    slug,
    course,
    sections,
    problem,
    retry: load,
    others,
    stats,
    previews,
    preview,
    setPreview,
    cardRef,
    cardVisible,
    enrolled,
    order,
    // ONE decision, read by both the enrol card and the bottom bar, so the page can never
    // offer "Buy" in one place and "Redeem a code" in the other.
    action: course === null ? ("unavailable" as const) : courseAction(course, enrolled, order),
    joining,
    joinError,
    joinFree,
    buy,
    redeem: openRedeem,
    blocks: course === null ? [] : salesBlocks(course),
    instructors: site.instructors.show ? site.instructors.items.slice(0, 3) : [],
    updated:
      course === null ? null : formatMonthYear(course.updated_at ?? course.published_at, locale),
  };
}

export type CoursePage = ReturnType<typeof useCoursePage>;

/** Where the one action goes when it is a place rather than something that happens here. */
export function courseActionHref(
  academy: string,
  slug: string,
  action: CourseAction,
  order: LearnOrder | null,
): string | null {
  if (action === "continue") return `/learn/${academy}/watch/${slug}`;
  if (action === "pay" || action === "review" || action === "fix") {
    return `/learn/${academy}/orders/${order?.order_number ?? ""}`;
  }
  return null;
}

/** Everything around the one action: the other doors that are really open, and the line under it. */
export function useCourseOffer(
  course: LearnCourseDetail["course"],
  action: CourseAction,
): {
  /** "I have a code", beside another way in. */
  offersCode: boolean;
  /** Where to ask for a code: only when a code is the way in. */
  requestCodeHref: string | null;
  booking: { title: string; href: string } | null;
  /** No door at all: the sentence that says so. */
  closed: string | null;
  hint: string | null;
  /** Money changes hands here, so what happens if it is not for them belongs beside the price. */
  policies: boolean;
} {
  const t = useTranslations("learn");
  const { academy, commerce, lapsed } = useLearn();
  const requestCodeHref = useRequestCodeHref(course.title);
  // Names only the ways to pay this academy really has live (the API sends their types, never the
  // accounts) — storefront.tsx.
  const buyHint = useBuyHint()(course);
  // "Book this course" (docs/lms/13): the client's first form that asks which course, with this one
  // already picked. Under the client's own name for it, and never for someone already enrolled.
  const form = action === "continue" ? undefined : commerce.bookings?.find((b) => b.ask_course);

  return {
    // A lapsed site takes no code, even beside an order the learner still has open.
    offersCode: !lapsed && offersCode(course, action),
    // With no checkout, a visitor holding no code needs a way to ask for one, and the answer
    // is a person — WhatsApp, else the contact page.
    requestCodeHref: action === "redeem" ? requestCodeHref : null,
    booking: form
      ? {
          title: form.title,
          href: `/learn/${academy}/book/${form.slug}?course=${encodeURIComponent(course.slug)}`,
        }
      : null,
    closed:
      action === "unavailable" && !form
        ? t(lapsed ? "errors.siteLapsed" : "course.notForSale")
        : null,
    hint:
      action === "buy"
        ? buyHint
        : action === "redeem"
          ? t("redeem.hint")
          : action === "pay"
            ? t("course.orderAwaitingHint")
            : action === "review"
              ? t("course.orderReviewHint")
              : action === "fix"
                ? t("course.orderRejectedHint")
                : null,
    policies: action === "buy" || action === "pay" || action === "review" || action === "fix",
  };
}

/** "This course includes" — every line derived from what the course actually contains. */
export function useCourseIncludes(sections: LearnSection[], certificate = true): { icon: LucideIcon; label: string }[] {
  const t = useTranslations("learn");
  const duration = useFormatDuration();
  const stats = courseStats(sections);

  return [
    ...(stats.videos > 0
      ? [
          {
            icon: Video,
            label:
              stats.duration > 0
                ? `${duration(stats.duration)} ${t("course.includesVideo")}`
                : t("course.includesVideoCount", { count: stats.videos }),
          },
        ]
      : []),
    ...(stats.readings > 0
      ? [{ icon: FileText, label: t("course.includesReadings", { count: stats.readings }) }]
      : []),
    ...(stats.downloads > 0
      ? [{ icon: Download, label: t("course.includesDownloads", { count: stats.downloads }) }]
      : []),
    ...(stats.quizzes > 0
      ? [{ icon: HelpCircle, label: t("course.includesQuizzes", { count: stats.quizzes }) }]
      : []),
    // How long access lasts is what the site's terms say, not a promise this page can make.
    { icon: BadgeCheck, label: t("course.includesAccess") },
    { icon: Smartphone, label: t("course.includesDevices") },
    ...(certificate ? [{ icon: Award, label: t("course.certificateIncluded") }] : []),
  ];
}

/** Copies this page's address. `copied` is true for the two seconds the button says so. */
export function useShareLink(): { copied: boolean; share: () => Promise<void> } {
  const [copied, setCopied] = useState(false);
  const share = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked (insecure origin / permissions) — the URL bar still works */
    }
  };
  return { copied, share };
}
