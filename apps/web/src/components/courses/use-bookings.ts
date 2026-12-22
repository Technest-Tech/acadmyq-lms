"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import {
  createBookingForm,
  deleteBookingForm,
  deleteBookingRequest,
  getBookingRequest,
  getBookingSummary,
  listBookingForms,
  listBookingRequests,
  updateBookingForm,
  updateBookingRequest,
  type BookingForm,
  type BookingFormInput,
  type BookingRequestDetail,
  type BookingRequestRow,
  type BookingStatus,
  type BookingSummary,
} from "@/lib/api";
import { useFlash } from "./use-flash";

/**
 * Booking requests and the forms they come from (docs/lms/13). The school's page
 * (bookings-manager.tsx) and the studio's (studio/bookings) are drawings of this.
 */

export type BookingView = "requests" | "forms";
/** "open" is everything still owed something: new, contacted or confirmed. */
export type BookingTab = "open" | "all" | BookingStatus;

const PAGE_SIZE = 25;

/** Says why something did not go through. The school's page shows the server's own words. */
type Explain = (error: unknown) => string;

/** The one-line "what about" of a request: the course, else the client's choice. */
export function requestDetail(r: BookingRequestRow): string | null {
  const parts = [r.course_title, r.choice].filter((v): v is string => Boolean(v));
  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * The visitor's preferred slot, formatted but never converted: it is a wall-clock wish in the
 * academy's own time, so it is parsed as a LOCAL date (no `Z`) and printed as such.
 */
export function formatPreferred(r: BookingRequestRow, locale: string): string {
  if (!r.preferred_date) return "";
  const [y, m, d] = r.preferred_date.split("-").map(Number);
  const [hh, mm] = (r.preferred_time ?? "").split(":").map(Number);
  const date = new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1, hh || 0, mm || 0);
  const day = date.toLocaleDateString(locale, { weekday: "short", day: "numeric", month: "short" });
  return r.preferred_time
    ? `${day} · ${date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" })}`
    : day;
}

/**
 * A `wa.me` link for a number as a visitor typed it. wa.me wants the full international number in
 * digits; most visitors of these sites type a local Egyptian mobile ("010…"), which is unambiguous
 * enough to complete ("2010…"). Anything else is passed through as digits.
 */
export function bookingWhatsappHref(phone: string, text?: string): string | null {
  let digits = phone.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  else if (/^01[0125]\d{8}$/.test(digits)) digits = `2${digits}`;
  if (digits.length < 6) return null;
  return `https://wa.me/${digits}${text ? `?text=${encodeURIComponent(text)}` : ""}`;
}

export type BookingPresetKey = "consultation" | "course";

/**
 * The two shapes every client so far has asked for, one click each. They are only starting points:
 * the name, the questions and the copy are all editable before saving.
 */
export function bookingPresets(
  words: Record<BookingPresetKey, { title: string; description: string }>,
  forms: BookingForm[],
): { key: BookingPresetKey; input: BookingFormInput }[] {
  const taken = new Set(forms.map((f) => f.slug));
  return [
    {
      key: "consultation",
      input: {
        ...words.consultation,
        // A readable address out of the box: an Arabic name would otherwise transliterate into
        // something like /book/ahgz-astshar.
        slug: taken.has("consultation") ? undefined : "consultation",
        ask_date: true,
        ask_course: false,
      },
    },
    {
      key: "course",
      input: {
        ...words.course,
        slug: taken.has("book-a-course") ? undefined : "book-a-course",
        ask_course: true,
        ask_date: false,
      },
    },
  ];
}

