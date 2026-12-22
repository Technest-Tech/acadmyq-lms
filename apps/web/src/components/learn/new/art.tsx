"use client";

import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Pictures, and what stands in for them.
 *
 * A trainer on their first day has no cover, no portrait and no hero photo. The site must not show
 * them a broken image, and must not show a visitor a stranger from a photo library either, so the
 * gaps are drawn: flat shapes in the trainer's own colour, a different arrangement per course so a
 * row of them reads as a set. All of it is decorative and hidden from a screen reader.
 */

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

/** A small stable number out of a string: the same course always gets the same drawing. */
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

const BRAND = "var(--ln-brand)";
const DEEP = "var(--ln-art-deep)";
const SOFT = "var(--ln-art-soft)";
const SPARK = "var(--ln-art-spark)";
const PALE = "var(--ln-tint-strong)";

/** The five backgrounds a drawn cover can have, on a 320 by 200 board. */
const COVERS: { ground: string; shapes: ReactNode }[] = [
  {
    ground: PALE,
    shapes: (
      <>
        <circle cx="262" cy="168" r="104" fill={BRAND} />
        <circle cx="262" cy="168" r="62" fill={DEEP} />
        <circle cx="52" cy="44" r="17" fill={SPARK} />
        <path d="M0 200 A92 92 0 0 1 92 108 V200Z" fill={SOFT} />
      </>
    ),
  },
  {
    ground: BRAND,
    shapes: (
      <>
        <g fill="none" stroke={SOFT} strokeWidth="13" opacity="0.7">
          <circle cx="24" cy="200" r="70" />
          <circle cx="24" cy="200" r="108" />
          <circle cx="24" cy="200" r="146" />
        </g>
        <rect x="246" y="26" width="46" height="46" rx="12" fill={SPARK} />
      </>
    ),
  },
  {
    ground: SOFT,
    shapes: (
      <>
        <rect x="0" y="138" width="80" height="62" fill={PALE} />
        <rect x="80" y="104" width="80" height="96" fill={BRAND} />
        <rect x="160" y="66" width="80" height="134" fill={DEEP} />
        <rect x="240" y="26" width="80" height="174" fill={BRAND} />
        <circle cx="58" cy="48" r="21" fill={SPARK} />
      </>
    ),
  },
  {
    ground: DEEP,
    shapes: (
      <>
        <path d="M-20 200 L130 0 H206 L56 200Z" fill={BRAND} />
        <path d="M150 200 L300 0 H338 L188 200Z" fill={SOFT} opacity="0.75" />
        <circle cx="278" cy="156" r="19" fill={SPARK} />
      </>
    ),
  },
  {
    ground: PALE,
    shapes: (
      <>
        <path d="M0 152 C70 88 118 88 176 132 S282 170 320 92 V200 H0Z" fill={BRAND} />
        <path d="M0 184 C88 134 160 158 222 178 S300 180 320 164 V200 H0Z" fill={DEEP} />
        <circle cx="258" cy="46" r="24" fill={SPARK} />
      </>
    ),
  },
];

/** A course's cover when the trainer has not made one: its own shapes and the title's letter. */
export function CoverArt({ seed, title }: { seed: string; title: string }) {
  const cover = COVERS[seedOf(seed) % COVERS.length]!;
  const letter = initialOf(title);

  return (
    <span aria-hidden className="absolute inset-0" style={{ background: cover.ground }}>
      <svg
        viewBox="0 0 320 200"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 size-full"
      >
        {cover.shapes}
        <g transform="rotate(-5 160 100)">
          <rect x="122" y="62" width="76" height="76" rx="19" fill="var(--ln-ground)" />
          {letter === "" ? (
            <path d="M149 84 L178 100 L149 116Z" fill="var(--ln-accent)" />
          ) : (
            <text
              x="160"
              y="101"
              textAnchor="middle"
              dominantBaseline="central"
              fontSize="38"
              fontWeight="800"
              fill="var(--ln-accent)"
              className="font-learn"
            >
              {letter}
            </text>
          )}
        </g>
      </svg>
    </span>
  );
}

