"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import {
  createCourse,
  deleteCourse,
  getCourseSummary,
  listCourses,
  setCourseStatus,
  type CourseRow,
  type CourseStatus,
  type CourseSummary,
} from "@/lib/api";
import { courseError } from "./course-errors";
import { useFlash } from "./use-flash";

export type CourseStatusFilter = "all" | CourseStatus;

export interface NewCourse {
  title: string;
  subtitle: string;
  description: string;
  price_minor: number;
  cover_media_asset_id: string | null;
}

/** The success lines a status change can end with (`courses.alerts.*`). */
export type StatusChangedKey = "alerts.published" | "alerts.unpublished" | "alerts.archived";

/** How many courses one read asks for: the list has no pages, a search narrows it. */
const PAGE_SIZE = 100;

/**
 * Everything the courses list does, whoever draws it: the school's `CoursesManager` and the studio's
 * `StudioCoursesScreen` are two views of this one hook. Reads, the filter and search, creating,
 * deleting, moving a course between its statuses, and what is said after each.
 *
 * `onCreated` takes over once a course was created (the studio opens its editor). Without it the
 * list is read again and says so.
 */
export function useCoursesList({ onCreated }: { onCreated?: (courseId: string) => void } = {}) {
  const t = useTranslations("courses");
  const { can } = useAuth();
  const canManage = can("course.manage");
  const { flash: alert, show: showAlert, dismiss: dismissAlert } = useFlash();

  const [rows, setRows] = useState<CourseRow[]>([]);
  const [total, setTotal] = useState(0);
  const [summary, setSummary] = useState<CourseSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [filter, setFilter] = useState<CourseStatusFilter>("all");
  const [search, setSearch] = useState("");
  const [refreshToken, setRefreshToken] = useState(0);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<CourseRow | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);

  const refresh = useCallback(() => setRefreshToken((n) => n + 1), []);

  // `?new=1` (the studio's "create course" button) opens the form at once. The mark is taken off the
  // address, so a reload or the back button does not open it again.
  useEffect(() => {
    if (!canManage || !new URLSearchParams(window.location.search).has("new")) return;
    setCreating(true);
    window.history.replaceState(window.history.state, "", window.location.pathname);
  }, [canManage]);

  // Summary (unfiltered counts), independent of the list filter.
  useEffect(() => {
    void getCourseSummary()
      .then(setSummary)
      .catch(() => {});
  }, [refreshToken]);

  // The list, refetched (server-side filtered) when filter/search change; search is debounced.
  useEffect(() => {
    // From the first keystroke, not from the request: until then an empty list is not an answer.
    setLoading(true);
    const handle = setTimeout(() => {
      const mine = ++request.current;
      void listCourses({
        pageSize: PAGE_SIZE,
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

  async function create(input: NewCourse) {
    setBusy(true);
    try {
      const { courseId } = await createCourse({
        title: input.title.trim(),
        subtitle: input.subtitle.trim() || null,
        description: input.description.trim() || null,
        price_minor: input.price_minor,
        cover_media_asset_id: input.cover_media_asset_id,
      });
      if (onCreated !== undefined) {
        // On the way to another page: the form stays closed to a second press until it is gone.
        onCreated(courseId);
        return;
      }
      setCreating(false);
      refresh();
      showAlert("success", t("alerts.created"));
      setBusy(false);
    } catch {
      showAlert("error", t("alerts.failed"));
      setBusy(false);
    }
  }

  async function confirmDelete() {
    if (!deleting) return;
    setBusy(true);
    try {
      await deleteCourse(deleting.id);
      setDeleting(null);
      refresh();
      showAlert("success", t("alerts.deleted"));
    } catch {
      showAlert("error", t("alerts.failed"));
    } finally {
      setBusy(false);
    }
  }

  // Lifecycle actions straight from a card's menu (publish, unpublish, archive, restore) without a
  // round-trip through the editor. The API rejects publishing a course with no lessons, so the menu
  // disables Publish for empty courses and this surfaces any other failure as an alert.
  async function changeStatus(course: CourseRow, status: CourseStatus, successKey: StatusChangedKey) {
    try {
      await setCourseStatus(course.id, status);
      refresh();
      showAlert("success", t(successKey));
    } catch (e) {
      showAlert("error", courseError(e, t));
    }
  }

  return {
    canManage,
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
    dismissAlert,
  };
}
