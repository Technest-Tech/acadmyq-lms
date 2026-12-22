"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import {
  ApiError,
  createBlogPost,
  deleteBlogPost,
  getBlogPost,
  getBlogSummary,
  listBlogPosts,
  setBlogPostStatus,
  updateBlogPost,
  type BlogPostDetail,
  type BlogPostInput,
  type BlogPostRow,
  type BlogPostStatus,
  type BlogSummary,
} from "@/lib/api";
import { useFlash, type Flash } from "./use-flash";

/**
 * The blog of a course site: the list of posts, and one post being written. The school's pages
 * (blog-manager.tsx, blog-post-editor.tsx) and the studio's (studio/blog) are drawings of this.
 */

export type PostStatusFilter = "all" | BlogPostStatus;

/** Says why something did not go through. The school's pages show the server's own words. */
type Explain = (error: unknown) => string;

/** The public address of the blog itself, or null while the client has no site handle yet. */
export function blogUrl(siteUrl: string | null): string | null {
  return siteUrl === null ? null : `${siteUrl.replace(/\/+$/, "")}/blog`;
}

/** The public address of one post, or null while the client has no site handle yet. */
export function postUrl(siteUrl: string | null, slug: string): string | null {
  const blog = blogUrl(siteUrl);
  return blog === null ? null : `${blog}/${slug}`;
}

/** The address is ASCII-dash by contract (the API's regex): fold as you type, so Save never fails on a space. */
export function foldSlug(text: string): string {
  return text
    .toLowerCase()
    .replace(/\s+/g, "-")
    .replace(/[^a-z0-9-]/g, "");
}

