"use client";

import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import {
  addSection,
  ApiError,
  deleteCourse,
  deleteLesson,
  deleteSection,
  getCourse,
  reorderLessons,
  reorderSections,
  setCourseStatus,
  updateCourse,
  updateSection,
  type CourseDetail,
  type CourseLevel,
  type CourseStatus,
} from "@/lib/api";
import { courseError } from "./course-errors";
import { courseSaleNotice } from "./sale-notice";
import type { StatusChangedKey } from "./use-courses-list";
import { useFlash } from "./use-flash";

/** The course's own fields as the editor holds them: every one a value, saved together. */
export interface CourseForm {
  title: string;
  subtitle: string;
  description: string;
  price_minor: number;
  /** The price before the discount; null for none. */
  compare_at_minor: number | null;
  /** How this course may be unlocked (docs/lms/10 §1): checkout, access codes, or both. */
  checkout_enabled: boolean;
  code_enabled: boolean;
  /**
   * The sales half of the course (docs/lms/09 §4). All optional: a course with none of it set
   * renders exactly as it does today, minus the blocks nobody wrote.
   */
  level: "" | CourseLevel;
  category: string;
  outcomes: string[];
  requirements: string[];
  audience: string[];
}

const BLANK: CourseForm = {
  title: "",
  subtitle: "",
  description: "",
  price_minor: 0,
  compare_at_minor: null,
  checkout_enabled: true,
  code_enabled: true,
  level: "",
  category: "",
  outcomes: [],
  requirements: [],
  audience: [],
};

function formOf(course: CourseDetail["course"]): CourseForm {
  return {
    title: course.title,
    subtitle: course.subtitle ?? "",
    description: course.description ?? "",
    price_minor: course.price_minor,
    compare_at_minor: course.compare_at_minor ?? null,
    checkout_enabled: course.checkout_enabled ?? true,
    code_enabled: course.code_enabled ?? true,
    level: course.level ?? "",
    category: course.category ?? "",
    outcomes: course.outcomes ?? [],
    requirements: course.requirements ?? [],
    audience: course.audience ?? [],
  };
}

const lines = (values: string[]) => values.map((v) => v.trim()).filter(Boolean);

/** The list with one item moved, or null when there is nothing to move. */
export function movedItem<T>(items: readonly T[], from: number, to: number): T[] | null {
  if (from === to || from < 0 || to < 0 || from >= items.length || to >= items.length) return null;
  const next = [...items];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item as T);
  return next;
}

/**
 * Everything the course editor knows and does, whoever draws it: the school's `CourseEditor` and the
 * studio's `StudioCourseEditor` are two views of this one hook.
 *
 * Two kinds of change live here. The course's own fields (`form`) wait for "save". The content
 * (sections, lessons, their order) and the status are saved the moment they change. The second kind
 * reads the course again, and that read never touches a field the person has typed in and not saved.
 */
