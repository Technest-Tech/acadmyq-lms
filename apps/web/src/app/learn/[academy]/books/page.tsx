"use client";

import { Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { BookGrid, BookGridSkeleton, BookShelfEmpty } from "@/components/learn/book-card";
import { useLearnLook } from "@/components/learn/context";
import { LearnBooks } from "@/components/learn/new/books";
import { Container, PageHero } from "@/components/learn/sections";
import { useBooks } from "@/components/learn/use-books";
import { cn } from "@/lib/utils";

/**
 * The bookshop (docs/lms/11) — every published book, PDF and workbook this client sells. What it
 * lists and how it narrows is `useBooks`; this file is the classic drawing of it,
 * components/learn/new/books.tsx the new one.
 */
export default function BooksPage() {
  return useLearnLook() === "new" ? <LearnBooks /> : <ClassicBooks />;
}

function ClassicBooks() {
  const t = useTranslations("learn.books");
  const { failed, shown, search, setSearch, price, setPrice, filtering, ...list } = useBooks();
  const books = failed ? [] : list.books;

  return (
    <>
      <PageHero title={t("catalogTitle")} subtitle={t("catalogSubtitle")} />

      <Container className="py-8 sm:py-12">
        {books !== null && books.length > 0 && (
          <div className="mb-7 flex flex-wrap items-center gap-3">
            <div className="relative w-full sm:max-w-xs">
              <Search
                className="text-muted-foreground pointer-events-none absolute inset-y-0 start-3 my-auto size-4"
                aria-hidden
              />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t("search")}
                aria-label={t("search")}
                className="border-border bg-card focus-visible:border-primary h-11 w-full rounded-xl border ps-9 pe-3 text-sm outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2 sm:ms-auto">
              <Chip active={price === "all"} onClick={() => setPrice("all")}>
                {t("filterAll")}
              </Chip>
              <Chip active={price === "free"} onClick={() => setPrice("free")}>
                {t("free")}
              </Chip>
              <Chip active={price === "paid"} onClick={() => setPrice("paid")}>
                {t("filterPaid")}
              </Chip>
            </div>
          </div>
        )}

        {books === null ? (
          <BookGridSkeleton />
        ) : shown.length === 0 ? (
          <BookShelfEmpty
            title={filtering ? t("noResults") : t("empty")}
            hint={filtering ? t("noResultsHint") : t("emptyHint")}
          />
        ) : (
          <BookGrid books={shown} />
        )}
      </Container>
    </>
  );
}

function Chip({
  active,
  onClick,
  children,
}: {
  active: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        "h-9 rounded-full border px-3.5 text-xs font-semibold transition-colors",
        active
          ? "border-primary bg-primary text-primary-foreground"
          : "border-border hover:border-primary/50 hover:text-primary",
      )}
    >
      {children}
    </button>
  );
}