/** A course's picture at any size: its cover, or its drawn one. The parent sets the ratio. */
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
      fallback={<CoverArt seed={course.slug} title={course.title} />}
    />
  );
}

/** Where a portrait would be: the trainer's letter on their colour. */
export function PortraitArt({ name }: { name: string }) {
  return (
    <span aria-hidden className="bg-learn-tint-strong absolute inset-0">
      <svg
        viewBox="0 0 320 320"
        preserveAspectRatio="xMidYMid slice"
        className="absolute inset-0 size-full"
      >
        <path d="M40 320 C64 190 92 62 160 62 S256 190 280 320Z" fill={BRAND} />
        <path d="M0 320 C76 240 150 250 212 284 S290 306 320 288 V320Z" fill={DEEP} />
        <circle cx="262" cy="70" r="22" fill={SPARK} />
        <text
          x="160"
          y="182"
          textAnchor="middle"
          dominantBaseline="central"
          fontSize="104"
          fontWeight="800"
          fill="var(--ln-on-brand)"
          className="font-learn"
        >
          {initialOf(name)}
        </text>
      </svg>
    </span>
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

/**
 * The sweep of brand colour the hero's picture stands in front of. Fills its parent from the bottom
 * up, so it meets the band's lower edge whatever the height.
 */
export function HeroWave({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 640 520"
      preserveAspectRatio="xMidYMax slice"
      className={cn("absolute inset-0 size-full", className)}
    >
      <path
        d="M24 520 C128 404 158 44 304 26 C438 10 470 196 516 306 C556 402 596 470 640 520Z"
        fill={BRAND}
      />
      <path d="M0 520 C104 396 212 362 318 404 C424 446 520 502 640 520Z" fill={DEEP} />
    </svg>
  );
}

/** The hero's picture on a site with no photo and no course yet: a lesson, drawn. */
export function HeroDrawing() {
  return (
    <svg
      aria-hidden
      viewBox="0 0 640 520"
      preserveAspectRatio="xMidYMax meet"
      className="absolute inset-0 size-full"
    >
      {/* the screen */}
      <g transform="rotate(-4 320 280)">
        <rect x="150" y="150" width="340" height="232" rx="26" fill="var(--ln-ground)" />
        <rect x="170" y="170" width="300" height="150" rx="14" fill={PALE} />
        <circle cx="320" cy="245" r="40" fill={BRAND} />
        <path d="M308 225 L340 245 L308 265Z" fill="var(--ln-on-brand)" />
        <rect x="170" y="344" width="300" height="10" rx="5" fill={PALE} />
        <rect x="170" y="344" width="126" height="10" rx="5" fill={SPARK} />
      </g>
      {/* a note, a tick, a book */}
      <g transform="rotate(8 520 150)">
        <rect x="462" y="98" width="112" height="86" rx="20" fill="var(--ln-ground)" />
        <path d="M488 184 L486 210 L514 184Z" fill="var(--ln-ground)" />
        <rect x="484" y="124" width="68" height="9" rx="4.5" fill={BRAND} />
        <rect x="484" y="145" width="44" height="9" rx="4.5" fill={SOFT} />
      </g>
      <g transform="rotate(-10 116 196)">
        <rect x="66" y="146" width="98" height="98" rx="24" fill={SPARK} />
        <path
          d="M93 196 L109 213 L139 178"
          fill="none"
          stroke="var(--ln-ground)"
          strokeWidth="13"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </g>
      <g transform="rotate(7 506 392)">
        <rect x="452" y="348" width="112" height="26" rx="8" fill="var(--ln-ground)" />
        <rect x="442" y="378" width="128" height="26" rx="8" fill={SOFT} />
        <rect x="456" y="408" width="106" height="26" rx="8" fill={SPARK} />
      </g>
    </svg>
  );
}
