"use client";

import { ArrowUpRight, CalendarCheck2, Check, Play, Plus, Star, Ticket } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";
import { useLearn } from "@/components/learn/context";
import {
  CourseCover,
  HeroDrawing,
  HeroWave,
  LearnAvatar,
  LearnImage,
  PortraitArt,
} from "@/components/learn/new/art";
import { headlineSize, splitHeadline } from "@/components/learn/new/headline";
import { LearnButton, LearnContainer, LearnHeading, LearnSection } from "@/components/learn/new/ui";
import {
  iconFor,
  useAboutCopy,
  useClosingCta,
  useFaqCopy,
  useFeaturesCopy,
  useHeroCopy,
  useInstructorsCopy,
  useStatsCopy,
  useStepsCopy,
  useTestimonialsCopy,
} from "@/components/learn/site-copy";
import { splitExpertise } from "@/components/learn/storefront";
import type { SiteHomeCta } from "@/components/learn/use-site-home";
import type { LearnCourseCard } from "@/lib/learn-api";
import { formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";

/**
 * The blocks of the public site, in the new look. Each keeps the element id the site builder
 * scrolls to (`site-hero`, `site-faq`…), and renders nothing when the trainer switched it off or
 * has nothing to put in it: what a block says is decided in ../site-copy.ts, never here.
 */

// ── hero ──────────────────────────────────────────────────────────────────────

const HEADLINE = {
  short: "text-[2.5rem] sm:text-[3.25rem] xl:text-[4rem]",
  medium: "text-[2.125rem] sm:text-[2.75rem] xl:text-[3.25rem]",
  long: "text-[1.75rem] sm:text-[2.125rem] xl:text-[2.5rem]",
} as const;

/**
 * The site's opening: the trainer's headline in two tones on a pale band of their colour, one
 * strong button, and a picture on the end side.
 *
 * The three styles a trainer can pick in the builder:
 *  - `gradient`  the tinted band (the default);
 *  - `plain`     the same on white;
 *  - `image`     their photo across the whole band, darkened so the words read. Picked with no
 *                photo uploaded, it is the tinted band: there is nothing to show yet.
 *
 * The picture, in order: their hero photo; two of their courses; a drawing. Never a stock photo.
 */
export function LearnHero({
  cta,
  courses,
  pending = false,
  onRedeem,
}: {
  cta: SiteHomeCta;
  /** The published courses, newest first. */
  courses: LearnCourseCard[];
  /** They have not arrived yet: show the band without claiming there are none. */
  pending?: boolean;
  onRedeem: () => void;
}) {
  const t = useTranslations("learn");
  const { site } = useLearn();
  const { title, subtitle, badges } = useHeroCopy();
  const { lead, accent } = splitHeadline(title);
  const size = headlineSize(title);
  const image = site.hero.image_url;
  const style =
    site.brand.hero_style === "image" && image === "" ? "gradient" : site.brand.hero_style;
  const onPhoto = style === "image";
  // The template's own "Learn online" says nothing here; a line the trainer wrote does.
  const eyebrow = site.hero.eyebrow;

  return (
    <section
      id="site-hero"
      className={cn(
        "relative isolate overflow-hidden",
        style === "gradient" && "bg-learn-tint",
        onPhoto && "learn-on-photo bg-learn-ink text-white",
      )}
    >
      {onPhoto && (
        <>
          <span className="absolute inset-0 -z-20">
            <LearnImage src={image} alt="" eager fallback={null} />
          </span>
          {/* 75% where the words are, at every width: a white photo still leaves white text at 9:1. */}
          <span
            aria-hidden
            className="absolute inset-0 -z-10 bg-black/75 lg:bg-transparent lg:from-black/85 lg:via-black/75 lg:to-black/25 ltr:lg:bg-gradient-to-r rtl:lg:bg-gradient-to-l"
          />
        </>
      )}

      <LearnContainer
        className={cn(
          "grid grid-cols-1 items-stretch lg:min-h-[35rem]",
          !onPhoto && "lg:grid-cols-[1.08fr_1fr] lg:gap-12",
        )}
      >
        <div
          className={cn(
            "flex min-w-0 flex-col justify-center py-12 sm:py-16",
            onPhoto && "max-w-2xl",
          )}
        >
          {eyebrow && (
            <p
              dir="auto"
              className={cn(
                "mb-3 font-bold",
                onPhoto ? "text-learn-accent-on-photo" : "text-learn-accent",
              )}
            >
              {eyebrow}
            </p>
          )}

          <h1
            dir="auto"
            className={cn("leading-[1.35] font-extrabold break-words text-balance", HEADLINE[size])}
          >
            {lead}
            {accent && (
              <>
                {" "}
                <span
                  className={cn(
                    onPhoto ? "text-learn-accent-on-photo" : "text-learn-accent",
                    size !== "long" && "sm:block",
                  )}
                >
                  {accent}
                </span>
              </>
            )}
          </h1>

          <p
            dir="auto"
            className={cn(
              "mt-4 max-w-xl text-[1.0625rem] leading-[1.9] text-pretty sm:text-lg sm:leading-[1.9]",
              onPhoto ? "text-white/90" : "text-learn-muted",
            )}
          >
            {subtitle}
          </p>

          <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
            {cta.primary.href === null ? (
              <LearnButton onClick={onRedeem} icon={Ticket}>
                {cta.primary.label}
              </LearnButton>
            ) : (
              <LearnButton href={cta.primary.href} arrow className="sm:px-8">
                {cta.primary.label}
              </LearnButton>
            )}
            {cta.secondary && (
              <LearnButton
                kind={onPhoto ? "onPhoto" : "outline"}
                href={cta.secondary.href}
                icon={cta.secondary.kind === "free" ? Play : undefined}
              >
                {cta.secondary.label}
              </LearnButton>
            )}
          </div>

          {/* The access code as a sentence, on a site where it is a side door. */}
          {cta.codeLink && (
            <button
              type="button"
              onClick={onRedeem}
              className={cn(
                "learn-focus mt-3 inline-flex min-h-10 items-center gap-2 self-start rounded text-[0.9375rem] font-bold underline decoration-1 underline-offset-[6px]",
                onPhoto ? "text-white" : "text-learn-ink hover:text-learn-accent",
              )}
            >
              <Ticket className="size-4" aria-hidden />
              {t("hero.haveCode")}
            </button>
          )}

          {badges.length > 0 && (
            <ul className="mt-6 flex flex-wrap gap-x-6 gap-y-2 text-[0.9375rem]">
              {badges.map((badge) => (
                <li key={badge} dir="auto" className="flex items-center gap-2">
                  <Check
                    className={cn("size-4 shrink-0", !onPhoto && "text-learn-accent")}
                    strokeWidth={3}
                    aria-hidden
                  />
                  {badge}
                </li>
              ))}
            </ul>
          )}
        </div>

        {!onPhoto && <HeroPicture image={image} courses={courses} pending={pending} />}
      </LearnContainer>
    </section>
  );
}

function HeroPicture({
  image,
  courses,
  pending,
}: {
  image: string;
  courses: LearnCourseCard[];
  pending: boolean;
}) {
  const [front, back] = courses;
  const drawing = (
    <>
      <HeroWave />
      {!pending && <HeroDrawing />}
    </>
  );

  if (image) {
    // On a phone the photo opens the page, above the headline, as in the approved design.
    return (
      <div className="relative order-first -mx-5 h-64 sm:-mx-8 sm:h-80 lg:order-none lg:mx-0 lg:h-auto">
        <LearnImage
          src={image}
          alt=""
          eager
          fallback={drawing}
          className="lg:top-12 lg:h-[calc(100%-3rem)] lg:rounded-t-[1.75rem]"
        />
      </div>
    );
  }

  // One course gets the whole next band to itself, so here it would be the same picture twice.
  if (!front || !back) return <div className="relative h-72 sm:h-96 lg:h-auto">{drawing}</div>;

  return (
    <div className="relative flex items-end justify-center pt-4 sm:pt-0 lg:items-center">
      <HeroWave />
      <div className="relative mb-10 w-[88%] max-w-md lg:mb-0">
        <span
          aria-hidden
          className="rounded-learn absolute inset-0 origin-bottom rotate-[7deg] overflow-hidden rtl:-rotate-[7deg]"
        >
          <CourseCover course={back} eager />
        </span>
        <HeroCourse course={front} />
      </div>
    </div>
  );
}

/** The newest course, as the picture in front. It opens that course. */
function HeroCourse({ course }: { course: LearnCourseCard }) {
  const t = useTranslations("learn");
  const { academy } = useLearn();

  return (
    <Link
      href={`/learn/${academy}/c/${course.slug}`}
      className="learn-focus bg-learn-ground text-learn-ink rounded-learn shadow-learn-pop group relative block overflow-hidden"
    >
      <span className="relative block aspect-[16/10] overflow-hidden">
        <CourseCover course={course} eager />
      </span>
      <span className="flex items-center justify-between gap-4 p-4 sm:p-5">
        <span className="min-w-0">
          <span
            dir="auto"
            className="font-learn group-hover:text-learn-accent line-clamp-2 leading-snug font-bold break-words transition-colors"
          >
            {course.title}
          </span>
          <span className="text-learn-muted mt-1 block text-sm">
            {t("catalog.lessons", { count: course.lesson_count })}
          </span>
        </span>
        <span className="bg-learn-brand text-learn-on-brand flex size-11 shrink-0 items-center justify-center rounded-full">
          <Play className="size-4 fill-current" aria-hidden />
        </span>
      </span>
    </Link>
  );
}

// ── the trainer's numbers ─────────────────────────────────────────────────────

export function LearnStats() {
  const items = useStatsCopy();
  if (items === null) return null;

  return (
    <div id="site-stats" className="border-learn-rule scroll-mt-20 border-b">
      <LearnContainer>
        <dl
          className={cn(
            "grid grid-cols-2 gap-x-6 gap-y-7 py-8 sm:py-10",
            items.length === 3 && "sm:grid-cols-3",
            items.length === 4 && "lg:grid-cols-4",
            items.length === 1 && "grid-cols-1",
          )}
        >
          {items.map((item) => (
            <div key={item.label} className="flex min-w-0 flex-col-reverse justify-end">
              <dt dir="auto" className="text-learn-muted mt-1 text-[0.9375rem] break-words">
                {item.label}
              </dt>
              <dd
                dir="auto"
                className="font-learn text-learn-accent text-[1.75rem] leading-[1.35] font-extrabold break-words sm:text-[2.25rem]"
              >
                {item.value}
              </dd>
            </div>
          ))}
        </dl>
      </LearnContainer>
    </div>
  );
}

// ── why here ──────────────────────────────────────────────────────────────────

export function LearnFeatures() {
  const copy = useFeaturesCopy();
  if (copy === null) return null;

  return (
    <LearnSection id="site-features" ground="sunken">
      <LearnHeading title={copy.heading} hint={copy.subheading} />
      <ul className="grid grid-cols-1 gap-x-10 gap-y-8 sm:grid-cols-2 lg:grid-cols-3 lg:gap-y-10">
        {copy.items.map((item) => {
          const Icon = iconFor(item.icon);
          return (
            <li key={item.title} className="flex gap-4">
              <Icon className="text-learn-accent mt-1 size-6 shrink-0" aria-hidden />
              <div className="min-w-0">
                <h3 dir="auto" className="text-lg leading-[1.6] font-bold break-words">
                  {item.title}
                </h3>
                <p dir="auto" className="text-learn-muted mt-1 leading-[1.85] break-words">
                  {item.body}
                </p>
              </div>
            </li>
          );
        })}
      </ul>
    </LearnSection>
  );
}

// ── how it works ──────────────────────────────────────────────────────────────

export function LearnSteps() {
  const locale = useLocale();
  const copy = useStepsCopy();
  if (copy === null) return null;

  return (
    <LearnSection id="site-steps">
      <LearnHeading title={copy.heading} />
      <ol className="grid grid-cols-1 gap-x-8 gap-y-8 md:grid-cols-3">
        {copy.items.map((item, i) => (
          <li key={item.title} className="border-learn-accent min-w-0 border-t-2 pt-5">
            <span
              aria-hidden
              className="font-learn text-learn-accent text-2xl font-extrabold tabular-nums"
            >
              {formatNumber(i + 1, locale)}
            </span>
            <h3 dir="auto" className="mt-2 text-lg leading-[1.6] font-bold break-words">
              {item.title}
            </h3>
            <p dir="auto" className="text-learn-muted mt-1 leading-[1.85] break-words">
              {item.body}
            </p>
          </li>
        ))}
      </ol>
    </LearnSection>
  );
}

// ── the trainer ───────────────────────────────────────────────────────────────

export function LearnAbout({ full = false }: { full?: boolean }) {
  const { siteName } = useLearn();
  const copy = useAboutCopy(full);
  if (copy === null) return null;

  return (
    <LearnSection id="site-about">
      <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-[1fr_1.25fr] lg:gap-16">
        <div className="rounded-learn relative aspect-[4/3] w-full overflow-hidden lg:aspect-[5/5.2]">
          <LearnImage src={copy.image} alt="" fallback={<PortraitArt name={siteName} />} />
        </div>

        <div className="min-w-0">
          <LearnHeading title={copy.heading} className="mb-4 sm:mb-5" />
          <p
            dir="auto"
            className="text-learn-muted text-[1.0625rem] leading-[1.95] break-words whitespace-pre-wrap"
          >
            {copy.body}
          </p>

          {copy.points.length > 0 && (
            <ul className="mt-6 grid grid-cols-1 gap-x-8 gap-y-3 sm:grid-cols-2">
              {copy.points.map((point) => (
                <li key={point} className="flex items-start gap-2.5 leading-relaxed">
                  <Check
                    className="text-learn-accent mt-1.5 size-4 shrink-0"
                    strokeWidth={3}
                    aria-hidden
                  />
                  <span dir="auto" className="min-w-0 break-words">
                    {point}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {copy.extra.map(({ heading, body }) => (
            <div key={heading} className="mt-8">
              <h3 className="text-lg font-bold">{heading}</h3>
              <p
                dir="auto"
                className="text-learn-muted mt-1.5 leading-[1.9] break-words whitespace-pre-wrap"
              >
                {body}
              </p>
            </div>
          ))}
        </div>
      </div>
    </LearnSection>
  );
}

// ── the people who teach ──────────────────────────────────────────────────────

export interface LearnPersonData {
  name: string;
  role: string;
  bio: string;
  photo_url: string;
  expertise?: string;
  link_url?: string;
}

/** One person: their picture, what they do, what they know. Also on the course page. */
export function LearnPerson({ person, wide = false }: { person: LearnPersonData; wide?: boolean }) {
  const t = useTranslations("learn");
  const topics = splitExpertise(person.expertise);

  return (
    <div className={cn("flex min-w-0 gap-4 sm:gap-5", wide && "sm:gap-7")}>
      <LearnAvatar
        name={person.name}
        src={person.photo_url}
        className={wide ? "size-20 text-2xl sm:size-32 sm:text-4xl" : "size-16 text-xl"}
      />
      <div className="min-w-0">
        <h3
          dir="auto"
          className={cn("leading-[1.5] font-bold break-words", wide ? "text-xl" : "text-lg")}
        >
          {person.name}
        </h3>
        {person.role && (
          <p dir="auto" className="text-learn-accent text-[0.9375rem] font-bold break-words">
            {person.role}
          </p>
        )}
        {person.bio && (
          <p
            dir="auto"
            className="text-learn-muted mt-2 max-w-2xl leading-[1.85] break-words whitespace-pre-wrap"
          >
            {person.bio}
          </p>
        )}
        {topics.length > 0 && (
          <ul className="mt-3 flex flex-wrap gap-1.5">
            {topics.map((topic) => (
              <li
                key={topic}
                dir="auto"
                className="bg-learn-tint text-learn-accent rounded-full px-3 py-1 text-[0.8125rem] font-bold"
              >
                {topic}
              </li>
            ))}
          </ul>
        )}
        {person.link_url && (
          <a
            href={person.link_url}
            target={person.link_url.startsWith("http") ? "_blank" : undefined}
            rel={person.link_url.startsWith("http") ? "noopener noreferrer" : undefined}
            className="learn-focus text-learn-accent mt-2 inline-flex min-h-10 items-center gap-1.5 rounded font-bold hover:underline"
          >
            {t("course.instructorLink")}
            <ArrowUpRight className="size-4 rtl:-scale-x-100" aria-hidden />
          </a>
        )}
      </div>
    </div>
  );
}

export function LearnInstructors() {
  const copy = useInstructorsCopy();
  if (copy === null) return null;
  const alone = copy.items.length === 1;

  return (
    <LearnSection id="site-instructors" ground="sunken">
      <LearnHeading title={copy.heading} />
      <div className={cn("grid grid-cols-1 gap-x-12 gap-y-10", !alone && "md:grid-cols-2")}>
        {copy.items.map((person) => (
          <LearnPerson key={person.name} person={person} wide={alone} />
        ))}
      </div>
    </LearnSection>
  );
}

// ── what students said ────────────────────────────────────────────────────────

export function LearnTestimonials() {
  const copy = useTestimonialsCopy();
  if (copy === null) return null;
  const alone = copy.items.length === 1;

  return (
    <LearnSection id="site-testimonials">
      <LearnHeading title={copy.heading} />
      <div
        className={cn(
          "grid grid-cols-1 gap-5",
          copy.items.length === 2 && "md:grid-cols-2",
          copy.items.length > 2 && "md:grid-cols-2 lg:grid-cols-3",
        )}
      >
        {copy.items.map((item) => (
          <figure
            key={item.quote}
            className="bg-learn-tint rounded-learn flex min-w-0 flex-col p-6 sm:p-7"
          >
            {item.rating > 0 && (
              <div role="img" className="mb-3 flex gap-1" aria-label={`${item.rating}/5`}>
                {Array.from({ length: 5 }, (_, i) => (
                  <Star
                    key={i}
                    className={cn(
                      "size-4",
                      i < item.rating ? "text-learn-accent fill-current" : "text-learn-faint",
                    )}
                    aria-hidden
                  />
                ))}
              </div>
            )}
            <blockquote
              dir="auto"
              className={cn(
                "flex-1 leading-[1.9] break-words",
                alone && "max-w-3xl text-lg sm:text-xl",
              )}
            >
              {item.quote}
            </blockquote>
            <figcaption className="mt-5 flex items-center gap-3">
              <LearnAvatar name={item.name} src={item.photo_url} />
              <span className="min-w-0">
                <span dir="auto" className="block font-bold break-words">
                  {item.name}
                </span>
                {item.role && (
                  <span dir="auto" className="text-learn-muted block text-sm break-words">
                    {item.role}
                  </span>
                )}
              </span>
            </figcaption>
          </figure>
        ))}
      </div>
    </LearnSection>
  );
}

// ── questions ─────────────────────────────────────────────────────────────────

export function LearnFaq({
  limit,
  /** The /faq page already carries this heading as its title. */
  hideHeading = false,
  /** Under the heading: "all questions", on the home page. */
  action,
}: {
  limit?: number;
  hideHeading?: boolean;
  action?: ReactNode;
}) {
  const copy = useFaqCopy(limit);
  const id = useId();
  const [open, setOpen] = useState<number | null>(0);
  if (copy === null) return null;

  return (
    <LearnSection id="site-faq">
      <div
        className={cn(
          "grid grid-cols-1 gap-x-16",
          hideHeading ? "max-w-3xl" : "lg:grid-cols-[1fr_1.7fr]",
        )}
      >
        {!hideHeading && (
          <div>
            <LearnHeading title={copy.heading} className="mb-2 sm:mb-2" />
            {action}
          </div>
        )}
        <div className="border-learn-rule border-t max-lg:mt-5">
          {copy.items.map((item, i) => (
            <div key={item.q} className="border-learn-rule border-b">
              <h3 className="text-base sm:text-[1.0625rem]">
                <button
                  type="button"
                  id={`${id}-q${i}`}
                  aria-expanded={open === i}
                  aria-controls={`${id}-a${i}`}
                  onClick={() => setOpen((current) => (current === i ? null : i))}
                  className="learn-focus hover:text-learn-accent flex w-full items-center gap-4 py-5 text-start leading-[1.65] font-bold transition-colors"
                >
                  <span dir="auto" className="min-w-0 flex-1 break-words">
                    {item.q}
                  </span>
                  <Plus
                    className={cn(
                      "text-learn-accent size-5 shrink-0 transition-transform duration-200",
                      open === i && "rotate-45",
                    )}
                    aria-hidden
                  />
                </button>
              </h3>
              <div
                id={`${id}-a${i}`}
                role="region"
                aria-labelledby={`${id}-q${i}`}
                hidden={open !== i}
              >
                <p
                  dir="auto"
                  className="learn-reveal text-learn-muted pb-6 leading-[1.9] break-words whitespace-pre-wrap"
                >
                  {item.a}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>
    </LearnSection>
  );
}

// ── booking forms ─────────────────────────────────────────────────────────────

/** The forms the trainer put on the home page, under the names they gave them (docs/lms/13). */
export function LearnBooking() {
  const t = useTranslations("learn.booking");
  const { academy, commerce } = useLearn();
  const forms = (commerce.bookings ?? []).filter((form) => form.home);
  if (forms.length === 0) return null;
  const alone = forms.length === 1;

  return (
    <LearnSection id="booking" ground="tint">
      {!alone && <LearnHeading title={t("homeTitle")} hint={t("homeSubtitle")} />}
      <ul className={cn("grid grid-cols-1 gap-5", !alone && "md:grid-cols-2")}>
        {forms.map((form) => (
          <li
            key={form.slug}
            className={cn(
              "flex min-w-0 flex-col items-start gap-5 sm:flex-row sm:items-center sm:justify-between",
              !alone && "bg-learn-ground rounded-learn p-6",
            )}
          >
            <div className="flex min-w-0 gap-4">
              <CalendarCheck2 className="text-learn-accent mt-1 size-7 shrink-0" aria-hidden />
              <div className="min-w-0">
                <h2
                  dir="auto"
                  className={cn(
                    "leading-[1.5] font-bold break-words",
                    alone ? "text-2xl sm:text-[1.75rem]" : "text-lg",
                  )}
                >
                  {form.title}
                </h2>
                <p
                  dir="auto"
                  className="text-learn-muted mt-1 max-w-xl leading-relaxed break-words"
                >
                  {form.description || t("defaultIntro")}
                </p>
              </div>
            </div>
            <LearnButton
              href={`/learn/${academy}/book/${form.slug}`}
              kind={alone ? "solid" : "soft"}
              size={alone ? "lg" : "md"}
              arrow
              className="max-w-full shrink-0 max-sm:w-full"
            >
              <span dir="auto" className="min-w-0 break-words">
                {alone ? t("homeEyebrow") : form.title}
              </span>
            </LearnButton>
          </li>
        ))}
      </ul>
    </LearnSection>
  );
}

// ── the closing ask ───────────────────────────────────────────────────────────

export function LearnClosingCta({ onPrimary }: { onPrimary?: () => void }) {
  const cta = useClosingCta();
  if (cta === null) return null;

  return (
    <section
      id="site-cta"
      // The band above ends with its own padding, unless it has a ground of its own.
      className="scroll-mt-20 pb-14 sm:pb-20 [.bg-learn-sunken+&]:pt-14 sm:[.bg-learn-sunken+&]:pt-20 [.bg-learn-tint+&]:pt-14 sm:[.bg-learn-tint+&]:pt-20"
    >
      <LearnContainer>
        <div className="learn-on-brand bg-learn-brand text-learn-on-brand border-learn-brand-edge relative isolate overflow-hidden rounded-[1.75rem] border px-6 py-12 sm:px-12 sm:py-16">
          <span
            aria-hidden
            className="absolute -end-24 -bottom-40 -z-10 size-80 rounded-full border-[3rem] border-current opacity-[0.08]"
          />
          <div className="flex flex-col items-start gap-7 lg:flex-row lg:items-center lg:justify-between lg:gap-12">
            <div className="min-w-0 max-w-2xl">
              <h2
                dir="auto"
                className="text-[1.75rem] leading-[1.4] font-bold break-words text-balance sm:text-[2.25rem]"
              >
                {cta.title}
              </h2>
              <p dir="auto" className="mt-2 text-[1.0625rem] leading-[1.8] break-words">
                {cta.subtitle}
              </p>
            </div>
            <LearnButton
              kind="onBrand"
              arrow
              href={cta.href ?? undefined}
              onClick={cta.href === null ? onPrimary : undefined}
              className="shrink-0 max-sm:w-full sm:px-8"
            >
              {cta.label}
            </LearnButton>
          </div>
        </div>
      </LearnContainer>
    </section>
  );
}
