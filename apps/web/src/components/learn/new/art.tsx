"use client";

import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Pictures. The trainer's own always comes first; where they have not uploaded one, the site stands
 * on ready photographs (public/learn) rather than on a drawing. A person is the exception: nobody
 * else's face goes beside a trainer's name, so a missing portrait is their letter.
 */

/** The photograph a site opens with until the trainer puts up their own. */
export const READY_HERO = "/learn/hero-learning.webp";

/** Photographs of studying that belong to no subject, for a course with no cover. */
const READY_COVERS = [1, 2, 3, 4, 5, 6].map((n) => `/learn/covers/${n}.webp`);

/**
 * An image that gives way to `fallback` when there is no address, or when the address turns out to
 * be dead. Fills its parent, which sets the ratio.
 */
export function LearnImage({
  src,
  alt,
  fallback,
  eager = false,
  className,
}: {
  src: string | null | undefined;
  alt: string;
  fallback: ReactNode;
  eager?: boolean;
  className?: string;
}) {
  const [dead, setDead] = useState<string | null>(null);
  if (!src || dead === src) return <>{fallback}</>;

  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      // It may have failed before the page came alive, in which case no error event is coming.
      ref={(node) => {
        if (node && node.complete && node.naturalWidth === 0) setDead(src);
      }}
      onError={() => setDead(src)}
      loading={eager ? "eager" : "lazy"}
      fetchPriority={eager ? "high" : undefined}
      decoding="async"
      className={cn("absolute inset-0 size-full object-cover", className)}
    />
  );
}

/** A small stable number out of a string: the same course always gets the same photograph. */
function seedOf(text: string): number {
  let hash = 0;
  for (const char of text) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return hash;
}

/** The letter a name is known by: the first one that is not "the" (ال). */
export function initialOf(name: string): string {
  const word = name.trim().replace(/^ال(?=\S{2})/u, "");
  return ([...word].find((char) => /\p{L}|\p{N}/u.test(char)) ?? "").toUpperCase();
}

/** The ready photograph a course without a cover is shown with. */
export function readyCover(slug: string): string {
  return READY_COVERS[seedOf(slug) % READY_COVERS.length]!;
}

/** A course's picture at any size: its cover, or a ready one. The parent sets the ratio. */
export function CourseCover({
  course,
  alt = "",
  eager,
  className,
}: {
  course: { slug: string; title: string; cover_image_path: string | null };
  alt?: string;
  eager?: boolean;
  className?: string;
}) {
  return (
    <LearnImage
      src={course.cover_image_path}
      alt={alt}
      eager={eager}
      className={className}
      fallback={
        <LearnImage
          src={readyCover(course.slug)}
          alt={alt}
          eager={eager}
          className={className}
          fallback={<span aria-hidden className="bg-learn-tint-strong absolute inset-0" />}
        />
      }
    />
  );
}

/** A person's round picture, or their letter. */
export function LearnAvatar({
  name,
  src,
  className,
}: {
  name: string;
  src?: string | null;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "bg-learn-tint-strong text-learn-accent font-learn relative flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-full font-bold",
        className,
      )}
    >
      <LearnImage src={src} alt="" fallback={<span aria-hidden>{initialOf(name)}</span>} />
    </span>
  );
}
