"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import {
  addProductFile,
  ApiError,
  createProduct,
  deleteProduct,
  deleteProductFile,
  getProduct,
  getProductSummary,
  listProducts,
  reorderProductFiles,
  setProductStatus,
  updateProduct,
  updateProductFile,
  type CourseStatus,
  type ProductDetail,
  type ProductFile,
  type ProductFileInput,
  type ProductInput,
  type ProductRow,
  type ProductSummary,
} from "@/lib/api";
import { movedItem } from "./use-course-editor";
import { useFlash, type Flash } from "./use-flash";

/**
 * The books of a course site: the shelf, and one book with its files. The school's page
 * (books-manager.tsx) and the studio's (studio/books) draw them differently and read them from here.
 */

export type BookStatusFilter = "all" | CourseStatus;

/** Says why something did not go through. The school's page shows the server's own words. */
export type Explain = (error: unknown) => string;

/** What the browser should offer to pick for a book file: PDFs first, then the rest. */
export const BOOK_FILE_ACCEPT =
  ".pdf,.epub,.mobi,.doc,.docx,.zip,.txt,.md,application/pdf,application/epub+zip,text/plain";

export function useBooksList({
  onCreated,
  explain,
}: {
  /** A book was created and still needs its files: open it. */
  onCreated: (productId: string) => void;
  explain?: Explain;
}) {
  const t = useTranslations("books");
  const { can } = useAuth();
  const { flash: alert, show: showAlert, dismiss: dismissAlert } = useFlash();

  const [rows, setRows] = useState<ProductRow[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<ProductSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [filter, setFilter] = useState<BookStatusFilter>("all");
  const [search, setSearch] = useState("");
  const [refreshToken, setRefreshToken] = useState(0);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<ProductRow | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);

  const refresh = useCallback(() => setRefreshToken((n) => n + 1), []);
  const why: Explain = explain ?? ((e) => (e instanceof Error ? e.message : t("alerts.failed")));

  useEffect(() => {
    void getProductSummary()
      .then(setSummary)
      .catch(() => {});
  }, [refreshToken]);

  useEffect(() => {
    setLoading(true);
    const handle = setTimeout(() => {
      const mine = ++request.current;
      void listProducts({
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

  async function create(input: {
    title: string;
    price_minor: number;
    cover_media_asset_id: string | null;
  }) {
    setBusy(true);
    try {
      const { productId } = await createProduct({ ...input, title: input.title.trim() });
      setCreating(false);
      refresh();
      onCreated(productId);
    } catch (e) {
      showAlert("error", why(e));
    } finally {
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    try {
      await deleteProduct(deleting.id);
      setDeleting(null);
      refresh();
      showAlert("success", t("alerts.deleted"));
    } catch {
      showAlert("error", t("alerts.failed"));
    } finally {
      setBusy(false);
    }
  }

  async function changeStatus(
    book: ProductRow,
    status: CourseStatus,
    successKey: StatusChangedKey,
  ) {
    try {
      await setProductStatus(book.id, status);
      refresh();
      showAlert("success", t(successKey));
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
    /** Is anything narrowing the list? Then "nothing here" means "nothing matches". */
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
    showAlert,
    dismissAlert,
  };
}

/** The success lines a status change can end with (`books.alerts.*`). */
export type StatusChangedKey =
  | "alerts.published"
  | "alerts.unpublished"
  | "alerts.archived"
  | "alerts.restored";

/**
 * One book. Two halves that save apart: its own fields (`form`) wait for "save", while its files are
 * live, so an upload is never lost to a forgotten button.
 */
export function useBookEditor(
  productId: string,
  {
    say,
    explain,
  }: { say: (variant: Flash["variant"], message: string) => void; explain?: Explain },
) {
  const t = useTranslations("books");
  const { can } = useAuth();
  const [product, setProduct] = useState<ProductDetail | null>(null);
  const [files, setFiles] = useState<ProductFile[]>([]);
  const [form, setForm] = useState<ProductInput | null>(null);
  const [dirty, setDirty] = useState(false);
  /** Goes up each time the fields are filled from the server: the `key` of a field that seeds once. */
  const [formSeed, setFormSeed] = useState(0);
  const [notFound, setNotFound] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [fileBusy, setFileBusy] = useState(false);
  const edits = useRef(0);
  const dirtyRef = useRef(false);
  const loads = useRef(0);

  const why: Explain = explain ?? ((e) => (e instanceof Error ? e.message : t("alerts.failed")));

  const load = useCallback(async () => {
    const mine = ++loads.current;
    setLoadFailed(false);
    try {
      const res = await getProduct(productId);
      if (mine !== loads.current) return;
      setProduct(res.product);
      setFiles(res.files);
      // What the person is typing is never replaced by a re-read.
      if (!dirtyRef.current) {
        setForm({
          title: res.product.title,
          description: res.product.description ?? "",
          price_minor: res.product.price_minor,
          compare_at_minor: res.product.compare_at_minor ?? null,
        });
        setFormSeed((n) => n + 1);
      }
    } catch (e) {
      if (mine !== loads.current) return;
      if (e instanceof ApiError && (e.status === 404 || e.status === 403)) setNotFound(true);
      else setLoadFailed(true);
      say("error", t("alerts.failed"));
    }
  }, [productId, say, t]);

  useEffect(() => {
    void load();
    return () => {
      loads.current += 1;
    };
  }, [load]);

  function patch(next: Partial<ProductInput>) {
    setForm((f) => (f === null ? f : { ...f, ...next }));
    // The uploader reports null while a picture is on its way: that is nothing to save yet.
    if ("cover_media_asset_id" in next && next.cover_media_asset_id === null) return;
    edits.current += 1;
    dirtyRef.current = true;
    setDirty(true);
  }

  /** Resolves to whether the save landed. */
  async function save(): Promise<boolean> {
    if (form === null) return false;
    const version = edits.current;
    setSaving(true);
    try {
      // Dropped from the spread, then re-added only when it holds a real asset id (see below).
      const { cover_media_asset_id: cover, ...rest } = form;
      await updateProduct(productId, {
        ...rest,
        description: form.description?.trim() || null,
        // Send the cover key ONLY when a new image actually landed. The uploader reports `null`
        // while a pick is in flight and again if it fails, and the API reads a present-but-null key
        // as "clear the cover", so passing it through would delete the existing cover on a failed
        // upload, which is a worse outcome than the retry the user was about to make.
        ...(typeof cover === "string" ? { cover_media_asset_id: cover } : {}),
      });
      // Typed while the save was on its way: that part is still unsaved.
      if (edits.current === version) {
        dirtyRef.current = false;
        setDirty(false);
      }
      say("success", t("alerts.saved"));
      return true;
    } catch (e) {
      say("error", why(e));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function changeStatus(
    status: CourseStatus,
    successKey: StatusChangedKey,
  ): Promise<boolean> {
    setSaving(true);
    try {
      await setProductStatus(productId, status);
      say("success", t(successKey));
      void load();
      return true;
    } catch (e) {
      say("error", why(e));
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function remove(): Promise<boolean> {
    setSaving(true);
    try {
      await deleteProduct(productId);
      return true;
    } catch {
      say("error", t("alerts.failed"));
      return false;
    } finally {
      setSaving(false);
    }
  }

  /** Every file mutation funnels through here so the list always re-renders from the server. */
  async function mutateFiles(run: () => Promise<{ files: ProductFile[] }>): Promise<boolean> {
    setFileBusy(true);
    try {
      setFiles((await run()).files);
      return true;
    } catch (e) {
      say("error", why(e));
      return false;
    } finally {
      setFileBusy(false);
    }
  }

  return {
    canManage: can("course.manage"),
    product,
    files,
    form,
    patch,
    dirty,
    formSeed,
    notFound,
    loadFailed,
    reload: load,
    saving,
    save,
    changeStatus,
    remove,

    fileBusy,
    addFile: (input: ProductFileInput) => mutateFiles(() => addProductFile(productId, input)),
    updateFile: (id: string, input: ProductFileInput) =>
      mutateFiles(() => updateProductFile(productId, id, input)),
    removeFile: (id: string) => mutateFiles(() => deleteProductFile(productId, id)),
    moveFile: async (from: number, to: number): Promise<boolean> => {
      // The API rewrites positions from the array, so the whole order is sent: a partial list would
      // renumber the rest.
      const next = movedItem(files, from, to);
      if (next === null) return false;
      return mutateFiles(() =>
        reorderProductFiles(
          productId,
          next.map((f) => f.id),
        ),
      );
    },
  };
}

export type BookEditorState = ReturnType<typeof useBookEditor>;