export function useCourseEditor(courseId: string) {
  const t = useTranslations("courses");
  const router = useRouter();
  const { can } = useAuth();
  const canManage = can("course.manage");
  const { flash: alert, show: showAlert, dismiss: dismissAlert } = useFlash(3500);

  const [data, setData] = useState<CourseDetail | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const [form, setForm] = useState<CourseForm>(BLANK);
  const [dirty, setDirty] = useState(false);
  /** Goes up each time the fields are filled from the server: the `key` of a field that seeds once. */
  const [formSeed, setFormSeed] = useState(0);
  // A newly uploaded cover, held until the form is saved (null = leave the current one).
  const [coverAssetId, setCoverAssetId] = useState<string | null>(null);
  const [coverUploading, setCoverUploading] = useState(false);
  const [confirm, setConfirm] = useState<{ message: string; run: () => Promise<void> } | null>(null);

  const dataRef = useRef<CourseDetail | null>(null);
  const dirtyRef = useRef(false);
  const edits = useRef(0);
  const loads = useRef(0);
  const lastSeed = useRef("");
  // New orders are sent one after the other, so the last one on screen is the last one stored.
  const orders = useRef<Promise<void>>(Promise.resolve());
  const orderVersion = useRef(0);

  const show = useCallback((next: CourseDetail) => {
    dataRef.current = next;
    setData(next);
  }, []);

  const load = useCallback(
    async ({ quiet = false }: { quiet?: boolean } = {}) => {
      const mine = ++loads.current;
      try {
        for (;;) {
          await orders.current;
          const version = orderVersion.current;
          const next = await getCourse(courseId);
          if (mine !== loads.current) return;
          // Something was moved while this was on its way: it still shows the order before that.
          if (version !== orderVersion.current) continue;

          show(next);
          setNotFound(false);
          setLoadFailed(false);
          if (!dirtyRef.current) {
            const fresh = formOf(next.course);
            setForm(fresh);
            setCoverAssetId(null);
            // The same values again (a re-read while a video is processed) rebuild no field: one
            // that is being looked at keeps its cursor.
            const seed = JSON.stringify(fresh);
            if (seed !== lastSeed.current) {
              lastSeed.current = seed;
              setFormSeed((n) => n + 1);
            }
          }
          return;
        }
      } catch (e) {
        if (mine !== loads.current) return;
        // With the course already on screen a failed re-read takes nothing away, least of all what
        // the person was typing.
        if (dataRef.current !== null) {
          if (!quiet) showAlert("error", t("alerts.failed"));
        } else if (e instanceof ApiError && (e.status === 404 || e.status === 403)) {
          setNotFound(true);
        } else {
          setLoadFailed(true);
        }
      }
    },
    [courseId, show, showAlert, t],
  );

  useEffect(() => {
    void load();
    return () => {
      loads.current += 1;
    };
  }, [load]);

  function markDirty() {
    edits.current += 1;
    dirtyRef.current = true;
    setDirty(true);
  }

  function patchForm(patch: Partial<CourseForm>) {
    setForm((current) => ({ ...current, ...patch }));
    markDirty();
  }

  function setCover(assetId: string | null) {
    setCoverAssetId(assetId);
    if (assetId !== null) markDirty();
  }

  /** Resolves to whether the save landed, so a caller can stop before moving on. */
  async function saveDetails(): Promise<boolean> {
    const version = edits.current;
    setBusy(true);
    try {
      await updateCourse(courseId, {
        title: form.title.trim(),
        subtitle: form.subtitle.trim() || null,
        description: form.description.trim() || null,
        price_minor: form.price_minor,
        compare_at_minor: form.compare_at_minor,
        checkout_enabled: form.checkout_enabled,
        code_enabled: form.code_enabled,
        level: form.level === "" ? null : form.level,
        category: form.category.trim() || null,
        // Blank rows are dropped server-side too; trimming here keeps the form honest about what
        // it is about to save.
        outcomes: lines(form.outcomes),
        requirements: lines(form.requirements),
        audience: lines(form.audience),
        // Only sent when a new image was uploaded: omitting it leaves the existing cover alone.
        ...(coverAssetId !== null ? { cover_media_asset_id: coverAssetId } : {}),
      });
      // Typed while the save was on its way: that part is still unsaved.
      if (edits.current === version) {
        dirtyRef.current = false;
        setDirty(false);
      }
      void load();
      showAlert("success", t("alerts.saved"));
      return true;
    } catch {
      showAlert("error", t("alerts.failed"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  // The way out of "this course has no way to be bought": the payment methods page. Whatever the
  // owner typed here is saved first, so the trip there and back costs them nothing.
  async function openPayments() {
    if (canManage && dirtyRef.current) {
      // Unsaved edits that cannot be saved right now would be lost by leaving: stay and say so.
      if (!form.title.trim() || coverUploading) {
        showAlert("error", t("editor.saveFirst"));
        return;
      }
      if (!(await saveDetails())) return;
    }
    router.push("/lms/payments");
  }

  async function changeStatus(status: CourseStatus, successKey: StatusChangedKey): Promise<boolean> {
    setBusy(true);
    try {
      await setCourseStatus(courseId, status);
      void load();
      showAlert("success", t(successKey));
      return true;
    } catch (e) {
      showAlert("error", courseError(e, t));
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** One change to the outline, then the course as the server now has it. */
  async function changeOutline(run: () => Promise<unknown>): Promise<boolean> {
    setBusy(true);
    try {
      await run();
      void load();
      return true;
    } catch {
      showAlert("error", t("alerts.failed"));
      return false;
    } finally {
      setBusy(false);
    }
  }

  /** Resolves to the new section's id, or null when it was not created. */
  async function createSection(title: string): Promise<string | null> {
    let id: string | null = null;
    await changeOutline(async () => {
      id = (await addSection(courseId, title.trim())).sectionId;
    });
    return id;
  }

  const renameSection = (id: string, title: string) =>
    changeOutline(() => updateSection(courseId, id, title.trim()));

  /** Show a new order at once and store it behind; if it was not stored, show what the server has. */
  function storeOrder(next: CourseDetail, send: () => Promise<unknown>) {
    show(next);
    orderVersion.current += 1;
    orders.current = orders.current.then(send).then(
      () => undefined,
      () => {
        showAlert("error", t("alerts.failed"));
        void load({ quiet: true });
      },
    );
  }

  function moveSection(from: number, to: number) {
    const current = dataRef.current;
    const sections = current && movedItem(current.sections, from, to);
    if (!current || !sections) return;
    storeOrder({ ...current, sections }, () =>
      reorderSections(
        courseId,
        sections.map((s) => s.id),
      ),
    );
  }

  /** Within its own section: an order is stored one section at a time. */
  function moveLesson(sectionId: string, from: number, to: number) {
    const current = dataRef.current;
    const lessons = movedItem(current?.sections.find((s) => s.id === sectionId)?.lessons ?? [], from, to);
    if (!current || !lessons) return;
    storeOrder(
      { ...current, sections: current.sections.map((s) => (s.id === sectionId ? { ...s, lessons } : s)) },
      () =>
        reorderLessons(
          courseId,
          sectionId,
          lessons.map((l) => l.id),
        ),
    );
  }

  const askDeleteSection = (id: string) =>
    setConfirm({
      message: t("confirm.deleteSection"),
      run: async () => {
        await deleteSection(courseId, id);
        void load();
      },
    });

  const askDeleteLesson = (id: string) =>
    setConfirm({
      message: t("confirm.deleteLesson"),
      run: async () => {
        await deleteLesson(courseId, id);
        void load();
      },
    });

  const askDeleteCourse = () =>
    setConfirm({
      message: t("confirm.deleteCourse"),
      run: async () => {
        await deleteCourse(courseId);
        router.push("/lms/courses");
      },
    });

  async function runConfirm() {
    if (!confirm) return;
    setBusy(true);
    try {
      await confirm.run();
      setConfirm(null);
    } catch {
      showAlert("error", t("alerts.failed"));
    } finally {
      setBusy(false);
    }
  }

  const lessonCount = data?.sections.reduce((n, s) => n + s.lessons.length, 0) ?? 0;

  return {
    canManage,
    data,
    notFound,
    loadFailed,
    refresh: load,
    busy,
    alert,
    showAlert,
    dismissAlert,

    form,
    patchForm,
    dirty,
    formSeed,
    setCover,
    coverUploading,
    setCoverUploading,
    /** Can the fields be saved as they stand (whether or not there is anything to save)? */
    canSave: form.title.trim() !== "" && !coverUploading,
    saveDetails,
    openPayments,

    lessonCount,
    /** The API refuses to publish an empty course; the button says so before it is pressed. */
    canPublish: lessonCount > 0,
    // The server's rule (CourseSale), repeated for guidance only: the API is what refuses.
    saleNotice: data === null ? null : courseSaleNotice(data.course),
    changeStatus,

    createSection,
    renameSection,
    moveSection,
    moveLesson,

    confirm,
    askDeleteSection,
    askDeleteLesson,
    askDeleteCourse,
    cancelConfirm: () => setConfirm(null),
    runConfirm,
  };
}

export type CourseEditorState = ReturnType<typeof useCourseEditor>;
