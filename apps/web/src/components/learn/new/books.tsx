"use client";

import {
  BookOpen,
  Check,
  Download,
  Eye,
  FileText,
  Files,
  Lock,
  MessageCircle,
  RotateCw,
  ShoppingBag,
  Users,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { useLearn, useLearnHref } from "@/components/learn/context";
import { CourseCover } from "@/components/learn/new/art";
import { LearnBookGrid, LearnBookSkeletons } from "@/components/learn/new/book-card";
import { LearnPrice } from "@/components/learn/new/course-card";
import { LearnBackLink } from "@/components/learn/new/pay";
import {
  LearnButton,
  LearnChip,
  LearnChoice,
  LearnContainer,
  LearnEmpty,
  LearnFailed,
  LearnNote,
  LearnPageHeader,
  LearnSearchField,
  LearnSkeleton,
} from "@/components/learn/new/ui";
import { bookFileFacts, useBookPage, useBooks } from "@/components/learn/use-books";
import type { LearnProductFile } from "@/lib/learn-api";
import { cn } from "@/lib/utils";

/** The bookshop and a book's page in the new look. The rules of both: ../use-books.ts. */

/** Fewer books than this are read at a glance: a search over them would only be in the way. */
const TOOLS_FROM = 5;

export function LearnBooks() {
  const t = useTranslations("learn.books");
  const { books, failed, load, shown, search, setSearch, price, setPrice, filtering, clear } =
    useBooks();
  const tools = (books?.length ?? 0) >= TOOLS_FROM;
  // A filter that keeps everything, or nothing, filters nothing.
  const mixed = books?.some((b) => b.is_free) && books.some((b) => !b.is_free);

  return (
    <>
      <LearnPageHeader
        title={t("catalogTitle")}
        // The line promises a free sample, so it is said only where a book has one.
        hint={books?.some((b) => (b.preview_count ?? 0) > 0) ? t("catalogSubtitle") : undefined}
      >
        {tools && <LearnSearchField label={t("search")} value={search} onChange={setSearch} />}
      </LearnPageHeader>

      <LearnContainer className="py-8 sm:py-12 lg:pb-20">
        {tools && mixed && (
          <div className="mb-8 flex flex-wrap gap-2">
            {(
              [
                ["all", "filterAll"],
                ["free", "free"],
                ["paid", "filterPaid"],
              ] as const
            ).map(([value, label]) => (
              <LearnChoice key={value} on={price === value} onPick={() => setPrice(value)}>
                {t(label)}
              </LearnChoice>
            ))}
          </div>
        )}

        {failed ? (
          <LearnFailed onRetry={load} />
        ) : books === null ? (
          <Waiting />
        ) : shown.length > 0 ? (
          <LearnBookGrid books={shown} />
        ) : filtering ? (
          <LearnEmpty title={t("noResults")} hint={t("noResultsHint")}>
            <ShowAll onPress={clear} />
          </LearnEmpty>
        ) : (
          <LearnEmpty title={t("empty")} hint={t("emptyHint")}>
            <Courses />
          </LearnEmpty>
        )}
      </LearnContainer>
    </>
  );
}

function Waiting() {
  const t = useTranslations("learn.catalog");
  return (
    <div role="status">
      <span className="sr-only">{t("loading")}</span>
      <LearnBookSkeletons />
    </div>
  );
}

function ShowAll({ onPress }: { onPress: () => void }) {
  const t = useTranslations("learn.catalog");
  return (
    <LearnButton kind="outline" size="md" onClick={onPress}>
      {t("clearAll")}
    </LearnButton>
  );
}

function Courses() {
  const t = useTranslations("learn.catalog");
  const href = useLearnHref();
  return (
    <LearnButton kind="outline" size="md" href={href("/courses")}>
      {t("browse")}
    </LearnButton>
  );
}

// ── one book ──────────────────────────────────────────────────────────────────

type BookPage = ReturnType<typeof useBookPage>;
type Book = NonNullable<BookPage["book"]>;

/**
 * The cover, the price and the one thing to do, then every file by name: what opens now, and what
 * opens with the book. Telling someone what they cannot open yet is the point of the list.
 */
export function LearnBookPage({ slug }: { slug: string }) {
  const t = useTranslations("learn.books");
  const href = useLearnHref();
  const page = useBookPage(slug);
  const { book, problem, files, samples, owned } = page;

  if (problem !== null) {
    return (
      <LearnContainer className="py-14 sm:py-20">
        {problem === "failed" ? (
          <LearnFailed onRetry={page.load} />
        ) : (
          <LearnEmpty title={t("notFound")}>
            <LearnButton kind="outline" size="md" href={href("/books")}>
              {t("backToShop")}
            </LearnButton>
          </LearnEmpty>
        )}
      </LearnContainer>
    );
  }
  if (book === null) return <BookSkeleton />;

  return (
    <>
      <section className="bg-learn-tint">
        <LearnContainer className="pt-4 pb-10 sm:pb-14 lg:pb-16">
          <LearnBackLink href={href("/books")}>{t("backToShop")}</LearnBackLink>
          <div className="mt-3 grid grid-cols-1 items-start gap-7 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] sm:gap-10 lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)] lg:gap-16">
            <div className="rounded-learn border-learn-rule relative aspect-[3/4] w-full max-w-56 overflow-hidden border sm:max-w-none">
              <CourseCover course={book} eager />
            </div>
            <Summary page={page} book={book} />
          </div>
        </LearnContainer>
      </section>

      <LearnContainer className="py-12 sm:py-16">
        <div className="max-w-3xl space-y-12 sm:space-y-16">
          {book.description && (
            <section>
              <h2 className="text-2xl leading-[1.45] font-bold sm:text-[1.75rem]">{t("about")}</h2>
              <p
                dir="auto"
                className="mt-4 text-[1.0625rem] leading-[1.95] break-words whitespace-pre-line"
              >
                {book.description}
              </p>
            </section>
          )}

          {files.length > 0 && (
            <section id="book-files" className="scroll-mt-24">
              <h2 className="text-2xl leading-[1.45] font-bold sm:text-[1.75rem]">
                {t("contents")}
              </h2>
              {(owned || samples.length > 0) && (
                <p className="text-learn-muted mt-1.5 leading-relaxed">
                  {t(owned ? "contentsOwned" : "contentsHint")}
                </p>
              )}
              <ul className="border-learn-rule mt-5 border-t">
                {files.map((file) => (
                  <FileRow key={file.id} file={file} owned={owned} free={book.is_free} />
                ))}
              </ul>
            </section>
          )}
        </div>
      </LearnContainer>
    </>
  );
}

function Summary({ page, book }: { page: BookPage; book: Book }) {
  const t = useTranslations("learn.books");
  const { files, samples, owned, error } = page;
  const sample = owned ? undefined : samples.find((file) => file.url !== null);

  return (
    <div className="min-w-0 max-w-xl">
      <h1
        dir="auto"
        className={cn(
          "leading-[1.4] font-extrabold break-words text-balance",
          book.title.length > 48
            ? "text-[1.625rem] sm:text-[2rem]"
            : "text-[2rem] sm:text-[2.5rem]",
        )}
      >
        {book.title}
      </h1>

      {(files.length > 1 || book.owner_count > 0) && (
        <ul className="mt-3 flex flex-wrap gap-x-6 gap-y-2 text-[0.9375rem]">
          {files.length > 1 && (
            <li className="flex items-center gap-2">
              <Files className="text-learn-accent size-[1.125rem] shrink-0" aria-hidden />
              {t("files", { count: files.length })}
            </li>
          )}
          {/* Real readers only: a new book reads as new, not as unwanted. */}
          {book.owner_count > 0 && (
            <li className="flex items-center gap-2">
              <Users className="text-learn-accent size-[1.125rem] shrink-0" aria-hidden />
              {t("owners", { count: book.owner_count })}
            </li>
          )}
        </ul>
      )}

      <div className="mt-6 space-y-4">
        <Offer page={page} book={book} />
        {sample?.url && (
          <LearnButton kind="outline" icon={Eye} href={sample.url} className="w-full">
            {t("readSample")}
          </LearnButton>
        )}
        {error !== null && <LearnNote tone="bad">{error}</LearnNote>}
      </div>
    </div>
  );
}

/** The price, and the one thing this visitor can do about it. */
function Offer({ page, book }: { page: BookPage; book: Book }) {
  const t = useTranslations("learn");
  const href = useLearnHref();
  const { learner, loading, openAuth, site } = useLearn();
  const { door, access } = page;

  // Until it is known whether they have it, "buy" could be the wrong thing to offer.
  if (door !== "owned" && (loading || access === "asking")) {
    return (
      <div role="status" className="space-y-4">
        <span className="sr-only">{t("catalog.loading")}</span>
        <LearnSkeleton className="bg-learn-tint-strong h-9 w-32" />
        <LearnSkeleton className="bg-learn-tint-strong h-13 w-full" />
      </div>
    );
  }
  if (door !== "owned" && access === "failed") {
    return (
      <>
        <LearnNote tone="bad">{t("new.book.accessFailed")}</LearnNote>
        <LearnButton kind="outline" icon={RotateCw} onClick={page.loadAccess} className="w-full">
          {t("new.retry")}
        </LearnButton>
      </>
    );
  }
  if (door === "owned") {
    return (
      <>
        <LearnChip tone="ok" icon={Check}>
          {t("books.youOwnIt")}
        </LearnChip>
        <LearnButton
          icon={Download}
          className="w-full"
          onClick={() =>
            document
              .getElementById("book-files")
              ?.scrollIntoView({ behavior: "smooth", block: "start" })
          }
        >
          {t("books.download")}
        </LearnButton>
      </>
    );
  }

  return (
    <>
      {door !== "lapsed" && (
        <LearnPrice
          // It has a price and no way to pay it: the page says so, and the price stays readable.
          course={{ ...book, available: true }}
          className="block text-[1.75rem] leading-[1.4]"
        />
      )}
      {door === "lapsed" && <LearnNote>{t("errors.siteLapsed")}</LearnNote>}
      {door === "free" && (
        <LearnButton
          icon={BookOpen}
          loading={page.claiming}
          onClick={() => void page.claim()}
          className="w-full"
        >
          {t(learner === null ? "books.signInToGet" : "books.getFree")}
        </LearnButton>
      )}
      {door === "buy" && (
        <LearnButton icon={ShoppingBag} onClick={page.buy} className="w-full">
          {t("books.buy")}
        </LearnButton>
      )}
      {door === "unsold" && (
        <>
          <p className="leading-relaxed">{t("books.notSold")}</p>
          {site.pages.contact && (
            <LearnButton icon={MessageCircle} href={href("/contact")} className="w-full">
              {t("books.contactUs")}
            </LearnButton>
          )}
        </>
      )}
      {/* A free book's own button already signs in. */}
      {learner === null && door !== "free" && (
        <LearnButton kind="quiet" onClick={() => openAuth("login")} className="w-full">
          {t("new.book.haveIt")}
        </LearnButton>
      )}
    </>
  );
}

function FileRow({ file, owned, free }: { file: LearnProductFile; owned: boolean; free: boolean }) {
  const t = useTranslations("learn");
  const openable = file.url !== null && (owned || file.is_preview);
  const facts = bookFileFacts(file);

  const body = (
    <>
      <FileText
        className={cn("size-6 shrink-0", openable ? "text-learn-accent" : "text-learn-muted")}
        aria-hidden
      />
      <span className="min-w-0 flex-1">
        <span dir="auto" className="block leading-[1.6] font-bold break-words">
          {file.title}
        </span>
        <span className="text-learn-muted flex flex-wrap gap-x-3 text-sm">
          {facts.map((fact) => (
            <bdi key={fact}>{fact}</bdi>
          ))}
          {!openable && !owned && <span>{t(free ? "new.book.lockedFree" : "books.locked")}</span>}
        </span>
      </span>
      {openable ? (
        <span className="text-learn-accent inline-flex shrink-0 items-center gap-2 text-[0.9375rem] font-bold">
          {owned ? (
            <Download className="size-5 shrink-0" aria-hidden />
          ) : (
            <Eye className="size-5 shrink-0" aria-hidden />
          )}
          <span className="max-sm:sr-only">
            {t(owned ? "books.downloadFile" : "books.readSample")}
          </span>
        </span>
      ) : (
        <Lock className="text-learn-muted size-4 shrink-0" aria-hidden />
      )}
    </>
  );
  const row = "flex min-h-16 items-center gap-4 px-2 py-3.5";

  return (
    <li className="border-learn-rule border-b">
      {openable ? (
        <a
          href={file.url ?? undefined}
          target="_blank"
          rel="noopener noreferrer"
          className={cn(row, "learn-focus hover:bg-learn-sunken transition-colors")}
        >
          {body}
        </a>
      ) : (
        <div className={row}>{body}</div>
      )}
    </li>
  );
}

function BookSkeleton() {
  const t = useTranslations("learn.catalog");
  return (
    <div role="status" className="bg-learn-tint">
      <span className="sr-only">{t("loading")}</span>
      <LearnContainer className="pt-16 pb-10 sm:pb-14 lg:pb-16">
        <div className="grid grid-cols-1 gap-7 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] sm:gap-10 lg:grid-cols-[minmax(0,21rem)_minmax(0,1fr)] lg:gap-16">
          <LearnSkeleton className="bg-learn-tint-strong aspect-[3/4] w-full max-w-56 sm:max-w-none" />
          <div className="max-w-xl space-y-5">
            <LearnSkeleton className="bg-learn-tint-strong h-11 w-4/5" />
            <LearnSkeleton className="bg-learn-tint-strong h-9 w-32" />
            <LearnSkeleton className="bg-learn-tint-strong h-13 w-full" />
          </div>
        </div>
      </LearnContainer>
    </div>
  );
}
