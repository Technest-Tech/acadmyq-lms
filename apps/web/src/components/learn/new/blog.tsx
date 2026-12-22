"use client";

import { ArrowLeft, ArrowRight, Check, Link2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { Fragment, type ReactNode } from "react";
import { useLearnHref } from "@/components/learn/context";
import { CourseCover } from "@/components/learn/new/art";
import { LearnBackLink } from "@/components/learn/new/pay";
import {
  LearnButton,
  LearnContainer,
  LearnEmpty,
  LearnFailed,
  LearnHeading,
  LearnMoreLink,
  LearnPageHeader,
  LearnSection,
} from "@/components/learn/new/ui";
import { useSharePost } from "@/components/learn/use-share-post";
import type { LearnPostCard, LearnPostDetail, LearnPostPage } from "@/lib/learn-api";
import { formatPostDate } from "@/lib/learn-format";
import { cn } from "@/lib/utils";

/**
 * The blog in the new look (docs/lms/12). Everything arrives from the server with the page, so a
 * search engine and a link preview read the article in the first response.
 */

/** Date, reading time, author: the line beside every title. */
function PostFacts({ post, className }: { post: LearnPostCard; className?: string }) {
  const t = useTranslations("learn.blog");
  const date = formatPostDate(post.published_at, useLocale());
  const facts = [
    date && (
      <time key="date" dateTime={post.published_at ?? undefined}>
        {date}
      </time>
    ),
    <span key="time">{t("minutes", { count: post.reading_minutes })}</span>,
    post.author_name && (
      <bdi key="author" className="break-words">
        {post.author_name}
      </bdi>
    ),
  ].filter(Boolean);

  return (
    <p className={cn("text-learn-muted text-[0.9375rem] leading-relaxed", className)}>
      {facts.map((fact, i) => (
        <Fragment key={i}>
          {i > 0 && <span aria-hidden> · </span>}
          {fact}
        </Fragment>
      ))}
    </p>
  );
}

function PostCard({ post }: { post: LearnPostCard }) {
  const href = useLearnHref();
  return (
    <Link
      href={href(`/blog/${post.slug}`)}
      className="learn-focus rounded-learn group flex h-full min-w-0 flex-col"
    >
      <span className="rounded-learn relative block aspect-video overflow-hidden">
        <CourseCover
          course={post}
          className="transition-transform duration-500 group-hover:scale-[1.03]"
        />
      </span>
      <h3
        dir="auto"
        className="group-hover:text-learn-accent mt-4 line-clamp-3 text-lg leading-[1.6] font-bold break-words transition-colors sm:text-xl"
      >
        {post.title}
      </h3>
      {post.summary && (
        <p dir="auto" className="text-learn-muted mt-1.5 line-clamp-2 leading-relaxed break-words">
          {post.summary}
        </p>
      )}
      <PostFacts post={post} className="mt-auto pt-3" />
    </Link>
  );
}

/** Up to three to a row; one or two keep a row of their own size instead of leaving a hole. */
export function LearnPostGrid({ posts }: { posts: LearnPostCard[] }) {
  return (
    <ul
      className={cn(
        "grid grid-cols-1 gap-x-7 gap-y-10 sm:grid-cols-2",
        posts.length === 1 ? "max-w-xl sm:grid-cols-1" : posts.length > 2 && "lg:grid-cols-3",
      )}
    >
      {posts.map((post) => (
        <li key={post.id} className="min-w-0">
          <PostCard post={post} />
        </li>
      ))}
    </ul>
  );
}

/** The newest article, across the page. */
function LatestPost({ post }: { post: LearnPostCard }) {
  const t = useTranslations("learn.blog");
  const href = useLearnHref();
  return (
    <Link
      href={href(`/blog/${post.slug}`)}
      className="learn-focus rounded-learn group grid grid-cols-1 items-center gap-x-12 gap-y-5 lg:grid-cols-[1.25fr_1fr]"
    >
      <span className="rounded-learn relative block aspect-video overflow-hidden">
        <CourseCover
          course={post}
          eager
          className="transition-transform duration-500 group-hover:scale-[1.02]"
        />
      </span>
      <div className="min-w-0">
        <p className="text-learn-accent text-[0.9375rem] font-bold">{t("latest")}</p>
        <h2
          dir="auto"
          className="group-hover:text-learn-accent mt-1.5 text-[1.625rem] leading-[1.45] font-bold break-words text-balance transition-colors sm:text-[2rem]"
        >
          {post.title}
        </h2>
        {post.summary && (
          <p
            dir="auto"
            className="text-learn-muted mt-3 line-clamp-4 leading-[1.85] break-words sm:text-lg"
          >
            {post.summary}
          </p>
        )}
        <PostFacts post={post} className="mt-4" />
      </div>
    </Link>
  );
}

// ── the list ──────────────────────────────────────────────────────────────────

export function LearnBlog({ data, page }: { data: LearnPostPage | null; page: number }) {
  const t = useTranslations("learn");
  const router = useRouter();
  const href = useLearnHref();

  const posts = data?.posts ?? [];
  const latest = page === 1 ? posts[0] : undefined;
  const rest = latest ? posts.slice(1) : posts;
  const lastPage = data?.meta.last_page ?? 1;

  return (
    <>
      <LearnPageHeader title={t("blog.title")} hint={t("blog.subtitle")} />
      <LearnContainer className="space-y-12 py-8 sm:space-y-16 sm:py-12 lg:pb-20">
        {data === null ? (
          <LearnFailed onRetry={() => router.refresh()} />
        ) : posts.length === 0 ? (
          <LearnEmpty title={t("blog.empty")} hint={t("blog.emptyHint")}>
            <LearnButton
              kind="outline"
              size="md"
              // Past the last page there are articles, only not here.
              href={href(page > 1 ? "/blog" : "/courses")}
            >
              {t(page > 1 ? "blog.viewAll" : "catalog.browse")}
            </LearnButton>
          </LearnEmpty>
        ) : (
          <>
            {latest && <LatestPost post={latest} />}
            {rest.length > 0 && <LearnPostGrid posts={rest} />}
          </>
        )}

        {lastPage > 1 && (
          <nav
            aria-label={t("blog.pagination")}
            className="flex flex-wrap items-center justify-center gap-x-5 gap-y-3"
          >
            <PageButton page={page - 1} off={page <= 1}>
              <ArrowLeft className="rtl:rotate-180" aria-hidden />
              {t("blog.newer")}
            </PageButton>
            <span className="text-learn-muted text-[0.9375rem]">
              {t("blog.pageOf", { page, total: lastPage })}
            </span>
            <PageButton page={page + 1} off={page >= lastPage}>
              {t("blog.older")}
              <ArrowRight className="rtl:rotate-180" aria-hidden />
            </PageButton>
          </nav>
        )}
      </LearnContainer>
    </>
  );
}

function PageButton({ page, off, children }: { page: number; off: boolean; children: ReactNode }) {
  const href = useLearnHref();
  return (
    <LearnButton
      kind="outline"
      size="md"
      disabled={off}
      href={href(`/blog${page > 1 ? `?page=${page}` : ""}`)}
    >
      {children}
    </LearnButton>
  );
}

// ── one article ───────────────────────────────────────────────────────────────

export function LearnArticle({ post, more }: LearnPostDetail) {
  const t = useTranslations("learn.blog");
  const href = useLearnHref();

  return (
    <>
      <article>
        <header className="bg-learn-tint">
          <LearnContainer className="pt-4 pb-10 sm:pb-14">
            <div className="mx-auto max-w-3xl">
              <LearnBackLink href={href("/blog")}>{t("backToBlog")}</LearnBackLink>
              <h1
                dir="auto"
                className={cn(
                  "mt-3 leading-[1.45] font-extrabold break-words text-balance",
                  post.title.length > 60
                    ? "text-[1.625rem] sm:text-[2.125rem]"
                    : "text-[2rem] sm:text-[2.75rem]",
                )}
              >
                {post.title}
              </h1>
              {post.summary && (
                <p
                  dir="auto"
                  className="text-learn-muted mt-3 text-[1.0625rem] leading-[1.85] break-words sm:text-lg"
                >
                  {post.summary}
                </p>
              )}
              <PostFacts post={post} className="mt-4" />
            </div>
          </LearnContainer>
        </header>

        <LearnContainer className="py-8 sm:py-12">
          <div className="mx-auto max-w-3xl">
            {post.cover_image_path && (
              <div className="rounded-learn relative mb-9 aspect-video overflow-hidden sm:mb-12">
                <CourseCover course={post} eager />
              </div>
            )}
            {/* `content_html` is sanitized by the API on write and rebuilt on read. */}
            <div
              dir="auto"
              className="blog-prose prose prose-lg prose-a:text-learn-accent prose-headings:leading-[1.5] max-w-none leading-[1.95] break-words [--tw-prose-body:var(--ln-ink)] [--tw-prose-bold:var(--ln-ink)] [--tw-prose-bullets:var(--ln-accent)] [--tw-prose-captions:var(--ln-muted)] [--tw-prose-counters:var(--ln-muted)] [--tw-prose-headings:var(--ln-ink)] [--tw-prose-hr:var(--ln-rule)] [--tw-prose-quote-borders:var(--ln-accent)] [--tw-prose-quotes:var(--ln-ink)]"
              dangerouslySetInnerHTML={{ __html: post.content_html }}
            />
            <div className="border-learn-rule mt-12 flex flex-wrap items-center justify-between gap-x-6 gap-y-5 border-t pt-6">
              <Share title={post.title} />
              <LearnButton kind="outline" size="md" arrow href={href("/courses")}>
                {t("browseCourses")}
              </LearnButton>
            </div>
          </div>
        </LearnContainer>
      </article>

      {more.length > 0 && (
        <LearnSection ground="sunken">
          <LearnHeading
            title={t("moreTitle")}
            action={<LearnMoreLink href={href("/blog")}>{t("viewAll")}</LearnMoreLink>}
          />
          <LearnPostGrid posts={more} />
        </LearnSection>
      )}
    </>
  );
}

function Share({ title }: { title: string }) {
  const t = useTranslations("learn.blog");
  const { targets, copied, copy } = useSharePost(title);
  const button =
    "learn-focus learn-press rounded-learn-control border-learn-rule-strong hover:border-learn-accent hover:text-learn-accent flex size-11 items-center justify-center border";

  return (
    <div className="flex flex-wrap items-center gap-2">
      <span className="me-2 font-bold">{t("share")}</span>
      {targets.map(({ key, Icon, share }) => (
        <button
          key={key}
          type="button"
          className={button}
          aria-label={t(`shareOn.${key}`)}
          title={t(`shareOn.${key}`)}
          onClick={share}
        >
          <Icon className="size-[1.125rem]" />
        </button>
      ))}
      <button
        type="button"
        className={cn(button, copied && "border-learn-ok text-learn-ok")}
        aria-label={t("copyLink")}
        title={t("copyLink")}
        onClick={copy}
      >
        {copied ? (
          <Check className="size-[1.125rem]" aria-hidden />
        ) : (
          <Link2 className="size-[1.125rem]" aria-hidden />
        )}
      </button>
      <span role="status" className="text-learn-ok text-sm font-bold">
        {copied && t("copied")}
      </span>
    </div>
  );
}
