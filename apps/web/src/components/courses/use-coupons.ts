"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useMemo, useState } from "react";
import {
  createCoupon,
  deleteCoupon,
  listCoupons,
  listCourses,
  updateCoupon,
  type Coupon,
  type CourseRow,
} from "@/lib/api";
import { courseError } from "./course-errors";
import { priceToMinor } from "./form-bits";

/** The coupons of a course site: the list, and the form that makes one or changes it. */
export function useCoupons({ enabled = true }: { enabled?: boolean } = {}) {
  const t = useTranslations("courses");
  const [coupons, setCoupons] = useState<Coupon[]>([]);
  const [currency, setCurrency] = useState("EGP");
  /** Null until known, and when the courses could not be read. */
  const [courses, setCourses] = useState<CourseRow[] | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [failed, setFailed] = useState(false);
  /** Why the last change to a coupon did not go through. */
  const [problem, setProblem] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [token, setToken] = useState(0);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    setLoading(true);
    Promise.all([
      listCoupons(),
      listCourses({ pageSize: 100 }).then(
        (r) => r.rows,
        () => null,
      ),
    ])
      .then(([list, rows]) => {
        if (!alive) return;
        setCoupons(list.coupons);
        setCurrency(list.currency);
        setCourses(rows);
        setFailed(false);
      })
      .catch(() => alive && setFailed(true))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [enabled, token]);

  const refresh = useCallback(() => {
    setProblem(null);
    setToken((n) => n + 1);
  }, []);

  async function change(act: () => Promise<unknown>): Promise<void> {
    setBusy(true);
    setProblem(null);
    try {
      await act();
      refresh();
    } catch (e) {
      setProblem(courseError(e, t));
    } finally {
      setBusy(false);
    }
  }

  // The endpoint returns every coupon in one call, so the search runs here.
  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q === "") return coupons;
    return coupons.filter(
      (c) => c.code.toLowerCase().includes(q) || (c.course_title?.toLowerCase().includes(q) ?? false),
    );
  }, [coupons, search]);

  return {
    coupons,
    visible,
    currency,
    courses,
    loading,
    failed,
    problem,
    search,
    setSearch,
    refresh,
    busy,
    /** Switch a coupon off, or on again. */
    toggle: (coupon: Coupon) => change(() => updateCoupon(coupon.id, { is_active: !coupon.is_active })),
    /** Delete a coupon for good. The orders that used it keep their price. */
    remove: (coupon: Coupon) => change(() => deleteCoupon(coupon.id)),
  };
}

const MAX_USES = 100_000;

/**
 * One coupon's form: a new one, or a change to `coupon`. The code of a coupon that exists stays as
 * it is: it has been printed, posted and read out. Numbers are kept as typed.
 */
export function useCouponForm({
  coupon,
  timeZone,
  onSaved,
}: {
  coupon: Coupon | null;
  /** The academy's clock: the last day is a day there. */
  timeZone: string | undefined;
  onSaved: () => void;
}) {
  const t = useTranslations("courses");
  const lastDay = coupon?.ends_at ? dayIn(coupon.ends_at, timeZone) : "";
  const [code, setCode] = useState(coupon?.code ?? "");
  const [kind, setKind] = useState<Coupon["kind"]>(coupon?.kind ?? "PERCENT");
  const [value, setValue] = useState(
    coupon === null ? "" : String(coupon.kind === "PERCENT" ? coupon.value : coupon.value / 100),
  );
  const [courseId, setCourseId] = useState(coupon?.course_id ?? "");
  const [endsOn, setEndsOn] = useState(lastDay);
  const [maxUses, setMaxUses] = useState(coupon?.max_uses ? String(coupon.max_uses) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const amount = kind === "PERCENT" ? (whole(value) ? Number(value) : 0) : priceToMinor(value);
  const ready =
    /^[\p{L}\p{N}_-]{3,40}$/u.test(code) &&
    amount >= 1 &&
    (kind === "AMOUNT" || amount <= 100) &&
    (maxUses === "" || (whole(maxUses) && Number(maxUses) >= 1 && Number(maxUses) <= MAX_USES));

  async function submit() {
    if (busy || !ready) return;
    setBusy(true);
    setError(null);
    const input = {
      kind,
      value: amount,
      course_id: courseId === "" ? null : courseId,
      max_uses: maxUses === "" ? null : Number(maxUses),
      // Sent back only when it was changed, so saving something else never moves the last moment.
      ...(endsOn !== lastDay ? { ends_at: endsOn === "" ? null : endsOn } : {}),
    };
    try {
      await (coupon === null ? createCoupon({ code, ...input }) : updateCoupon(coupon.id, input));
      onSaved();
    } catch (e) {
      setError(courseError(e, t));
      setBusy(false);
    }
  }

  return {
    code,
    /** Capitals and no spaces, as the server keeps it. */
    setCode: (text: string) => setCode(text.replace(/\s+/g, "").toUpperCase()),
    kind,
    /** 20 percent is not 20 pounds: the number is typed again. */
    setKind: (next: Coupon["kind"]) => {
      if (next === kind) return;
      setKind(next);
      setValue("");
    },
    value,
    setValue,
    courseId,
    setCourseId,
    endsOn,
    setEndsOn,
    maxUses,
    setMaxUses,
    busy,
    error,
    ready,
    submit,
  };
}

const whole = (text: string) => /^\d+$/.test(text);

/** The calendar day a moment falls on, as a date field writes it. */
function dayIn(iso: string, timeZone: string | undefined): string {
  const parts = new Intl.DateTimeFormat("en", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(new Date(iso))
    .reduce<Record<string, string>>((all, part) => ({ ...all, [part.type]: part.value }), {});
  return `${parts.year}-${parts.month}-${parts.day}`;
}