export function useBookings({ explain }: { explain?: Explain } = {}) {
  const t = useTranslations("bookings");
  const { can } = useAuth();
  const { flash: alert, show: showAlert, dismiss: dismissAlert } = useFlash(3500);

  const [view, setView] = useState<BookingView>("requests");
  const [summary, setSummary] = useState<BookingSummary | null>(null);
  const [forms, setForms] = useState<BookingForm[] | null>(null);
  const [formsFailed, setFormsFailed] = useState(false);
  const [siteUrl, setSiteUrl] = useState<string | null>(null);
  const [rows, setRows] = useState<BookingRequestRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [tab, setTab] = useState<BookingTab>("open");
  const [search, setSearch] = useState("");
  const [formId, setFormId] = useState("");
  const [page, setPage] = useState(1);
  const [refreshToken, setRefreshToken] = useState(0);
  const [editing, setEditing] = useState<BookingForm | "new" | null>(null);
  const [preset, setPreset] = useState<BookingFormInput | null>(null);
  const [deletingForm, setDeletingForm] = useState<BookingForm | null>(null);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);

  const refresh = useCallback(() => setRefreshToken((n) => n + 1), []);
  const onError = useCallback(() => showAlert("error", t("alerts.failed")), [showAlert, t]);
  const why: Explain = explain ?? ((e) => (e instanceof Error ? e.message : t("alerts.failed")));

  const query = useMemo(
    () => ({
      search: search.trim() || undefined,
      filter: {
        ...(tab === "open" ? { open: "1" } : {}),
        ...(tab !== "open" && tab !== "all" ? { status: tab } : {}),
        ...(formId ? { form_id: formId } : {}),
      },
      sort: "-created_at",
    }),
    [search, tab, formId],
  );

  useEffect(() => {
    const handle = setTimeout(() => {
      const mine = ++request.current;
      setLoading(true);
      listBookingRequests({ ...query, page, pageSize: PAGE_SIZE })
        .then((r) => {
          // A slower answer to a filter the person already left is dropped.
          if (mine !== request.current) return;
          setLoadFailed(false);
          const last = Math.max(1, Math.ceil(r.total / PAGE_SIZE));
          // The last request of the last page was moved or deleted: that page is no longer there.
          if (r.rows.length === 0 && page > last) {
            setPage(last);
            return;
          }
          setRows(r.rows);
          setTotal(r.total);
        })
        .catch(() => {
          if (mine !== request.current) return;
          setLoadFailed(true);
          onError();
        })
        .finally(() => {
          if (mine === request.current) setLoading(false);
        });
    }, 200);
    return () => clearTimeout(handle);
  }, [query, page, refreshToken, onError]);

  useEffect(() => {
    getBookingSummary()
      .then(setSummary)
      .catch(() => undefined);
    listBookingForms()
      .then((r) => {
        setForms(r.forms);
        setSiteUrl(r.site_url);
        setFormsFailed(false);
      })
      .catch(() => {
        setForms((shown) => shown ?? []);
        setFormsFailed(true);
      });
  }, [refreshToken]);

  // A filter change invalidates the page number — page 3 of a different result set is nonsense.
  useEffect(() => setPage(1), [query]);

  async function saveForm(input: BookingFormInput) {
    setBusy(true);
    try {
      if (editing === "new") {
        await createBookingForm(input);
        showAlert("success", t("alerts.created"));
      } else if (editing) {
        await updateBookingForm(editing.id, input);
        showAlert("success", t("alerts.saved"));
      }
      setEditing(null);
      setPreset(null);
      refresh();
    } catch (e) {
      showAlert("error", why(e));
    } finally {
      setBusy(false);
    }
  }

  async function toggleForm(form: BookingForm) {
    try {
      await updateBookingForm(form.id, { status: form.status === "ACTIVE" ? "HIDDEN" : "ACTIVE" });
      refresh();
      showAlert("success", t(form.status === "ACTIVE" ? "alerts.hidden" : "alerts.shown"));
    } catch {
      onError();
    }
  }

  async function confirmDeleteForm() {
    if (!deletingForm) return;
    setBusy(true);
    try {
      await deleteBookingForm(deletingForm.id);
      if (formId === deletingForm.id) setFormId("");
      setDeletingForm(null);
      refresh();
      showAlert("success", t("alerts.formDeleted"));
    } catch {
      onError();
    } finally {
      setBusy(false);
    }
  }

  return {
    canManage: can("booking.manage"),
    view,
    setView,
    summary,
    /** Null until the first answer; empty after a first answer that never came (`formsFailed`). */
    forms,
    formsFailed,
    siteUrl,
    rows,
    total,
    page,
    setPage,
    pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    loading,
    loadFailed,
    refresh,
    tab,
    setTab,
    search,
    setSearch,
    formId,
    setFormId,
    /** Every request one form ever brought. */
    showRequestsOf: (form: BookingForm) => {
      setFormId(form.id);
      setTab("all");
      setView("requests");
    },
    editing,
    preset,
    startForm: (input: BookingFormInput | null) => {
      setPreset(input);
      setEditing("new");
    },
    editForm: setEditing,
    closeForm: () => {
      setEditing(null);
      setPreset(null);
    },
    saveForm,
    toggleForm,
    deletingForm,
    askDeleteForm: setDeletingForm,
    cancelDeleteForm: () => setDeletingForm(null),
    confirmDeleteForm,
    busy,
    alert,
    showAlert,
    dismissAlert,
    onError,
  };
}

