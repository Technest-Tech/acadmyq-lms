"use client";

import { ExternalLink, Lock, Newspaper, Pencil, Plus, Rocket, Trash2, Undo2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import {
  blogUrl,
  postUrl,
  useBlogList,
  type PostStatusFilter,
} from "@/components/courses/use-blog";
import type { BlogPostRow, BlogPostStatus } from "@/lib/api";
import { formatRelativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { StudioCopyLink } from "../copy-link";
import { ConfirmDialog } from "../courses/confirm-dialog";
import { fieldClass, StudioField } from "../courses/fields";
import { StudioDialog } from "../dialog";
import { StudioChip, StudioEmpty, StudioNote } from "../feedback";
import { StudioList } from "../list";
import { STUDIO_CELL, StudioListFailed, StudioListLoading, StudioNoMatch } from "../list-states";
import { StudioMenu } from "../menu";
import { StudioPageHeader, StudioPanel } from "../panel";
import { StudioTable, StudioTd, StudioTh, StudioTr } from "../table";
import { StudioSearch, StudioTabs } from "../toolbar";
import { useUnsavedDialog } from "../unsaved";
import { useExplainPost } from "./use-explain-post";

/** `/lms/blog` in the studio. Without `course.read` it says so and asks the server for nothing. */
export function StudioBlogScreen() {
  const t = useTranslations("blog");
  const { can } = useAuth();
  return can("course.read") ? <Posts /> : <StudioEmpty icon={Lock} title={t("noAccess")} />;
}

/** The posts on the trainer's site, the last touched first. Writing one has a page of its own. */
function Posts() {
  const t = useTranslations("studio.blog");
  const tBlog = useTranslations("blog");
  const tNav = useTranslations("studio.nav");
  const router = useRouter();
  const list = useBlogList({
    onCreated: (id) => router.push(`/lms/blog/${id}`),
    explain: useExplainPost(),
  });
  const { rows, summary, filter, alert, canManage } = list;
  const searching = list.search.trim() !== "";
  const site = summary !== null && summary.published > 0 ? blogUrl(summary.site_url) : null;

  const create = (
    <StudioButton
      kind="primary"
      size="lg"
      icon={Plus}
      onClick={() => {
        list.dismissAlert();
        list.openCreate();
      }}
      data-testid="studio-create-post"
    >
      {t("create")}
    </StudioButton>
  );
  const nothingAtAll =
    !list.loading &&
    !list.loadFailed &&
    !list.filtered &&
    rows.length === 0 &&
    (summary === null || summary.total === 0);

  return (
    <div data-testid="studio-blog">
      <StudioPageHeader
        title={tNav("lmsBlog")}
        action={
          nothingAtAll ? undefined : (
            <>
              {site !== null && (
                <StudioButton size="lg" icon={ExternalLink} href={site} external>
                  {tBlog("viewBlog")}
                </StudioButton>
              )}
              {canManage && create}
            </>
          )
        }
      />

      {/* Over an open dialog the words are in the dialog; here they would be behind it. */}
      {alert !== null && !list.creating && list.deleting === null && !list.loadFailed && (
        <StudioNote
          tone={alert.variant === "error" ? "bad" : "info"}
          className="mb-[14px] lg:mb-5"
          data-testid="studio-blog-alert"
        >
          {alert.message}
        </StudioNote>
      )}

      <StudioPanel flush aria-busy={list.loading}>
        {!nothingAtAll && (
          <>
            <StudioTabs<PostStatusFilter>
              label={t("tabs")}
              value={filter}
              onChange={list.setFilter}
              options={[
                {
                  value: "all",
                  label: tBlog("filter.all"),
                  count: searching ? undefined : summary?.total,
                },
                {
                  value: "PUBLISHED",
                  label: tBlog("filter.PUBLISHED"),
                  count: searching ? undefined : summary?.published,
                },
                {
                  value: "DRAFT",
                  label: tBlog("filter.DRAFT"),
                  count: searching ? undefined : summary?.draft,
                },
              ]}
              className="pt-1"
            />
            <div className="border-studio-rule border-b px-4 py-3.5 md:px-6">
              <StudioSearch
                value={list.search}
                onChange={list.setSearch}
                label={t("search")}
                placeholder={t("searchPlaceholder")}
                className="md:max-w-sm"
              />
            </div>
          </>
        )}
        {list.loadFailed ? (
          <StudioListFailed
            data-testid="studio-blog-failed"
            onRetry={() => {
              list.dismissAlert();
              list.refresh();
            }}
          >
            {t("failed")}
          </StudioListFailed>
        ) : list.loading && rows.length === 0 ? (
          <StudioListLoading data-testid="studio-blog-loading" />
        ) : nothingAtAll ? (
          <StudioEmpty
            icon={Newspaper}
            title={t("empty")}
            hint={canManage ? t("emptyHint") : undefined}
            action={canManage ? create : undefined}
          />
        ) : rows.length === 0 ? (
          <StudioNoMatch
            icon={Newspaper}
            searching={searching}
            emptyTab={t(`emptyTab.${filter === "PUBLISHED" ? "PUBLISHED" : "DRAFT"}`)}
            onShowAll={list.clearFilters}
          />
        ) : (
          <div className={cn("transition-opacity", list.loading && "opacity-60")}>
            <PostRows
              posts={rows}
              siteUrl={summary?.site_url ?? null}
              canManage={canManage}
              onStatus={(post, status) => void list.changeStatus(post, status)}
              onDelete={(post) => {
                list.dismissAlert();
                list.askDelete(post);
              }}
            />
            {list.total > rows.length && (
              <p className="border-studio-rule text-studio-muted border-t px-4 py-3 text-[13px] md:px-6">
                {t("onlyFirst", { shown: rows.length, total: list.total })}
              </p>
            )}
          </div>
        )}
      </StudioPanel>

      {list.creating && (
        <CreatePostDialog
          busy={list.busy}
          error={alert?.variant === "error" ? alert.message : null}
          onClose={() => {
            list.dismissAlert();
            list.closeCreate();
          }}
          onCreate={(title) => {
            list.dismissAlert();
            void list.create(title);
          }}
        />
      )}

      <ConfirmDialog
        open={list.deleting !== null}
        title={tBlog("confirm.deleteTitle")}
        body={
          <>
            <strong className="text-studio-ink [overflow-wrap:anywhere]">
              <bdi>{list.deleting?.title}</bdi>
            </strong>
            <br />
            {t("deleteBody")}
          </>
        }
        confirmLabel={tBlog("editor.delete")}
        busy={list.busy}
        error={alert?.variant === "error" ? alert.message : null}
        onCancel={() => {
          list.dismissAlert();
          list.cancelDelete();
        }}
        onConfirm={() => void list.confirmDelete()}
      />
    </div>
  );
}

export function PostStatusChip({ status }: { status: BlogPostStatus }) {
  const t = useTranslations("studio.blog.status");
  return <StudioChip tone={status === "PUBLISHED" ? "ok" : "neutral"}>{t(status)}</StudioChip>;
}

function PostRows({
  posts,
  siteUrl,
  canManage,
  onStatus,
  onDelete,
}: {
  posts: BlogPostRow[];
  siteUrl: string | null;
  canManage: boolean;
  onStatus: (post: BlogPostRow, status: BlogPostStatus) => void;
  onDelete: (post: BlogPostRow) => void;
}) {
  const t = useTranslations("studio.blog");
  const tBlog = useTranslations("blog");
  const tCourses = useTranslations("studio.courses");
  const tTools = useTranslations("studio.tools");
  const locale = useLocale();

  const cells = posts.map((post) => {
    const href = `/lms/blog/${post.id}`;
    const url = post.status === "PUBLISHED" ? postUrl(siteUrl, post.slug) : null;
    // A published post is dated by when it went live; a draft by when it was last touched.
    const when =
      post.status === "PUBLISHED" && post.published_at
        ? tBlog("row.published", { when: formatRelativeTime(post.published_at, locale) })
        : post.updated_at
          ? tBlog("row.edited", { when: formatRelativeTime(post.updated_at, locale) })
          : null;
    return {
      post,
      name: (
        <Link
          href={href}
          className="studio-focus text-studio-ink hover:text-studio-blue inline-flex min-h-10 items-center rounded-[4px] text-[15px] leading-[1.6] font-bold [overflow-wrap:anywhere]"
        >
          <bdi>{post.title}</bdi>
        </Link>
      ),
      summary: post.summary && (
        <span
          className="text-studio-muted line-clamp-2 text-[13px] leading-[1.7] [overflow-wrap:anywhere]"
          dir="auto"
        >
          {post.summary}
        </span>
      ),
      when,
      length: (
        <>
          {tBlog("row.minutes", { count: post.reading_minutes })}
          {post.author_name && (
            <>
              {" · "}
              <bdi>{post.author_name}</bdi>
            </>
          )}
        </>
      ),
      status: <PostStatusChip status={post.status} />,
      actions: (
        <>
          {url !== null && <StudioCopyLink url={url} title={post.title} />}
          <StudioButton
            kind="soft"
            size="sm"
            icon={canManage ? Pencil : undefined}
            href={href}
            aria-label={tCourses(canManage ? "editNamed" : "openNamed", { title: post.title })}
          >
            {canManage ? tCourses("edit") : tTools("open")}
          </StudioButton>
          <StudioMenu
            label={tCourses("menu", { title: post.title })}
            groups={[
              url !== null
                ? [
                    {
                      icon: ExternalLink,
                      label: tTools("openOnSite"),
                      onClick: () => void window.open(url, "_blank", "noreferrer"),
                    },
                  ]
                : [],
              canManage
                ? [
                    post.status === "PUBLISHED"
                      ? {
                          icon: Undo2,
                          label: tBlog("row.unpublish"),
                          onClick: () => onStatus(post, "DRAFT"),
                        }
                      : {
                          icon: Rocket,
                          label: t("publish"),
                          onClick: () => onStatus(post, "PUBLISHED"),
                        },
                  ]
                : [],
              canManage
                ? [
                    {
                      icon: Trash2,
                      label: tBlog("delete"),
                      destructive: true,
                      onClick: () => onDelete(post),
                    },
                  ]
                : [],
            ]}
          />
        </>
      ),
    };
  });

  return (
    <>
      <StudioList className="px-4 md:hidden" data-testid="studio-blog-cards">
        {cells.map(({ post, name, summary, when, length, status, actions }) => (
          <li key={post.id} className="grid grid-cols-1 gap-2 py-3.5">
            <div className="flex items-start gap-3">
              <PostThumb url={post.cover_image_path} />
              <div className="min-w-0 flex-1">
                {name}
                {summary}
              </div>
            </div>
            <p className="text-studio-muted text-[13px] leading-[1.7]">
              {when !== null && `${when} · `}
              {length}
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              {status}
              <span className="ms-auto flex items-center gap-1">{actions}</span>
            </div>
          </li>
        ))}
      </StudioList>

      <div className="hidden md:block" data-testid="studio-blog-table">
        <StudioTable
          caption={tBlog("title")}
          head={
            <>
              <StudioTh className={STUDIO_CELL}>{t("post")}</StudioTh>
              <StudioTh className={STUDIO_CELL}>{t("statusLabel")}</StudioTh>
              <StudioTh className={STUDIO_CELL}>{t("when")}</StudioTh>
              <StudioTh className={STUDIO_CELL}>
                <span className="sr-only">{tTools("actions")}</span>
              </StudioTh>
            </>
          }
        >
          {cells.map(({ post, name, summary, when, length, status, actions }) => (
            <StudioTr key={post.id}>
              <StudioTd className={STUDIO_CELL}>
                <span className="flex min-w-[15rem] items-center gap-3.5">
                  <PostThumb url={post.cover_image_path} />
                  <span className="min-w-0">
                    {name}
                    {summary}
                  </span>
                </span>
              </StudioTd>
              <StudioTd className={STUDIO_CELL}>{status}</StudioTd>
              <StudioTd className={STUDIO_CELL}>
                <span className="block whitespace-nowrap">{when ?? "—"}</span>
                <span className="text-studio-muted block text-[13px]">{length}</span>
              </StudioTd>
              <StudioTd className={STUDIO_CELL}>
                <span className="flex items-center justify-end gap-1">{actions}</span>
              </StudioTd>
            </StudioTr>
          ))}
        </StudioTable>
      </div>
    </>
  );
}

function PostThumb({ url }: { url: string | null }) {
  return url !== null ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt=""
      loading="lazy"
      className="bg-studio-sunken mt-1 aspect-[1.62] w-[78px] shrink-0 rounded-[7px] object-cover"
    />
  ) : (
    <span
      aria-hidden
      className="bg-studio-tint text-studio-blue-ink mt-1 flex aspect-[1.62] w-[78px] shrink-0 items-center justify-center rounded-[7px]"
    >
      <Newspaper className="size-5" strokeWidth={1.7} />
    </span>
  );
}

/** A new post: only its title. The writing starts on its own page, which opens next. */
function CreatePostDialog({
  busy,
  error,
  onClose,
  onCreate,
}: {
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onCreate: (title: string) => void;
}) {
  const t = useTranslations("studio.blog");
  const tForm = useTranslations("blog.form");
  const formId = useId();
  const [title, setTitle] = useState("");
  const unsaved = useUnsavedDialog(title.trim() !== "" && !busy, onClose);
  const ready = !busy && title.trim() !== "";

  return (
    <StudioDialog
      open
      onClose={unsaved.close}
      title={tForm("newTitle")}
      description={t("createHint")}
      footer={
        unsaved.asking ? (
          unsaved.actions
        ) : (
          <>
            <StudioButton kind="quiet" onClick={unsaved.close} disabled={busy}>
              {tForm("cancel")}
            </StudioButton>
            <StudioButton
              kind="primary"
              type="submit"
              form={formId}
              disabled={!ready}
              data-testid="create-post"
            >
              {tForm("create")}
            </StudioButton>
          </>
        )
      }
    >
      <form
        id={formId}
        className="grid grid-cols-1 gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) onCreate(title);
        }}
      >
        {unsaved.note}
        {error !== null && <StudioNote tone="bad">{error}</StudioNote>}
        <StudioField label={t("title")}>
          {(field) => (
            <input
              {...field}
              autoFocus
              required
              maxLength={255}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t("titlePlaceholder")}
              className={fieldClass}
            />
          )}
        </StudioField>
      </form>
    </StudioDialog>
  );
}
