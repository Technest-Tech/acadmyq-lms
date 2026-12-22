"use client";

import {
  ArrowRight,
  Award,
  BookOpen,
  CalendarClock,
  Check,
  Copy,
  ExternalLink,
  Globe,
  GraduationCap,
  HardDrive,
  KeyRound,
  Library,
  LayoutDashboard,
  PlayCircle,
  RefreshCw,
  Ticket,
  TrendingUp,
  Users,
  Wallet,
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { CourseStatusBadge } from "@/components/courses/course-status-badge";
import {
  EmptyState,
  InitialsAvatar,
  lmsColor,
  LmsHero,
  Panel,
  SectionTitle,
  Sk,
  StatCard,
} from "@/components/courses/lms-ui";
import { LmsNeedsYou } from "@/components/courses/needs-you";
import { LmsSetupCard } from "@/components/courses/setup-card";
import { AlertBanner } from "@/components/ui/alert";
import { academyTimeZone } from "@/lib/academy-clock";
import { getLmsDashboard, type LmsDashboard } from "@/lib/api";
import { formatMoney, formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";

/**
 * The LMS client's home screen (docs/lms) — what a course-platform client sees instead of the school
 * management dashboard: their catalogue and learner numbers, the public site their subdomain serves,
 * and the latest enrolments.
 */
export function LmsDashboardScreen() {
  const t = useTranslations("lms.dashboard");
  const locale = useLocale();
  const { can } = useAuth();
  const [data, setData] = useState<LmsDashboard | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(
    () =>
      getLmsDashboard()
        .then(setData)
        .catch((e) => setError(e instanceof Error ? e.message : String(e))),
    [],
  );

  useEffect(() => {
    void load();
  }, [load]);

  function refresh() {
    setRefreshing(true);
    // Keep the spinner up briefly even on a fast response — an instant flash reads as "nothing
    // happened" rather than as a refresh.
    void load().finally(() => setTimeout(() => setRefreshing(false), 700));
  }

  if (!can("course.read")) {
    return (
      <EmptyState Icon={GraduationCap} color="slate" title={t("noAccess")} />
    );
  }

  if (error !== null) {
    return <AlertBanner variant="error" message={error} />;
  }

  const loading = data === null;
  const stats = data?.stats;
  const storage = data?.storage;

  // Storage is the one metric with a ceiling — show how close the client is to it.
  const storagePct =
    storage && storage.limit_bytes
      ? Math.round((storage.used_bytes / storage.limit_bytes) * 100)
      : undefined;

  // The server decides when to warn (from 80% of the cap) and when uploads stop (at the cap). Past
  // the cap is possible without anyone's mistake: a finished video can weigh more than its upload.
  const storageNotice =
    storage?.state === "full"
      ? (storage.over_bytes ?? 0) > 0
        ? t("storageOver", { over: formatBytes(storage.over_bytes ?? 0, locale) })
        : t("storageFull")
      : storage?.state === "near"
        ? t("storageNear", { percent: storage.percent ?? storagePct ?? 0 })
        : null;

  return (
    <div className="space-y-6 pb-4">
      <LmsHero
        Icon={GraduationCap}
        // Once a subdomain exists it becomes the headline (it is the client's brand), and the module
        // name drops to the eyebrow. Before then the module name is the headline — showing it twice
        // would read as a rendering bug.
        eyebrow={
          data?.site.subdomain != null ? (
            <>
              <LayoutDashboard className="size-3.5" />
              <span>{t("title")}</span>
            </>
          ) : undefined
        }
        title={data?.site.subdomain ?? t("title")}
        subtitle={t("subtitle")}
      >
        <SiteActions site={data?.site} loading={loading} onRefresh={refresh} refreshing={refreshing} />
      </LmsHero>

      {/* A new account meets its first steps before any number, and what waits on the trainer sits
          right under them. Both are self-contained (components/courses) and show nothing when
          there is nothing to say. */}
      {data?.setup && <LmsSetupCard setup={data.setup} hasAddress={data.site.url !== null} />}
      {data?.attention && <LmsNeedsYou attention={data.attention} />}

      {!loading && data.site.subdomain === null && (
        <AlertBanner variant="info" message={t("noSubdomain")} />
      )}

      {data?.plan && <PlanNotice plan={data.plan} />}

      {storageNotice !== null && (
        <div data-testid="storage-notice" data-state={storage?.state}>
          <AlertBanner variant={storage?.state === "full" ? "error" : "info"} message={storageNotice} />
        </div>
      )}

      {/* ── Key metrics ── */}
      <section className="space-y-3">
        <SectionTitle
          Icon={TrendingUp}
          color="violet"
          title={t("sections.overview")}
          desc={t("sections.overviewDesc")}
        />
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <StatCard
            Icon={BookOpen}
            color="violet"
            label={t("courses")}
            value={stats?.courses ?? null}
            hint={
              stats
                ? t("coursesHint", {
                    published: formatNumber(stats.published_courses, locale),
                    draft: formatNumber(stats.draft_courses, locale),
                  })
                : undefined
            }
            loading={loading}
            href="/lms/courses"
            locale={locale}
          />
          {/* The bookshop (docs/lms/11) — hidden until the client publishes one, so a course-only
              client never sees a permanent zero on their home screen. */}
          {(stats === undefined || stats.products > 0) && (
            <StatCard
              Icon={Library}
              color="amber"
              label={t("books")}
              value={stats?.products ?? null}
              hint={
                stats
                  ? t("booksHint", {
                      published: formatNumber(stats.published_products, locale),
                      owners: formatNumber(stats.product_owners, locale),
                    })
                  : undefined
              }
              loading={loading}
              href="/lms/books"
              locale={locale}
            />
          )}
          <StatCard
            Icon={PlayCircle}
            color="indigo"
            label={t("lessons")}
            value={stats?.lessons ?? null}
            hint={t("lessonsHint")}
            loading={loading}
            href="/lms/courses"
            locale={locale}
          />
          <StatCard
            Icon={Users}
            color="cyan"
            label={t("learners")}
            value={stats?.learners ?? null}
            hint={
              stats
                ? t("learnersHint", { active: formatNumber(stats.active_learners, locale) })
                : undefined
            }
            loading={loading}
            href="/lms/learners"
            locale={locale}
          />
          <StatCard
            Icon={Ticket}
            color="emerald"
            label={t("enrollments")}
            value={stats?.active_enrollments ?? null}
            hint={
              stats
                ? t("enrollmentsHint", { total: formatNumber(stats.enrollments, locale) })
                : undefined
            }
            loading={loading}
            locale={locale}
          />
          <StatCard
            Icon={KeyRound}
            color="amber"
            label={t("codes")}
            value={stats?.active_codes ?? null}
            hint={
              stats
                ? t("codesHint", { redeemed: formatNumber(stats.redeemed_codes, locale) })
                : undefined
            }
            loading={loading}
            href="/lms/codes"
            locale={locale}
          />
          <StatCard
            Icon={Award}
            color="fuchsia"
            label={t("certificates")}
            value={stats?.certificates ?? null}
            loading={loading}
            locale={locale}
          />
        </div>
      </section>

      {data?.plan && <PlanCard plan={data.plan} storage={data.storage} />}

      {/* ── Storage + quick actions ── */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <StatCard
          Icon={HardDrive}
          color="slate"
          label={t("storage")}
          value={storage ? formatBytes(storage.used_bytes, locale) : null}
          hint={
            storage
              ? storage.limit_bytes === null
                ? t("storageUncapped")
                : t("storageOf", { limit: formatBytes(storage.limit_bytes, locale) })
              : undefined
          }
          loading={loading}
          locale={locale}
          progress={storagePct}
          progressLabel={storagePct !== undefined ? t("storageUsed", { percent: storagePct }) : undefined}
        />
        <ActionCard
          href="/lms/courses"
          Icon={BookOpen}
          color="violet"
          label={t("actions.coursesTitle")}
          desc={t("actions.coursesDesc")}
        />
        <ActionCard
          href="/lms/codes"
          Icon={KeyRound}
          color="amber"
          label={t("actions.codesTitle")}
          desc={t("actions.codesDesc")}
        />
      </section>

      {/* ── Activity ── */}
      <section className="space-y-3">
        <SectionTitle
          Icon={Users}
          color="cyan"
          title={t("sections.activity")}
          desc={t("sections.activityDesc")}
        />
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Panel
            Icon={BookOpen}
            color="violet"
            title={t("topCourses")}
            flush
            action={<ViewAll href="/lms/courses" label={t("viewAll")} />}
          >
            {loading ? (
              <ListSkeleton />
            ) : data.top_courses.length === 0 ? (
              <EmptyState
                Icon={BookOpen}
                color="violet"
                title={t("noCourses")}
                description={t("noCoursesHint")}
              />
            ) : (
              <ul className="divide-y">
                {data.top_courses.map((c, i) => (
                  <li key={c.id}>
                    <Link
                      href={`/lms/courses/${c.id}`}
                      className="hover:bg-muted/40 group flex items-center gap-3 px-5 py-3 transition-colors"
                    >
                      <span className="bg-muted text-muted-foreground flex size-7 shrink-0 items-center justify-center rounded-lg text-xs font-bold tabular-nums">
                        {formatNumber(i + 1, locale)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium">{c.title}</span>
                        <span className="text-muted-foreground block truncate text-xs">
                          {t("learnerCount", { count: formatNumber(c.learners, locale) })}
                        </span>
                      </span>
                      <CourseStatusBadge status={c.status} />
                      <ArrowRight className="text-muted-foreground/40 group-hover:text-foreground/70 size-4 shrink-0 transition-all rtl:rotate-180" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Panel>

          <Panel
            Icon={Ticket}
            color="emerald"
            title={t("recentEnrollments")}
            flush
            action={<ViewAll href="/lms/learners" label={t("viewAll")} />}
          >
            {loading ? (
              <ListSkeleton />
            ) : data.recent_enrollments.length === 0 ? (
              <EmptyState
                Icon={Ticket}
                color="emerald"
                title={t("noEnrollments")}
                description={t("noEnrollmentsHint")}
              />
            ) : (
              <ul className="divide-y">
                {data.recent_enrollments.map((e) => (
                  <li key={e.id} className="flex items-center gap-3 px-5 py-3">
                    <InitialsAvatar name={e.learner_name} className="size-8" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{e.learner_name}</p>
                      <p className="text-muted-foreground truncate text-xs">{e.course_title}</p>
                    </div>
                    {e.enrolled_at !== null && (
                      <span className="text-muted-foreground shrink-0 text-xs tabular-nums">
                        {new Date(e.enrolled_at).toLocaleDateString(locale, {
                          day: "numeric",
                          month: "short",
                        })}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>
      </section>
    </div>
  );
}

/**
 * The hero's right-hand cluster: the live public-site URL (copyable), a link that opens it, and a
 * refresh control. The site is the client's shopfront, so it earns the most prominent slot.
 */
function SiteActions({
  site,
  loading,
  onRefresh,
  refreshing,
}: {
  site: LmsDashboard["site"] | undefined;
  loading: boolean;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const t = useTranslations("lms.dashboard");
  const [copied, setCopied] = useState(false);

  if (loading) {
    return <Sk className="h-9 w-52 bg-white/20" />;
  }

  const url = site?.url ?? null;
  const external = url?.startsWith("http") ?? false;

  function copy() {
    if (!url) return;
    void navigator.clipboard?.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {url !== null && (
        <span className="inline-flex items-center gap-2 rounded-full border border-white/25 bg-white/15 py-1 ps-3 pe-1 text-xs font-medium text-white backdrop-blur-sm">
          <Globe className="size-3.5 shrink-0" />
          <span className="max-w-[14rem] truncate">{url.replace(/^https?:\/\//, "")}</span>
          <button
            type="button"
            onClick={copy}
            aria-label={t("copyLink")}
            title={copied ? t("copied") : t("copyLink")}
            className="rounded-full p-1.5 transition-colors hover:bg-white/20"
          >
            {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
          </button>
        </span>
      )}

      {url !== null && (
        <a
          href={url}
          target={external ? "_blank" : undefined}
          rel={external ? "noreferrer" : undefined}
          className="inline-flex items-center gap-2 rounded-lg bg-white px-3.5 py-2 text-sm font-semibold text-violet-700 shadow-sm transition-transform hover:-translate-y-0.5"
        >
          <ExternalLink className="size-4" />
          {t("visitSite")}
        </a>
      )}

      <button
        type="button"
        onClick={onRefresh}
        disabled={refreshing}
        aria-label={t("refresh")}
        title={t("refresh")}
        className="flex size-9 items-center justify-center rounded-lg border border-white/25 bg-white/15 text-white backdrop-blur-sm transition-colors hover:bg-white/25 disabled:opacity-60"
      >
        <RefreshCw className={cn("size-4", refreshing && "animate-spin")} />
      </button>
    </div>
  );
}

type Plan = NonNullable<LmsDashboard["plan"]>;

/** A date in the academy's own clock, as the rest of the panel shows dates. */
function planDate(iso: string | null, locale: string): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: academyTimeZone() }).format(new Date(iso));
}

/**
 * The warning above everything else (docs/lms/v1 V1-07): from a few days before a trial or a paid
 * period ends (the server decides when — `standing.warn`), and after a paid period ran out without
 * a renewal. In-app only. Says how to act: the pay page for the owner, else to contact us.
 */
function PlanNotice({ plan }: { plan: Plan }) {
  const t = useTranslations("lms.dashboard.plan");
  const locale = useLocale();
  const s = plan.standing;
  if (!s.warn) return null;

  const date = planDate(s.state === "trial" || s.state === "active" ? s.ends_at : s.since, locale);
  const days = s.days_left ?? 0;
  const status =
    s.state === "trial"
      ? t("bannerTrial", { date, days })
      : s.state === "active"
        ? t("bannerActive", { date, days })
        : s.state === "trial_ended"
          ? t("bannerTrialEnded", { date })
          : s.state === "ended"
            ? t("bannerEnded", { date })
            : t("bannerPaused");
  const action = plan.pay_url ? t("payHint") : t("contact");
  const ended = s.state === "ended" || s.state === "trial_ended" || s.state === "paused";

  return (
    <div data-testid="plan-notice" data-state={s.state}>
      <AlertBanner variant={ended ? "error" : "info"} message={`${status} ${action}`} />
    </div>
  );
}

/**
 * The trainer's plan: where it stands, what is used against the caps, what this client agreed to
 * pay (only ever their own price, from their account — never a catalogue figure) and how to renew.
 * A cap nobody set reads "no limit set", never "unlimited".
 */
function PlanCard({ plan, storage }: { plan: Plan; storage: LmsDashboard["storage"] }) {
  const t = useTranslations("lms.dashboard.plan");
  const locale = useLocale();
  const s = plan.standing;

  const headline =
    s.state === "trial"
      ? s.ends_at
        ? t("trial", { days: s.days_left ?? 0, date: planDate(s.ends_at, locale) })
        : t("trialNoEnd")
      : s.state === "trial_ended"
        ? t("trialEnded", { date: planDate(s.since, locale) })
        : s.state === "active"
          ? s.ends_at
            ? t("active", { date: planDate(s.ends_at, locale) })
            : t("activeNoEnd")
          : s.state === "ended"
            ? t("ended", { date: planDate(s.since, locale) })
            : t("paused");
  const tone =
    s.state === "ended" || s.state === "trial_ended" || s.state === "paused"
      ? "text-rose-600 dark:text-rose-400"
      : s.warn
        ? "text-amber-600 dark:text-amber-400"
        : "text-emerald-600 dark:text-emerald-400";

  const usage: { key: string; label: string; used: number; limit: number | null; shown: string; cap: string }[] = [
    {
      key: "courses",
      label: t("usageCourses"),
      used: plan.usage.courses.used,
      limit: plan.usage.courses.limit,
      shown: formatNumber(plan.usage.courses.used, locale),
      cap: plan.usage.courses.limit === null ? "" : formatNumber(plan.usage.courses.limit, locale),
    },
    {
      key: "learners",
      label: t("usageLearners"),
      used: plan.usage.learners.used,
      limit: plan.usage.learners.limit,
      shown: formatNumber(plan.usage.learners.used, locale),
      cap: plan.usage.learners.limit === null ? "" : formatNumber(plan.usage.learners.limit, locale),
    },
    {
      key: "storage",
      label: t("usageStorage"),
      used: storage.used_bytes,
      limit: storage.limit_bytes,
      shown: formatBytes(storage.used_bytes, locale),
      cap: storage.limit_bytes === null ? "" : formatBytes(storage.limit_bytes, locale),
    },
  ];

  return (
    <Panel Icon={CalendarClock} color="indigo" title={t("title")}>
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2" data-testid="plan-card" data-state={s.state}>
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <p className={cn("text-sm font-semibold", tone)} data-testid="plan-standing">
              {headline}
            </p>
            {s.interval && (s.state === "active" || s.state === "ended") && (
              <span className="bg-muted text-muted-foreground rounded-full px-2 py-0.5 text-[11px] font-medium">
                {t(`interval.${s.interval}`)}
              </span>
            )}
          </div>

          {plan.price && (
            <p className="text-sm" data-testid="plan-price">
              <span className="text-muted-foreground">{t("price")}: </span>
              <span className="font-semibold tabular-nums">
                {formatMoney({ amount: plan.price.amount_minor, currency: plan.price.currency }, locale, {
                  trimZeroDecimals: true,
                })}
              </span>
              {t.has(`interval.${plan.price.interval}`) && (
                <span className="text-muted-foreground"> · {t(`interval.${plan.price.interval}`)}</span>
              )}
            </p>
          )}

          {plan.pay_url ? (
            <a
              href={plan.pay_url}
              target="_blank"
              rel="noreferrer"
              className="bg-primary text-primary-foreground inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold"
              data-testid="plan-pay"
            >
              <Wallet className="size-3.5" aria-hidden />
              {t("pay")}
            </a>
          ) : (
            <p className="text-muted-foreground text-xs" data-testid="plan-contact">
              {t("contact")}
            </p>
          )}
        </div>

        <ul className="space-y-2.5" data-testid="plan-usage">
          {usage.map((u) => {
            const pct = u.limit ? Math.min(100, Math.round((u.used / u.limit) * 100)) : null;
            return (
              <li key={u.key} data-testid={`plan-usage-${u.key}`}>
                <div className="mb-1 flex items-center justify-between gap-3 text-xs">
                  <span className="font-medium">{u.label}</span>
                  <span className="text-muted-foreground tabular-nums">
                    {u.limit === null ? t("noLimit", { used: u.shown }) : t("usedOf", { used: u.shown, limit: u.cap })}
                  </span>
                </div>
                {pct !== null && (
                  <div className="bg-muted h-1.5 overflow-hidden rounded-full">
                    <div
                      className={cn("h-full rounded-full", pct >= 100 ? "bg-rose-500" : pct >= 80 ? "bg-amber-500" : "bg-emerald-500")}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </Panel>
  );
}

/** A shortcut tile into one of the workspace's working surfaces. */
function ActionCard({
  href,
  Icon,
  color,
  label,
  desc,
}: {
  href: string;
  Icon: LucideIcon;
  color: string;
  label: string;
  desc: string;
}) {
  const c = lmsColor(color);
  return (
    <Link
      href={href}
      className="group bg-card relative flex items-center gap-3 overflow-hidden rounded-xl p-4 shadow-sm ring-1 ring-foreground/[0.06] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-lg"
    >
      <div
        className={cn(
          "pointer-events-none absolute -top-6 -start-6 size-20 rounded-full opacity-0 blur-2xl transition-opacity duration-300 group-hover:opacity-100",
          c.glow,
        )}
      />
      <span
        className={cn(
          "relative flex size-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br text-white shadow-md transition-transform duration-200 group-hover:scale-110",
          c.chip,
        )}
      >
        <Icon className="size-5" />
      </span>
      <div className="relative min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{label}</p>
        <p className="text-muted-foreground truncate text-xs">{desc}</p>
      </div>
      <ArrowRight className="text-muted-foreground/40 group-hover:text-foreground/70 relative size-4 shrink-0 transition-all group-hover:translate-x-0.5 rtl:rotate-180" />
    </Link>
  );
}

function ViewAll({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      className="text-primary flex shrink-0 items-center gap-1 text-xs font-medium hover:underline"
    >
      {label} <ArrowRight className="size-3 rtl:rotate-180" />
    </Link>
  );
}

function ListSkeleton() {
  return (
    <ul className="divide-y">
      {Array.from({ length: 4 }, (_, i) => (
        <li key={i} className="flex items-center gap-3 px-5 py-3">
          <Sk className="size-8 rounded-xl" />
          <div className="flex-1 space-y-1.5">
            <Sk className="h-3.5 w-2/5" />
            <Sk className="h-3 w-1/4" />
          </div>
          <Sk className="h-5 w-16 rounded-full" />
        </li>
      ))}
    </ul>
  );
}

/** Compact byte formatting (KB/MB/GB) for the storage tile. */
function formatBytes(bytes: number, locale: string): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }

  return `${value.toLocaleString(locale, { maximumFractionDigits: 1 })} ${units[unit]}`;
}