/** One request, opened: move it along, and write down what was agreed. */
export function useBookingRequest(
  requestId: string,
  {
    onChanged,
    onDeleted,
    onError,
  }: {
    onChanged: (what: "status" | "note") => void;
    onDeleted: () => void;
    onError: () => void;
  },
) {
  const { session } = useAuth();
  const [request, setRequest] = useState<BookingRequestDetail | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const failed = useRef(onError);
  useEffect(() => {
    failed.current = onError;
  });

  useEffect(() => {
    let alive = true;
    setLoadFailed(false);
    getBookingRequest(requestId)
      .then((r) => {
        if (!alive) return;
        setRequest(r.request);
        setNote(r.request.staff_note ?? "");
      })
      .catch(() => {
        if (!alive) return;
        setLoadFailed(true);
        failed.current();
      });
    return () => {
      alive = false;
    };
  }, [requestId, attempt]);

  async function save(input: { status?: BookingStatus; staff_note?: string | null }) {
    if (!request) return;
    setBusy(true);
    try {
      const res = await updateBookingRequest(request.id, input);
      // The answer carries no name, but whoever pressed is who acted on it last.
      const me = session?.user.fullName;
      setRequest({
        ...request,
        ...res.request,
        handled_by_name: me ?? request.handled_by_name,
      });
      onChanged(input.status ? "status" : "note");
    } catch {
      onError();
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!request) return;
    setBusy(true);
    try {
      await deleteBookingRequest(request.id);
      onDeleted();
    } catch {
      onError();
      setBusy(false);
    }
  }

  return {
    request,
    loadFailed,
    reload: () => setAttempt((n) => n + 1),
    busy,
    note,
    setNote,
    noteDirty: request !== null && note.trim() !== (request.staff_note ?? ""),
    setStatus: (status: BookingStatus) => save({ status }),
    saveNote: () => save({ staff_note: note.trim() || null }),
    remove,
  };
}

export interface BookingFormDraft {
  title: string;
  slug: string;
  description: string;
  ask_email: boolean;
  ask_course: boolean;
  ask_date: boolean;
  ask_message: boolean;
  choice_label: string;
  choices: string[];
  show_in_nav: boolean;
  show_on_home: boolean;
  live: boolean;
  submit_label: string;
  success_message: string;
}

/** The form about the form: what it asks, what it says and where it shows. */
export function useBookingFormDraft(form: BookingForm | null, preset: BookingFormInput | null) {
  const [initial] = useState<BookingFormDraft>(() => {
    const seed: BookingFormInput = form ?? preset ?? {};
    return {
      title: seed.title ?? "",
      slug: seed.slug ?? "",
      description: seed.description ?? "",
      ask_email: seed.ask_email ?? true,
      ask_course: seed.ask_course ?? false,
      ask_date: seed.ask_date ?? false,
      ask_message: seed.ask_message ?? true,
      choice_label: seed.choice_label ?? "",
      choices: seed.choices ?? [],
      show_in_nav: seed.show_in_nav ?? true,
      show_on_home: seed.show_on_home ?? true,
      live: (seed.status ?? "ACTIVE") === "ACTIVE",
      submit_label: seed.submit_label ?? "",
      success_message: seed.success_message ?? "",
    };
  });
  const [draft, setDraft] = useState(initial);
  const slugValid = draft.slug === "" || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(draft.slug);

  return {
    draft,
    patch: (next: Partial<BookingFormDraft>) => setDraft((d) => ({ ...d, ...next })),
    slugValid,
    ready: draft.title.trim().length >= 2 && slugValid,
    dirty: JSON.stringify(draft) !== JSON.stringify(initial),
    input: (): BookingFormInput => ({
      title: draft.title.trim(),
      // Blank on a new form = let the API derive one from the name.
      ...(draft.slug !== "" ? { slug: draft.slug } : {}),
      description: draft.description.trim() || null,
      ask_email: draft.ask_email,
      ask_course: draft.ask_course,
      ask_date: draft.ask_date,
      ask_message: draft.ask_message,
      choice_label: draft.choice_label.trim() || null,
      choices: draft.choices.map((c) => c.trim()).filter(Boolean),
      show_in_nav: draft.show_in_nav,
      show_on_home: draft.show_on_home,
      status: draft.live ? "ACTIVE" : "HIDDEN",
      submit_label: draft.submit_label.trim() || null,
      success_message: draft.success_message.trim() || null,
    }),
  };
}

/** The address as it is typed: a space becomes a dash. */
export const typedSlug = (text: string) => text.toLowerCase().replace(/\s+/g, "-");
