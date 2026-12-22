"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { deleteCode, generateCodes, listCodes, listCourses, updateCode, type AccessCode, type CourseRow } from "@/lib/api";
import { courseError } from "./course-errors";

/**
 * The access codes of a course site: the list, and the form that issues new ones. The school's codes
 * page (codes-manager.tsx) and the studio's (studio/codes/codes-screen.tsx) draw them differently
 * and read them from here.
 */

/** Whether a code can still be redeemed by someone new, and if not, what stopped it first. */
export type CodeState = "active" | "inactive" | "expired" | "used";

/** The server's own order of refusal (Learner\RedemptionController): switched off, out of date, used up. */
export function codeState(code: AccessCode, now: number = Date.now()): CodeState {
  if (!code.is_active) return "inactive";
  if (code.expires_at !== null && new Date(code.expires_at).getTime() < now) return "expired";
  if (code.max_redemptions !== null && code.redemptions_count >= code.max_redemptions) return "used";
  return "active";
}

export function useAccessCodes({
  enabled = true,
  onFailed,
}: {
  /** False for someone who may not manage codes: nothing is asked. */
  enabled?: boolean;
  /** The list could not be read, or a change to a code did not go through. */
  onFailed?: () => void;
} = {}) {
  const [codes, setCodes] = useState<AccessCode[]>([]);
  /** Null until known, and when the courses could not be read. */
  const [courses, setCourses] = useState<CourseRow[] | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [token, setToken] = useState(0);
  /** The code being switched or deleted. */
  const [busy, setBusy] = useState<string | null>(null);
  const { copied, copy } = useCopyText();

  const failedCallback = useRef(onFailed);
  useEffect(() => {
    failedCallback.current = onFailed;
  });

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setLoading(true);
    Promise.all([
      listCodes(),
      // The codes are worth showing to someone whose role cannot list the courses.
      listCourses({ pageSize: 100 }).then(
        (r) => r.rows,
        () => null,
      ),
    ])
      .then(([list, rows]) => {
        if (!alive) return;
        setCodes(list.codes);
        setCourses(rows);
        setFailed(false);
      })
      .catch(() => {
        if (!alive) return;
        setFailed(true);
        failedCallback.current?.();
      })
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [enabled, token]);

  const refresh = useCallback(() => setToken((n) => n + 1), []);

  async function change(code: AccessCode, act: () => Promise<unknown>): Promise<boolean> {
    setBusy(code.id);
    try {
      await act();
      refresh();
      return true;
    } catch {
      failedCallback.current?.();
      return false;
    } finally {
      setBusy(null);
    }
  }

  // The endpoint returns every code in one call, so the search runs here.
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q === "") return codes;
    return codes.filter(
      (c) =>
        c.code.toLowerCase().includes(q) ||
        (c.label?.toLowerCase().includes(q) ?? false) ||
        c.course_titles.some((title) => title.toLowerCase().includes(q)),
    );
  }, [codes, search]);

  const stats = useMemo(
    () => ({
      total: codes.length,
      /** Switched on, whatever their date and uses say. */
      active: codes.filter((c) => c.is_active).length,
      /** Codes someone new can still use. */
      valid: codes.filter((c) => codeState(c) === "active").length,
      redeemed: codes.reduce((n, c) => n + c.redemptions_count, 0),
    }),
    [codes],
  );

  return {
    codes,
    courses,
    visible,
    stats,
    loading,
    failed,
    search,
    setSearch,
    refresh,
    busy,
    copied,
    copy,
    /** Switch a code off, or on again. */
    toggle: (code: AccessCode) => change(code, () => updateCode(code.id, { is_active: !code.is_active })),
    /** Delete a code for good. Who used it keeps their courses. */
    remove: (code: AccessCode) => change(code, () => deleteCode(code.id)),
    exportCsv: () => downloadCsv(codes),
  };
}

/** Copy a text, and say which one was copied for a moment. */
export function useCopyText(): { copied: string | null; copy: (text: string) => void } {
  const [copied, setCopied] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timer.current !== null) clearTimeout(timer.current);
    },
    [],
  );
  const copy = useCallback((text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopied(text);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(null), 1800);
  }, []);
  return { copied, copy };
}

/** Every code as a CSV file. The mark at its start is what makes Excel read Arabic titles. */
export function codesCsv(codes: AccessCode[]): string {
  const quoted = (text: string) => `"${text.replaceAll('"', '""')}"`;
  const lines = codes.map((c) =>
    [
      c.code,
      quoted(c.course_titles.join("; ")),
      c.redemptions_count,
      c.max_redemptions ?? "",
      c.expires_at ?? "",
      c.is_active ? "yes" : "no",
    ].join(","),
  );
  return `\ufeff${["code,courses,uses,max,expires,active", ...lines].join("\n")}`;
}

function downloadCsv(codes: AccessCode[]) {
  const url = URL.createObjectURL(new Blob([codesCsv(codes)], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "access-codes.csv";
  a.click();
  URL.revokeObjectURL(url);
}

/** How many learners one code lets in. */
export type CodeUses = "once" | "limited" | "unlimited";

export const MAX_CODES = 500;
const MAX_USES = 100_000;

/**
 * The form that issues codes: which courses, how many codes, how many learners per code, a last day
 * and a label. The numbers are kept as typed, so a field can be emptied and typed again.
 */
export function useIssueCodes({
  initialCount,
  onIssued,
}: {
  initialCount: number;
  onIssued: (codes: string[]) => void;
}) {
  const t = useTranslations("courses");
  const [picked, setPicked] = useState<string[]>([]);
  const [count, setCount] = useState(String(initialCount));
  const [uses, setUses] = useState<CodeUses>("once");
  const [limit, setLimit] = useState("");
  const [expires, setExpires] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ready = picked.length > 0 && within(count, MAX_CODES) && (uses !== "limited" || within(limit, MAX_USES));

  async function submit() {
    if (busy) return;
    if (picked.length === 0) {
      setError(t("codes.form.pickCourse"));
      return;
    }
    if (!ready) return;
    setBusy(true);
    setError(null);
    try {
      const res = await generateCodes({
        course_ids: picked,
        count: Number(count),
        max_redemptions: uses === "once" ? 1 : uses === "limited" ? Number(limit) : null,
        expires_at: expires || null,
        label: label.trim() || null,
      });
      onIssued(res.codes.map((c) => c.code));
    } catch (e) {
      setError(courseError(e, t));
    } finally {
      setBusy(false);
    }
  }

  return {
    picked,
    togglePick: (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])),
    count,
    setCount,
    uses,
    setUses,
    limit,
    setLimit,
    expires,
    setExpires,
    label,
    setLabel,
    busy,
    error,
    ready,
    submit,
  };
}

/** A whole number from 1 to `max`. */
function within(text: string, max: number): boolean {
  return /^\d+$/.test(text) && Number(text) >= 1 && Number(text) <= max;
}
