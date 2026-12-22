"use client";

import {
  Award,
  BookOpen,
  CalendarClock,
  GraduationCap,
  HardDrive,
  Layers,
  Loader2,
  ShieldAlert,
  SlidersHorizontal,
  Ticket,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { StatTile } from "@/components/admin/stat-tile";
import { StatusChip, type ChipTone } from "@/components/admin/status-chip";
import { Th, TR_HEAD } from "@/components/admin/table";
import { useAuth } from "@/components/auth-provider";
import { AlertBanner } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { useToast, type ToastApi } from "@/components/ui/toast";
import {
  ApiError,
  getLmsAcademy,
  renewClientModule,
  setLmsCourseStatus,
  setLmsLearnerStatus,
  setLmsLimits,
  type LmsAcademyDetail,
  type LmsCourseStatus,
  type LmsLimits,
  type SubscriptionState,
} from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";
import { capPct, capTone, fmtBytes } from "./lms-format";
import { CourseStatusBadge } from "./lms-status";

/** The three caps a Super Admin can override per client, in the order the form shows them. */
const LIMIT_KEYS = ["maxCourses", "maxLearners", "maxStorageGb"] as const;
type LimitKey = (typeof LIMIT_KEYS)[number];

/** The API's `code` for a refusal at the client's cap (402) — see App\Services\Lms\Capacity. */
const LIMIT_CODES = ["course_limit_reached", "learner_limit_reached"];

/**
 * Surface the API's own validation message when it has one, else a generic per-action failure. A
 * refusal at the client's cap gets `atLimit` instead: the API's text for it is written for the
 * client's owner ("upgrade your plan"), not for the Super Admin who can simply raise the cap.
 */
function reportError(
  toast: ToastApi,
  e: unknown,
  fallback: string,
  atLimit?: string,
  notPurchasable?: string,
  contentNotReady?: string,
) {
  const code = e instanceof ApiError ? (e.body as { code?: string } | undefined)?.code : undefined;
  if (atLimit && code && LIMIT_CODES.includes(code)) {
    toast.error(atLimit);
    return;
  }
  // A paid course with no live payment method and no codes is not published by anyone
  // (App\Services\Lms\CourseSale) — said in the admin's language, not the API's English.
  if (notPurchasable && code === "course_not_purchasable") {
    toast.error(notPurchasable);
    return;
  }
  // Nor is a course whose lessons all wait on a video that is processing or failed.
  if (contentNotReady && code === "course_content_not_ready") {
    toast.error(contentNotReady);
    return;
  }
  const message = e instanceof ApiError && e.message ? e.message : fallback;
  toast.error(message);
}

/**
 * The client page's "Course platform" tab — shown only for a client that holds the LMS module. What
 * the course site holds (courses, learners, storage against its caps) and the controls that belong
 * to the course platform alone: capacity caps, course takedown, learner blocking.
 *
 * The module's own lifecycle (trial, price, pause) is the Subscription tab's, and the site's
 * address is the Settings tab's — one writer per fact, so neither is repeated here. The one
 * exception is the paid period: its end, an "ended, not renewed" flag and the renew button sit
 * here, because this is where a lapsed course platform is looked at.
 */
export function ClientLmsTab({ clientId }: { clientId: string }) {
  const academyId = clientId;
  const t = useTranslations("adminLms");
  const locale = useLocale();
  const { can } = useAuth();

  const [detail, setDetail] = useState<LmsAcademyDetail | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState(false);

  const load = useCallback(async () => {
    setError(false);
    try {
      setDetail(await getLmsAcademy(academyId));
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) setNotFound(true);
      else setError(true);
    }
  }, [academyId]);

  useEffect(() => {
    if (!can("platform.manage")) return;
    void load();
  }, [can, load]);

  if (!can("platform.manage")) {
    return <p className="text-muted-foreground text-sm">{t("noPermission")}</p>;
  }

  const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleDateString(locale, { dateStyle: "medium" }) : "—");

  return (
    <div className="w-full space-y-5" role="tabpanel" data-testid="client-lms-tab">
      {notFound ? (
        <AlertBanner variant="error" message={t("detail.notFound")} />
      ) : detail === null ? (
        error ? (
          <AlertBanner variant="error" message={t("loadError")} />
        ) : (
          <div className="bg-muted h-40 animate-pulse rounded-2xl" aria-hidden />
        )
      ) : (
        <>
          {error && <AlertBanner variant="error" message={t("loadError")} />}

          {/* Headline statistics */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <StatTile
              icon={BookOpen}
              label={t("detail.statCourses")}
              value={
                <span className="text-emerald-600">
                  {`${formatNumber(detail.stats.courses_published, locale)} / ${formatNumber(detail.stats.courses_total, locale)}`}
                </span>
              }
              sub={t("detail.publishedOfTotal")}
            />
            <StatTile icon={Layers} label={t("totals.lessons")} value={formatNumber(detail.stats.lessons, locale)} />
            <StatTile
              icon={Users}
              label={t("totals.learners")}
              value={formatNumber(detail.stats.learners, locale)}
              sub={t("detail.activeLearners", { count: formatNumber(detail.stats.active_learners, locale) })}
            />
            <StatTile
              icon={GraduationCap}
              label={t("detail.statEnrollments")}
              value={formatNumber(detail.stats.active_enrollments, locale)}
              sub={t("detail.ofTotal", { total: formatNumber(detail.stats.enrollments, locale) })}
            />
            <StatTile
              icon={Ticket}
              label={t("detail.statCodes")}
              value={formatNumber(detail.stats.redeemed_codes, locale)}
              sub={t("detail.activeCodes", { count: formatNumber(detail.stats.active_codes, locale) })}
            />
            <StatTile
              icon={HardDrive}
              label={t("totals.storage")}
              value={fmtBytes(detail.stats.storage_bytes)}
              sub={storageSub(detail, t)}
              subTone={
                detail.storage?.state === "full" ? "crit" : detail.storage?.state === "near" ? "warn" : "neutral"
              }
              testId="lms-storage-tile"
            />
          </div>

          {/* Secondary numbers — quieter than the headline tiles but worth surfacing. */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <MiniStat icon={Award} label={t("detail.statCertificates")} value={formatNumber(detail.stats.certificates, locale)} />
            <MiniStat icon={Layers} label={t("detail.statCompletedLessons")} value={formatNumber(detail.stats.completed_lessons, locale)} />
            <MiniStat icon={BookOpen} label={t("detail.statQuizAttempts")} value={formatNumber(detail.stats.quiz_attempts, locale)} />
            <MiniStat
              icon={ShieldAlert}
              label={t("detail.statMediaFailed")}
              value={formatNumber(detail.stats.media_failed, locale)}
              tone={detail.stats.media_failed > 0 ? "text-rose-600" : undefined}
            />
          </div>

          {detail.period && <PeriodCard period={detail.period} clientId={clientId} onRenewed={load} />}

          {/* Controls */}
          <LimitsCard
            key={JSON.stringify(detail.academy.lms_overrides)}
            detail={detail}
            academyId={academyId}
            onSaved={setDetail}
          />

          <CoursesCard detail={detail} academyId={academyId} onChanged={load} />
          <LearnersCard detail={detail} academyId={academyId} onChanged={load} />

          {/* Recent enrolments */}
          <section className="bg-card rounded-xl shadow-sm ring-1 ring-foreground/[0.06]">
            <div className="border-b px-5 py-4">
              <h2 className="text-sm font-semibold">{t("detail.recentTitle")}</h2>
            </div>
            {detail.recent_enrollments.length === 0 ? (
              <p className="text-muted-foreground px-5 py-8 text-center text-sm">{t("detail.recentEmpty")}</p>
            ) : (
              <ul className="divide-y">
                {detail.recent_enrollments.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-3 px-5 py-2.5 text-sm">
                    <span className="min-w-0 truncate">
                      <span className="font-medium">{e.learner_name}</span>
                      <span className="text-muted-foreground"> · {e.course_title}</span>
                    </span>
                    <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{fmtDate(e.enrolled_at)}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

/**
 * Under the storage figure: the cap, and — from 80% of it — how close the client is. At the cap
 * its uploads are refused; past it (a finished video can weigh more than its upload) says by how much.
 */
function storageSub(detail: LmsAcademyDetail, t: ReturnType<typeof useTranslations>): string {
  const gb = detail.academy.lms_limits.maxStorageGb;
  if (gb == null) return t("detail.uncapped");
  const cap = `${gb} GB`;
  const usage = detail.storage;
  if (usage?.state === "full") {
    return (usage.over_bytes ?? 0) > 0
      ? t("detail.storageOver", { cap, over: fmtBytes(usage.over_bytes ?? 0) })
      : t("detail.storageFull", { cap, percent: usage.percent ?? 100 });
  }
  if (usage?.state === "near") return t("detail.storageNear", { cap, percent: usage.percent ?? 0 });
  return t("detail.ofCap", { cap });
}

const PERIOD_TONE: Record<SubscriptionState, ChipTone> = {
  active: "good",
  trial: "warn",
  trial_ended: "crit",
  ended: "crit",
  paused: "neutral",
};

/**
 * The paid period that governs the course platform: when it ends, a flag once it ended without a
 * renewal, the latest renewals, and the renew button (Super Admin with billing rights, paid periods
 * only — the API refuses a trial or a paused module).
 *
 * One reference is made when the confirmation opens and is sent again on a retry, so a double click
 * or a timed-out request that did land adds one period, not two. A typed payment reference (the
 * receipt number, say) replaces it and is just as safe to send twice.
 */
function PeriodCard({
  period,
  clientId,
  onRenewed,
}: {
  period: NonNullable<LmsAcademyDetail["period"]>;
  clientId: string;
  onRenewed: () => Promise<void>;
}) {
  const t = useTranslations("adminLms.detail.period");
  const locale = useLocale();
  const toast = useToast();
  const { can } = useAuth();
  const [confirming, setConfirming] = useState<{ ref: string; typed: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const { standing } = period;
  const fmtDate = (s: string | null) => (s ? new Date(s).toLocaleDateString(locale, { dateStyle: "medium" }) : "—");
  const paid = standing.state === "active" || standing.state === "ended";
  const canRenew = paid && can("academy_billing.manage");
  const interval = standing.interval ?? period.renewals[0]?.billing_interval ?? null;

  const open = () => setConfirming({ ref: crypto.randomUUID(), typed: "" });

  const renew = async () => {
    if (!confirming) return;
    const reference = confirming.typed.trim() || confirming.ref;
    setBusy(true);
    try {
      const result = await renewClientModule(clientId, period.module, reference);
      toast.success(result.replayed ? t("replayed") : t("renewed", { date: fmtDate(result.renewal.period_end) }));
      setConfirming(null);
      await onRenewed();
    } catch (e) {
      // The confirmation stays open with the same reference: trying again cannot add a second period.
      const code = e instanceof ApiError ? (e.body as { code?: string } | undefined)?.code : undefined;
      if (code === "renewal_not_paid") toast.error(t("notPaidHint"));
      else reportError(toast, e, t("failed"));
    } finally {
      setBusy(false);
    }
  };

  const endLine = !standing.ends_at
    ? t("noEnd")
    : standing.state === "trial"
      ? t("trialEnds", { date: fmtDate(standing.ends_at) })
      : standing.state === "trial_ended"
        ? t("trialEnded", { date: fmtDate(standing.ends_at) })
        : t("endsOn", { date: fmtDate(standing.ends_at) });

  return (
    <section className="bg-card rounded-xl p-5 shadow-sm ring-1 ring-foreground/[0.06]" data-testid="lms-period-card">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <CalendarClock className="text-muted-foreground size-4" aria-hidden />
        <h2 className="text-sm font-semibold">{t("title")}</h2>
        <StatusChip tone={PERIOD_TONE[standing.state]} dot>
          <span data-testid="lms-period-state" data-state={standing.state}>
            {t(`state.${standing.state}`)}
          </span>
        </StatusChip>
        {interval && <span className="text-muted-foreground text-xs">{t(`interval.${interval}`)}</span>}
      </div>

      {standing.state === "ended" ? (
        <div data-testid="lms-period-ended">
          <AlertBanner variant="error" message={t("endedFlag", { date: fmtDate(standing.since) })} />
        </div>
      ) : (
        <p className="text-sm" data-testid="lms-period-end">
          {endLine}
        </p>
      )}

      {!paid && <p className="text-muted-foreground mt-2 text-xs">{t("notPaidHint")}</p>}

      {canRenew &&
        (confirming === null ? (
          <div className="mt-4">
            <Button size="sm" onClick={open} data-testid="lms-period-renew">
              {t("renew")}
            </Button>
          </div>
        ) : (
          <div className="bg-muted/40 mt-4 space-y-3 rounded-lg border p-3 text-sm" data-testid="lms-period-confirm">
            <p>
              {standing.state === "ended" || !standing.ends_at
                ? t("confirmLate", { interval: interval ?? "other" })
                : t("confirmEarly", { interval: interval ?? "other", date: fmtDate(standing.ends_at) })}
            </p>
            <div>
              <label htmlFor="lms-period-reference" className="mb-1 block text-xs font-medium">
                {t("reference")}
              </label>
              <input
                id="lms-period-reference"
                value={confirming.typed}
                maxLength={120}
                onChange={(e) => setConfirming((c) => (c ? { ...c, typed: e.target.value } : c))}
                placeholder={t("referencePlaceholder")}
                className="bg-background w-full max-w-xs rounded-lg border px-3 py-1.5 text-sm"
                data-testid="lms-period-reference"
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => setConfirming(null)} disabled={busy}>
                {t("cancel")}
              </Button>
              <Button size="sm" onClick={() => void renew()} disabled={busy} data-testid="lms-period-confirm-renew">
                {busy && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
                {t("confirm")}
              </Button>
            </div>
          </div>
        ))}

      {period.renewals.length > 0 && (
        <div className="mt-4">
          <p className="text-muted-foreground mb-1.5 text-xs font-medium">{t("history")}</p>
          <ul className="divide-y rounded-lg border" data-testid="lms-period-renewals">
            {period.renewals.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs">
                <span className="tabular-nums">
                  {t("historyLine", { from: fmtDate(r.period_start), to: fmtDate(r.period_end) })}
                </span>
                <span className="text-muted-foreground truncate font-mono text-[11px]" title={r.reference}>
                  {r.reference}
                </span>
                <span className="text-muted-foreground tabular-nums">{fmtDate(r.created_at)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

/**
 * The per-client capacity caps. Blank = inherit the LMS plan's own limit, so clearing every field
 * removes the override entirely rather than capping the client at zero.
 */
function LimitsCard({
  detail,
  academyId,
  onSaved,
}: {
  detail: LmsAcademyDetail;
  academyId: string;
  onSaved: (d: LmsAcademyDetail) => void;
}) {
  const t = useTranslations("adminLms");
  const locale = useLocale();
  const toast = useToast();

  const [form, setForm] = useState<Record<LimitKey, string>>(() => {
    const at = (k: LimitKey) => {
      const v = detail.academy.lms_overrides?.[k];
      return v === null || v === undefined ? "" : String(v);
    };
    return { maxCourses: at("maxCourses"), maxLearners: at("maxLearners"), maxStorageGb: at("maxStorageGb") };
  });
  const [saving, setSaving] = useState(false);

  const submit = async (limits: LmsLimits, message: string) => {
    setSaving(true);
    try {
      onSaved(await setLmsLimits(academyId, limits));
      toast.success(message);
    } catch (e) {
      reportError(toast, e, t("detail.limits.failed"));
    } finally {
      setSaving(false);
    }
  };

  const save = () => {
    const limits: LmsLimits = {};
    for (const k of LIMIT_KEYS) {
      const raw = form[k].trim();
      if (raw !== "") limits[k] = Number(raw);
    }
    return submit(limits, t("detail.limits.saved"));
  };

  const clear = () => {
    setForm({ maxCourses: "", maxLearners: "", maxStorageGb: "" });
    return submit({}, t("detail.limits.cleared"));
  };

  const trialLimits = detail.academy.lms_trial_limits ?? null;
  const used: Record<LimitKey, number> = {
    maxCourses: detail.stats.courses_published,
    maxLearners: detail.stats.learners,
    maxStorageGb: Math.round(detail.stats.storage_bytes / 1e9),
  };

  return (
    <section className="bg-card rounded-xl p-5 shadow-sm ring-1 ring-foreground/[0.06]">
      <div className="mb-3 flex items-center gap-2">
        <SlidersHorizontal className="text-muted-foreground size-4" aria-hidden />
        <h2 className="text-sm font-semibold">{t("detail.limits.title")}</h2>
      </div>
      <p className="text-muted-foreground mb-4 text-xs">{t("detail.limits.hint")}</p>
      {trialLimits && (
        <p className="mb-4 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200" data-testid="lms-limits-trial">
          {t("detail.limits.trialNote")}
        </p>
      )}

      <div className="space-y-3">
        {LIMIT_KEYS.map((k) => {
          const effective = detail.academy.lms_limits[k] ?? null;
          const trialCap = trialLimits?.[k];
          const pct = capPct(used[k], effective);
          return (
            <div key={k}>
              <div className="mb-1.5 flex items-center justify-between gap-3">
                <label htmlFor={`lms-limit-${k}`} className="text-xs font-medium">
                  {t(`detail.limit.${k}`)}
                </label>
                <span className="text-muted-foreground text-[11px] tabular-nums">
                  {effective === null
                    ? t("detail.uncapped")
                    : t("detail.usedOfCap", {
                        used: formatNumber(used[k], locale),
                        cap: formatNumber(effective, locale),
                      })}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <input
                  id={`lms-limit-${k}`}
                  type="number"
                  min={0}
                  value={form[k]}
                  onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))}
                  placeholder={
                    trialCap === undefined || trialCap === null
                      ? t("detail.limits.inherit")
                      : t("detail.limits.trialCap", { cap: formatNumber(trialCap, locale) })
                  }
                  className="bg-background w-32 rounded-lg border px-3 py-1.5 text-sm tabular-nums"
                  data-testid={`lms-limit-${k}`}
                />
                <div className="bg-muted h-1.5 flex-1 overflow-hidden rounded-full">
                  <div
                    className={cn("h-full rounded-full", capTone(used[k], effective))}
                    style={{ width: `${pct ?? (used[k] > 0 ? 100 : 0)}%` }}
                  />
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-4 flex items-center gap-2">
        <button
          type="button"
          onClick={() => void save()}
          disabled={saving}
          className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-50"
          data-testid="lms-limits-save"
        >
          {saving && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
          {t("detail.save")}
        </button>
        {detail.academy.lms_overrides !== null ? (
          <button
            type="button"
            onClick={() => void clear()}
            disabled={saving}
            className="text-muted-foreground hover:text-foreground rounded-lg border px-3 py-2 text-xs font-semibold disabled:opacity-50"
            data-testid="lms-limits-clear"
          >
            {t("detail.limits.clear")}
          </button>
        ) : (
          <span className="text-muted-foreground text-[11px]">
            {t(trialLimits ? "detail.limits.onTrial" : "detail.limits.inheriting")}
          </span>
        )}
      </div>
    </section>
  );
}

/** Course moderation — publish, unpublish (takedown) or archive one of the client's courses. */
function CoursesCard({
  detail,
  academyId,
  onChanged,
}: {
  detail: LmsAcademyDetail;
  academyId: string;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations("adminLms");
  const locale = useLocale();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  const moderate = async (courseId: string, status: LmsCourseStatus) => {
    setBusy(courseId);
    try {
      await setLmsCourseStatus(academyId, courseId, status);
      await onChanged();
      toast.success(t("detail.courses.moderated"));
    } catch (e) {
      reportError(
        toast,
        e,
        t("detail.courses.failed"),
        t("detail.courses.limitReached"),
        t("detail.courses.notPurchasable"),
        t("detail.courses.contentNotReady"),
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="bg-card rounded-xl shadow-sm ring-1 ring-foreground/[0.06]">
      <div className="border-b px-5 py-4">
        <h2 className="text-sm font-semibold">{t("detail.courses.title")}</h2>
        <p className="text-muted-foreground text-xs">{t("detail.courses.hint")}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className={TR_HEAD}>
              <Th>{t("detail.courses.colTitle")}</Th>
              <Th>{t("detail.courses.colStatus")}</Th>
              <Th className="text-end">{t("detail.courses.colLessons")}</Th>
              <Th className="text-end">{t("detail.courses.colLearners")}</Th>
              <Th className="text-end">{t("detail.courses.colActions")}</Th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {detail.courses.length === 0 ? (
              <tr>
                <td colSpan={5} className="text-muted-foreground px-4 py-10 text-center">
                  {t("detail.courses.empty")}
                </td>
              </tr>
            ) : (
              detail.courses.map((c) => (
                <tr key={c.id} className="hover:bg-muted/30 transition-colors">
                  <td className="px-4 py-2.5">
                    <p className="font-medium">{c.title}</p>
                    <p className="text-muted-foreground font-mono text-[11px]">{c.slug}</p>
                  </td>
                  <td className="px-4 py-2.5"><CourseStatusBadge status={c.status} /></td>
                  <td className="px-4 py-2.5 text-end tabular-nums">{formatNumber(c.lessons, locale)}</td>
                  <td className="px-4 py-2.5 text-end tabular-nums">{formatNumber(c.learners, locale)}</td>
                  <td className="px-4 py-2.5 text-end">
                    <div className="inline-flex items-center gap-1.5">
                      {busy === c.id && <Loader2 className="text-muted-foreground size-3.5 animate-spin" aria-hidden />}
                      {c.status === "PUBLISHED" ? (
                        <button
                          type="button"
                          onClick={() => void moderate(c.id, "DRAFT")}
                          disabled={busy !== null}
                          className="rounded-lg border px-2.5 py-1 text-xs font-semibold text-rose-600 hover:bg-rose-50 disabled:opacity-50"
                          data-testid={`lms-course-unpublish-${c.id}`}
                        >
                          {t("detail.courses.unpublish")}
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void moderate(c.id, "PUBLISHED")}
                          disabled={busy !== null || c.lessons === 0}
                          title={c.lessons === 0 ? t("detail.courses.needsLesson") : undefined}
                          className="rounded-lg border px-2.5 py-1 text-xs font-semibold text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                          data-testid={`lms-course-publish-${c.id}`}
                        >
                          {t("detail.courses.publish")}
                        </button>
                      )}
                      {c.status !== "ARCHIVED" && (
                        <button
                          type="button"
                          onClick={() => void moderate(c.id, "ARCHIVED")}
                          disabled={busy !== null}
                          className="text-muted-foreground hover:text-foreground rounded-lg border px-2.5 py-1 text-xs font-semibold disabled:opacity-50"
                          data-testid={`lms-course-archive-${c.id}`}
                        >
                          {t("detail.courses.archive")}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Learner moderation — block a learner out of the client's course site, or restore them. */
function LearnersCard({
  detail,
  academyId,
  onChanged,
}: {
  detail: LmsAcademyDetail;
  academyId: string;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations("adminLms");
  const locale = useLocale();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);

  const fmtDate = (s: string) => new Date(s).toLocaleDateString(locale, { dateStyle: "medium" });

  const moderate = async (learnerId: string, status: "ACTIVE" | "BLOCKED") => {
    setBusy(learnerId);
    try {
      await setLmsLearnerStatus(academyId, learnerId, status);
      await onChanged();
      toast.success(t("detail.learners.moderated"));
    } catch (e) {
      reportError(toast, e, t("detail.learners.failed"), t("detail.learners.limitReached"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="bg-card rounded-xl shadow-sm ring-1 ring-foreground/[0.06]">
      <div className="border-b px-5 py-4">
        <h2 className="text-sm font-semibold">{t("detail.learners.title")}</h2>
        <p className="text-muted-foreground text-xs">{t("detail.learners.hint")}</p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className={TR_HEAD}>
              <Th>{t("detail.learners.colName")}</Th>
              <Th>{t("detail.learners.colStatus")}</Th>
              <Th className="text-end">{t("detail.learners.colEnrollments")}</Th>
              <Th className="text-end">{t("detail.learners.colLastLogin")}</Th>
              <Th className="text-end">{t("detail.courses.colActions")}</Th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {detail.learners.length === 0 ? (
              <tr>
                <td colSpan={5} className="text-muted-foreground px-4 py-10 text-center">
                  {t("detail.learners.empty")}
                </td>
              </tr>
            ) : (
              detail.learners.map((l) => (
                <tr key={l.id} className="hover:bg-muted/30 transition-colors">
                  <td className="px-4 py-2.5">
                    <p className="font-medium">{l.full_name}</p>
                    <p className="text-muted-foreground text-[11px]">{l.email}</p>
                  </td>
                  <td className="px-4 py-2.5">
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[11px] font-medium ring-1",
                        l.status === "ACTIVE"
                          ? "bg-emerald-100 text-emerald-700 ring-emerald-600/20"
                          : "bg-rose-100 text-rose-700 ring-rose-600/20",
                      )}
                    >
                      {t(`detail.learners.status.${l.status}`)}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-end tabular-nums">{formatNumber(l.enrollments, locale)}</td>
                  <td className="text-muted-foreground px-4 py-2.5 text-end text-xs tabular-nums">
                    {l.last_login_at ? fmtDate(l.last_login_at) : t("detail.never")}
                  </td>
                  <td className="px-4 py-2.5 text-end">
                    <div className="inline-flex items-center gap-1.5">
                      {busy === l.id && <Loader2 className="text-muted-foreground size-3.5 animate-spin" aria-hidden />}
                      <button
                        type="button"
                        onClick={() => void moderate(l.id, l.status === "ACTIVE" ? "BLOCKED" : "ACTIVE")}
                        disabled={busy !== null}
                        className={cn(
                          "rounded-lg border px-2.5 py-1 text-xs font-semibold disabled:opacity-50",
                          l.status === "ACTIVE" ? "text-rose-600 hover:bg-rose-50" : "text-emerald-700 hover:bg-emerald-50",
                        )}
                        data-testid={`lms-learner-toggle-${l.id}`}
                      >
                        {l.status === "ACTIVE" ? t("detail.learners.block") : t("detail.learners.unblock")}
                      </button>
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function MiniStat({ icon: Icon, label, value, tone }: { icon: LucideIcon; label: string; value: string; tone?: string }) {
  return (
    <div className="bg-muted/30 flex items-center gap-3 rounded-xl border p-3">
      <Icon className="text-muted-foreground size-4 shrink-0" aria-hidden />
      <div className="min-w-0">
        <p className="text-muted-foreground truncate text-[11px] font-medium">{label}</p>
        <p className={cn("text-sm font-bold tabular-nums", tone)}>{value}</p>
      </div>
    </div>
  );
}
