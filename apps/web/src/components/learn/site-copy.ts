"use client";

import {
  Award,
  Book,
  Check,
  Clock,
  Download,
  Headphones,
  Infinity as InfinityIcon,
  Shield,
  Smartphone,
  Sparkles,
  Users,
  Video,
  type LucideIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useGivesCertificates, useLearn } from "@/components/learn/context";
import { useClosingCtaLabel, useDefaultFaq } from "@/components/learn/storefront";

/**
 * What each block of the public site says, whichever look draws it (docs/lms/09): the trainer's own
 * words where they wrote some, the template's translated ones where they did not, and `null` when the
 * block has nothing to show or is switched off. `null` means "draw nothing at all": no heading over
 * an empty space.
 *
 * Both drawings read these, so a block a trainer switches off goes from both, and a rule about what
 * a block may say (no invented teachers, no invented reviews, no counters that undersell a young
 * site) is written once.
 */

const ICONS: Record<string, LucideIcon> = {
  sparkles: Sparkles,
  video: Video,
  award: Award,
  clock: Clock,
  infinity: InfinityIcon,
  smartphone: Smartphone,
  users: Users,
  shield: Shield,
  book: Book,
  headphones: Headphones,
  download: Download,
  check: Check,
};

export function iconFor(name: string | undefined): LucideIcon {
  return ICONS[name ?? ""] ?? Sparkles;
}

/** The hero's words. The picture and the buttons are the page's to decide. */
export function useHeroCopy(): {
  eyebrow: string;
  title: string;
  subtitle: string;
  badges: string[];
} {
  const t = useTranslations("learn");
  const { site, siteName } = useLearn();
  const certificates = useGivesCertificates();
  const { hero } = site;
  const [pace, ...rest] = t.raw("defaults.badges") as string[];
  const ready = [pace, certificates ? t("defaults.certificateBadge") : null, ...rest];
  return {
    eyebrow: hero.eyebrow || t("hero.eyebrow"),
    title: hero.title || t("hero.title", { name: siteName }),
    subtitle: hero.subtitle || t("hero.subtitle"),
    badges: hero.badges.length > 0 ? hero.badges : ready.filter((badge): badge is string => Boolean(badge)),
  };
}

/**
 * ONLY the client's own numbers. There used to be a fallback to the live catalogue counters
 * (courses / lessons / learners / certificates), but a young academy then advertised "1 learner"
 * in 3xl type — the band undersold exactly the sites that could least afford it. A client who
 * wants numbers here writes ones worth showing ("15 years teaching") in the site editor.
 */
export function useStatsCopy(): { value: string; label: string }[] | null {
  const { site } = useLearn();
  return site.stats.show && site.stats.items.length > 0 ? site.stats.items : null;
}

export function useFeaturesCopy(): {
  heading: string;
  subheading: string;
  items: { icon: string; title: string; body: string }[];
} | null {
  const t = useTranslations("learn");
  const { site } = useLearn();
  const certificates = useGivesCertificates();
  if (!site.features.show) return null;

  const items =
    site.features.items.length > 0
      ? site.features.items
      : (t.raw("defaults.features.items") as { icon: string; title: string; body: string }[]).filter(
          (item) => certificates || item.icon !== "award",
        );
  if (items.length === 0) return null;

  return {
    heading: site.features.heading || t("defaults.features.heading"),
    subheading: site.features.subheading || t("defaults.features.subheading"),
    items,
  };
}

export function useStepsCopy(): {
  heading: string;
  items: { title: string; body: string }[];
} | null {
  const t = useTranslations("learn");
  const { site } = useLearn();
  const certificates = useGivesCertificates();
  if (!site.steps.show) return null;

  const ready = t.raw("defaults.steps.items") as { title: string; body: string }[];
  const items =
    site.steps.items.length > 0
      ? site.steps.items
      : certificates
        ? ready
        : [
            ...ready.slice(0, -1),
            { title: t("defaults.steps.lastWithoutCertificate.title"), body: t("defaults.steps.lastWithoutCertificate.body") },
          ];
  if (items.length === 0) return null;

  return { heading: site.steps.heading || t("defaults.steps.heading"), items };
}

/**
 * The trainer's story. `full` is the About PAGE's version: it adds their mission and approach, and
 * names the block "Our story" because their own heading is already that page's title.
 */
export function useAboutCopy(full: boolean): {
  heading: string;
  body: string;
  image: string;
  points: string[];
  extra: { heading: string; body: string }[];
} | null {
  const t = useTranslations("learn");
  const { site, siteName } = useLearn();
  if (!site.about.show) return null;

  return {
    heading: full
      ? t("about.storyHeading")
      : site.about.heading || t("defaults.about.heading", { name: siteName }),
    body: site.about.body || t("defaults.about.body", { name: siteName }),
    image: site.about.image_url,
    points: site.about.points,
    // Blank blocks are hidden rather than filled with generic filler — an About page padded out with
    // copy nobody wrote is exactly the "generic LMS demo" smell this template exists to avoid.
    extra: full
      ? (
          [
            ["missionHeading", site.about.mission],
            ["approachHeading", site.about.approach],
          ] as const
        )
          .filter(([, value]) => (value ?? "").trim() !== "")
          .map(([key, value]) => ({ heading: t(`about.${key}`), body: value ?? "" }))
      : [],
  };
}

/** Null when the client listed no one — a site never invents teachers. */
export function useInstructorsCopy() {
  const t = useTranslations("learn");
  const { site } = useLearn();
  if (!site.instructors.show || site.instructors.items.length === 0) return null;
  return {
    heading: site.instructors.heading || t("defaults.instructors.heading"),
    items: site.instructors.items,
  };
}

/** Null when empty — fabricated reviews are not a default. */
export function useTestimonialsCopy() {
  const t = useTranslations("learn");
  const { site } = useLearn();
  if (!site.testimonials.show || site.testimonials.items.length === 0) return null;
  return {
    heading: site.testimonials.heading || t("defaults.testimonials.heading"),
    items: site.testimonials.items,
  };
}

/**
 * The questions. The starter set is assembled from what this site actually offers — it never
 * explains a checkout that is switched off, or leads with access codes on a site that sells online
 * (docs/lms/09 §8).
 */
export function useFaqCopy(
  limit?: number,
): { heading: string; items: { q: string; a: string }[] } | null {
  const t = useTranslations("learn");
  const { site } = useLearn();
  const fallback = useDefaultFaq();
  if (!site.faq.show) return null;

  const all = site.faq.items.length > 0 ? site.faq.items : fallback;
  const items = limit ? all.slice(0, limit) : all;
  if (items.length === 0) return null;

  return { heading: site.faq.heading || t("defaults.faq.heading"), items };
}

/**
 * The site's ONE closing ask. Where its button goes when the client wrote no link: the catalogue on
 * a site that sells or gives something away (`href`), and the redeem dialog on a code-only site
 * (`href: null`).
 */
export function useClosingCta(): {
  title: string;
  subtitle: string;
  label: string;
  href: string | null;
} | null {
  const t = useTranslations("learn");
  const { academy, site, siteName, commerce } = useLearn();
  const defaultLabel = useClosingCtaLabel();
  if (!site.cta.show) return null;

  const codeOnly = commerce.codes && !commerce.checkout && !commerce.free;
  return {
    title: site.cta.title || t("defaults.cta.title", { name: siteName }),
    subtitle: site.cta.subtitle || t("defaults.cta.subtitle"),
    label: site.cta.button_label || defaultLabel,
    href: site.cta.button_href || (codeOnly ? null : `/learn/${academy}/courses`),
  };
}