export function useBlogList({
  onCreated,
  explain,
}: {
  /** The post exists: open it. A post is nothing until it has a body. */
  onCreated: (postId: string) => void;
  explain?: Explain;
}) {
  const t = useTranslations("blog");
  const { can } = useAuth();
  const { flash: alert, show: showAlert, dismiss: dismissAlert } = useFlash();
  const [rows, setRows] = useState<BlogPostRow[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<BlogSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [filter, setFilter] = useState<PostStatusFilter>("all");
  const [search, setSearch] = useState("");
  const [refreshToken, setRefreshToken] = useState(0);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<BlogPostRow | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);

  const refresh = useCallback(() => setRefreshToken((n) => n + 1), []);
  const why: Explain = explain ?? ((e) => (e instanceof Error ? e.message : t("alerts.failed")));

  useEffect(() => {
    void getBlogSummary()
      .then(setSummary)
      .catch(() => {});
  }, [refreshToken]);

  useEffect(() => {
    setLoading(true);
    const handle = setTimeout(() => {
      const mine = ++request.current;
      void listBlogPosts({
        pageSize: 100,
        search: search.trim() || undefined,
        filter: filter === "all" ? undefined : { status: filter },
      })
        .then((res) => {
          // A slower answer to a filter the person already left is dropped.
          if (mine !== request.current) return;
          setRows(res.rows);
          setTotal(res.total);
          setLoadFailed(false);
        })
        .catch(() => {
          if (mine !== request.current) return;
          setLoadFailed(true);
          showAlert("error", t("alerts.failed"));
        })
        .finally(() => {
          if (mine === request.current) setLoading(false);
        });
    }, 250);
    return () => clearTimeout(handle);
  }, [filter, search, refreshToken, t, showAlert]);

  async function create(title: string) {
    setBusy(true);
    try {
      const { postId } = await createBlogPost(title.trim());
      onCreated(postId);
    } catch (e) {
      showAlert("error", why(e));
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    try {
      await deleteBlogPost(deleting.id);
      setDeleting(null);
      refresh();
      showAlert("success", t("alerts.deleted"));
    } catch {
      showAlert("error", t("alerts.failed"));
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(post: BlogPostRow, status: BlogPostStatus) {
    try {
      await setBlogPostStatus(post.id, status);
      refresh();
      showAlert("success", t(status === "PUBLISHED" ? "alerts.published" : "alerts.unpublished"));
    } catch (e) {
      showAlert("error", why(e));
    }
  }

  return {
    canManage: can("course.manage"),
    rows,
    total,
    summary,
    loading,
    loadFailed,
    refresh,
    filter,
    setFilter,
    search,
    setSearch,
    filtered: search.trim() !== "" || filter !== "all",
    clearFilters: () => {
      setSearch("");
      setFilter("all");
    },
    creating,
    openCreate: () => setCreating(true),
    closeCreate: () => setCreating(false),
    create,
    deleting,
    askDelete: setDeleting,
    cancelDelete: () => setDeleting(null),
    confirmDelete,
    changeStatus,
    busy,
    alert,
    dismissAlert,
  };
}

export interface PostDraft {
  title: string;
  excerpt: string;
  author_name: string;
  slug: string;
  content_html: string;
  /** A freshly uploaded cover, not yet saved. `undefined` = untouched. */
  cover_media_asset_id?: string | null;
}

function draftOf(post: BlogPostDetail): PostDraft {
  return {
    title: post.title,
    excerpt: post.excerpt ?? "",
    author_name: post.author_name ?? "",
    slug: post.slug,
    content_html: post.content_html,
  };
}

/**
 * One post. One save for all of it, and publishing saves first, so "publish" never ships an older
 * version than the one on screen. An article is long work: what was typed while a save was on its way
 * stays unsaved, and is never written over by the answer.
 */
export function useBlogPost(
  postId: string,
  {
    say,
    explain,
  }: { say: (variant: Flash["variant"], message: string) => void; explain?: Explain },
) {
  const t = useTranslations("blog");
  const { can } = useAuth();
  const [post, setPost] = useState<BlogPostDetail | null>(null);
  const [siteUrl, setSiteUrl] = useState<string | null>(null);
  const [draft, setDraft] = useState<PostDraft | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [coverBusy, setCoverBusy] = useState(false);
  const [notFound, setNotFound] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  // Counts edits, so a save can tell whether anything was typed after it left.
  const edits = useRef(0);
  const why: Explain = explain ?? ((e) => (e instanceof Error ? e.message : t("alerts.failed")));

  useEffect(() => {
    let alive = true;
    setLoadFailed(false);
    void getBlogPost(postId)
      .then((res) => {
        if (!alive) return;
        setPost(res.post);
        setSiteUrl(res.site_url);
        setDraft(draftOf(res.post));
      })
      .catch((e) => {
        if (!alive) return;
        if (e instanceof ApiError && (e.status === 404 || e.status === 403)) setNotFound(true);
        else setLoadFailed(true);
      });
    return () => {
      alive = false;
    };
  }, [postId, attempt]);

  function patch(next: Partial<PostDraft>) {
    setDraft((d) => (d === null ? d : { ...d, ...next }));
    // The uploader reports null while a picture is on its way: that is nothing to save yet.
    if ("cover_media_asset_id" in next && next.cover_media_asset_id === null) return;
    edits.current += 1;
    setDirty(true);
  }

  /** Resolves to whether the save landed. */
  async function save(): Promise<boolean> {
    const d = draft;
    if (d === null || post === null) return false;
    const version = edits.current;
    setSaving(true);
    try {
      const input: BlogPostInput = {
        title: d.title.trim(),
        excerpt: d.excerpt.trim() || null,
        author_name: d.author_name.trim() || null,
        content_html: d.content_html,
        ...(d.slug !== post.slug ? { slug: d.slug } : {}),
        // Only a cover that actually landed: the uploader reports null mid-pick and on failure,
        // and a present-but-null key means "remove the cover" to the API.
        ...(typeof d.cover_media_asset_id === "string"
          ? { cover_media_asset_id: d.cover_media_asset_id }
          : {}),
      };
      const res = await updateBlogPost(post.id, input);
      setPost((p) => (p === null ? p : { ...p, ...res.post, excerpt: input.excerpt ?? null }));
      // The server may have adjusted the slug (taken → suffixed); show what it actually saved,
      // unless it was typed over meanwhile.
      setDraft((cur) =>
        cur === null
          ? cur
          : {
              ...cur,
              slug: cur.slug === d.slug ? res.post.slug : cur.slug,
              cover_media_asset_id:
                cur.cover_media_asset_id === d.cover_media_asset_id
                  ? undefined
                  : cur.cover_media_asset_id,
            },
      );
      if (edits.current === version) setDirty(false);
      return true;
    } catch (e) {
      say("error", why(e));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function changeStatus(status: BlogPostStatus): Promise<boolean> {
    if (post === null) return false;
    if (dirty && !(await save())) return false;
    setSaving(true);
    try {
      const res = await setBlogPostStatus(post.id, status);
      setPost((p) => (p === null ? p : { ...p, ...res.post }));
      say("success", t(status === "PUBLISHED" ? "alerts.published" : "alerts.unpublished"));
      return true;
    } catch (e) {
      say("error", why(e));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function remove(): Promise<boolean> {
    if (post === null) return false;
    setSaving(true);
    try {
      await deleteBlogPost(post.id);
      setDirty(false);
      return true;
    } catch {
      say("error", t("alerts.failed"));
      setSaving(false);
      return false;
    }
  }

  return {
    canManage: can("course.manage"),
    post,
    siteUrl,
    draft,
    patch,
    dirty,
    saving,
    coverBusy,
    setCoverBusy,
    notFound,
    loadFailed,
    reload: () => setAttempt((n) => n + 1),
    save,
    changeStatus,
    remove,
  };
}

/** Ctrl/⌘+S saves; the browser's "Save page" dialog is never what a writer meant. */
export function useSaveShortcut(onSave: () => void) {
  const latest = useRef(onSave);
  useEffect(() => {
    latest.current = onSave;
  });
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        latest.current();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
