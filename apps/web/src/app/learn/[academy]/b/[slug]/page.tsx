"use client";

import {
  ArrowRight,
  Check,
  Download,
  Eye,
  FileText,
  Loader2,
  Lock,
  Sparkles,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useLearn, useLearnHref, useLearnLook } from "@/components/learn/context";
import { CourseThumb, Pill } from "@/components/learn/course-bits";
import { LearnBookPage } from "@/components/learn/new/books";
import { Container, CtaButton } from "@/components/learn/sections";
import { bookFileFacts, useBookPage } from "@/components/learn/use-books";
import type { LearnProductFile } from "@/lib/learn-api";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";

/**
 * A book's sales page (docs/lms/11).
 *
 * The whole design turns on one asymmetry: the visitor may see the table of contents in full but
 * may only OPEN the file marked as a free sample. That is the shop's honest bargain, so the file
 * list shows every title with an unmistakable lock or a Read-sample button — never a greyed-out row
 * that leaves you guessing what you would get.
 *
 * The CTA is computed from real facts in this order, so it is never a button that cannot work:
 *   owned          → Download
 *   not available  → the site's plan lapsed: nothing new is handed out, the line says why
 *   free           → Get it free (signed in) / Sign in
 *   sells_online   → Buy
 *   otherwise      → nothing for sale here; the contact page is the fallback.
 *
 * That order lives in `useBookPage`; this file is the classic drawing of it,
 * components/learn/new/books.tsx the new one.
 */
export default function BookPage() {
  const { slug } = useParams<{ slug: string }>();
  return useLearnLook() === "new" ? <LearnBookPage slug={slug} /> : <ClassicBook slug={slug} />;
}

function ClassicBook({ slug }: { slug: string }) {
  const t = useTranslations("learn");
  const locale = useLocale();
  const href = useLearnHref();
  const { learner } = useLearn();
  const { book, problem, files, samples, owned, door, claim, claiming, buy, error } =
    useBookPage(slug);

  if (problem !== null) {
    return (
      <Container className="py-24 text-center">
        <p className="font-semibold">{t("books.notFound")}</p>
        <CtaButton variant="outline" className="mt-6" href={href("/books")}>
          {t("books.backToShop")}
        </CtaButton>
      </Container>
    );
  }

  if (book === null) {
    return (
      <Container className="py-16">
        <div className="bg-muted h-72 animate-pulse rounded-2xl" />
      </Container>
    );
  }

  return (
    <>
      {/* ── the pitch ─────────────────────────────────────────────────────── */}
      <section className="relative isolate overflow-hidden border-b">
        <div
          className="absolute inset-0 -z-10"
          style={{ background: "linear-gradient(160deg, var(--brand-soft), transparent 70%)" }}
        />
        <Container className="py-10 sm:py-14">
          <Link
            href={href("/books")}
            className="text-muted-foreground hover:text-primary inline-flex items-center gap-1 text-sm font-medium"
          >
            <ArrowRight className="size-4 rotate-180 rtl:rotate-0" aria-hidden />
            {t("books.backToShop")}
          </Link>

          <div className="mt-6 grid gap-8 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-12">
            <div className="min-w-0">
              {samples.length > 0 && (
                <Pill className="bg-emerald-600 text-white">
                  <Eye className="size-3" aria-hidden />
                  {t("books.sampleBadge")}
                </Pill>
              )}

              <h1
                dir="auto"
                className="mt-4 text-3xl font-bold tracking-tight text-balance sm:text-4xl"
              >
                {book.title}
              </h1>
              {/* Real social proof only — a brand-new book reads as new rather than as unwanted. */}
              {book.owner_count > 0 && (
                <p className="text-muted-foreground mt-5 inline-flex items-center gap-1.5 text-sm">
                  <Users className="size-4" aria-hidden />
                  {t("books.owners", { count: book.owner_count })}
                </p>
              )}
            </div>

            {/* ── the buy card ──────────────────────────────────────────── */}
            <aside className="lg:sticky lg:top-24 lg:self-start">
              <div className="bg-card overflow-hidden rounded-2xl border shadow-sm">
                <CourseThumb
                  src={book.cover_image_path}
                  className="aspect-[3/4]"
                  loading="eager"
                  iconClassName="size-12"
                />
                <div className="space-y-4 p-5">
                  <div className="flex items-baseline justify-between gap-3">
                    {book.is_free ? (
                      <span className="inline-flex items-center gap-1.5 text-xl font-bold text-emerald-600">
                        <Sparkles className="size-5" aria-hidden />
                        {t("books.free")}
                      </span>
                    ) : (
                      <span className="text-2xl font-bold tabular-nums">
                        {formatMoney(
                          { amount: book.price_minor, currency: book.currency },
                          locale,
                          { trimZeroDecimals: true },
                        )}
                      </span>
                    )}
                  </div>

                  {owned ? (
                    <>
                      <p className="flex items-center gap-2 rounded-xl bg-emerald-50 p-3 text-sm font-medium text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                        <Check className="size-4 shrink-0" aria-hidden />
                        {t("books.youOwnIt")}
                      </p>
                      <CtaButton
                        className="w-full"
                        onClick={() => {
                          document
                            .getElementById("book-files")
                            ?.scrollIntoView({ behavior: "smooth", block: "start" });
                        }}
                      >
                        <Download className="size-4" aria-hidden />
                        {t("books.download")}
                      </CtaButton>
                    </>
                  ) : door === "lapsed" ? (
                    <p className="text-muted-foreground text-sm">{t("errors.siteLapsed")}</p>
                  ) : door === "free" ? (
                    <CtaButton className="w-full" loading={claiming} onClick={() => void claim()}>
                      {claiming ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden />
                      ) : (
                        <Download className="size-4" aria-hidden />
                      )}
                      {learner === null ? t("books.signInToGet") : t("books.getFree")}
                    </CtaButton>
                  ) : door === "buy" ? (
                    <CtaButton className="w-full" onClick={buy}>
                      <Lock className="size-4" aria-hidden />
                      {t("books.buy")}
                    </CtaButton>
                  ) : (
                    // Priced, but there is nowhere to send the money — say so and point at the one
                    // channel that does work rather than showing a button that dead-ends.
                    <>
                      <p className="text-muted-foreground text-sm">{t("books.notSold")}</p>
                      <CtaButton variant="outline" className="w-full" href={href("/contact")}>
                        {t("books.contactUs")}
                      </CtaButton>
                    </>
                  )}

                  {samples.length > 0 && !owned && (
                    <a
                      href={samples[0]?.url ?? undefined}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-primary flex w-full items-center justify-center gap-2 rounded-xl border py-2.5 text-sm font-semibold transition-colors hover:bg-[var(--brand-soft)]"
                    >
                      <Eye className="size-4" aria-hidden />
                      {t("books.readSample")}
                    </a>
                  )}

                  {error !== null && <p className="text-destructive text-sm">{error}</p>}
                </div>
              </div>
            </aside>
          </div>
        </Container>
      </section>

      {/* ── what's inside ─────────────────────────────────────────────────── */}
      <Container className="py-10 sm:py-14">
        <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_22rem] lg:gap-12">
          <div className="min-w-0 space-y-10">
            {book.description !== null && book.description !== "" && (
              <section>
                <h2 className="text-xl font-bold">{t("books.about")}</h2>
                <p
                  dir="auto"
                  className="text-muted-foreground mt-3 leading-relaxed whitespace-pre-line"
                >
                  {book.description}
                </p>
              </section>
            )}

            <section id="book-files" className="scroll-mt-24">
              <h2 className="text-xl font-bold">{t("books.contents")}</h2>
              <p className="text-muted-foreground mt-1 text-sm">
                {owned ? t("books.contentsOwned") : t("books.contentsHint")}
              </p>

              <ul className="mt-4 divide-y overflow-hidden rounded-2xl border">
                {files.map((file) => (
                  <FileRow key={file.id} file={file} owned={owned} />
                ))}
              </ul>
            </section>
          </div>
          <div aria-hidden className="hidden lg:block" />
        </div>
      </Container>
    </>
  );
}

