"use client";

import { Eye } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useLearnHref } from "@/components/learn/context";
import { CourseCover } from "@/components/learn/new/art";
import { LearnPrice } from "@/components/learn/new/course-card";
import { LearnChip, LearnSkeleton } from "@/components/learn/new/ui";
import type { LearnProductCard } from "@/lib/learn-api";
import { cn } from "@/lib/utils";

/**
 * A book, wherever it is listed. Its cover is a portrait (3:4), because a book is one, and the free
 * sample is said on it: it is the strongest reason a stranger opens the page.
 */
export function LearnBookCard({
  book,
  owned = false,
}: {
  book: LearnProductCard;
  owned?: boolean;
}) {
  const t = useTranslations("learn");
  const href = useLearnHref();
  const files = book.file_count ?? 0;

  return (
    <Link
      href={href(`/b/${book.slug}`)}
      className="learn-focus rounded-learn group flex h-full min-w-0 flex-col"
    >
      <span className="rounded-learn border-learn-rule relative block aspect-[3/4] overflow-hidden border">
        <CourseCover
          course={book}
          className="transition-transform duration-500 group-hover:scale-[1.03]"
        />
        {!owned && (book.preview_count ?? 0) > 0 && (
          <LearnChip tone="onPhoto" icon={Eye} className="absolute start-2.5 top-2.5">
            {t("books.sampleBadge")}
          </LearnChip>
        )}
      </span>
      <h3
        dir="auto"
        className="group-hover:text-learn-accent mt-3.5 line-clamp-3 leading-[1.55] font-bold break-words transition-colors sm:text-lg"
      >
        {book.title}
      </h3>
      {/* A bundle is worth saying out loud; a single file is what everyone expects. */}
      {files > 1 && (
        <p className="text-learn-muted mt-0.5 text-[0.9375rem]">
          {t("books.files", { count: files })}
        </p>
      )}
      <span className="mt-auto pt-2">
        {owned ? (
          <span className="text-learn-accent font-bold">{t("books.download")}</span>
        ) : (
          <LearnPrice course={book} />
        )}
      </span>
    </Link>
  );
}

const GRID = "grid grid-cols-2 gap-x-4 gap-y-9 sm:grid-cols-3 sm:gap-x-7";

export function LearnBookGrid({
  books,
  owned,
  className,
}: {
  books: LearnProductCard[];
  owned?: boolean;
  className?: string;
}) {
  return (
    <ul className={cn(GRID, "lg:grid-cols-4", className)}>
      {books.map((book) => (
        <li key={book.id} className="min-w-0">
          <LearnBookCard book={book} owned={owned} />
        </li>
      ))}
    </ul>
  );
}

export function LearnBookSkeletons({ count = 4 }: { count?: number }) {
  return (
    <div aria-hidden className={cn(GRID, "lg:grid-cols-4")}>
      {Array.from({ length: count }, (_, i) => (
        <div key={i}>
          <LearnSkeleton className="aspect-[3/4] w-full" />
          <LearnSkeleton className="mt-3.5 h-6 w-4/5" />
          <LearnSkeleton className="mt-2.5 h-5 w-20" />
        </div>
      ))}
    </div>
  );
}