/**
 * One row of the table of contents. A locked row still prints its title, size and page count —
 * telling someone WHAT they cannot open yet is the point of a contents list; hiding it would just
 * make the book look empty.
 */
function FileRow({ file, owned }: { file: LearnProductFile; owned: boolean }) {
  const t = useTranslations("learn.books");
  const openable = file.url !== null && (owned || file.is_preview);

  const meta = bookFileFacts(file);

  const body = (
    <>
      <span
        className={cn(
          "flex size-10 shrink-0 items-center justify-center rounded-xl text-[10px] font-bold",
          file.is_preview
            ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-300"
            : "bg-muted text-muted-foreground",
        )}
      >
        {file.format ?? <FileText className="size-4" aria-hidden />}
      </span>
      <span className="min-w-0 flex-1">
        <span dir="auto" className="block truncate text-sm font-semibold">
          {file.title}
        </span>
        {meta.length > 0 && (
          <span className="text-muted-foreground block truncate text-xs">{meta.join(" · ")}</span>
        )}
      </span>
      {openable ? (
        <span className="text-primary inline-flex shrink-0 items-center gap-1.5 text-xs font-semibold">
          {owned ? <Download className="size-4" aria-hidden /> : <Eye className="size-4" aria-hidden />}
          {owned ? t("downloadFile") : t("readSample")}
        </span>
      ) : (
        <span className="text-muted-foreground inline-flex shrink-0 items-center gap-1.5 text-xs">
          <Lock className="size-3.5" aria-hidden />
          {t("locked")}
        </span>
      )}
    </>
  );

  return (
    <li>
      {openable ? (
        <a
          href={file.url ?? undefined}
          target="_blank"
          rel="noopener noreferrer"
          className="hover:bg-muted/50 flex items-center gap-3 p-4 transition-colors"
        >
          {body}
        </a>
      ) : (
        <div className="flex items-center gap-3 p-4">{body}</div>
      )}
    </li>
  );
}
