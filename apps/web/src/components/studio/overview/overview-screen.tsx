"use client";

import {
  ArrowLeft,
  Check,
  ChevronLeft,
  Clapperboard,
  Copy,
  ExternalLink,
  Globe,
  Inbox,
  Library,
  LineChart,
  Lock,
  Plus,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useCopyLink } from "@/components/courses/course-link";
import { LmsNeedsYou } from "@/components/courses/needs-you";
import { LmsSetupCard } from "@/components/courses/setup-card";
import type { LmsDashboard } from "@/lib/api";
import { formatMoney } from "@/lib/money";
import { getStudioOverview, type StudioOverview, type StudioOverviewDays, type StudioOverviewItem } from "@/lib/studio-api";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { StudioCount, StudioEmpty, StudioNote, StudioSkeleton } from "../feedback";
import { firstName } from "../format";
import { StudioInitial, StudioList, StudioListRow } from "../list";
import { OrderDialog } from "../orders/order-dialog";
import { StudioHeading, StudioPageHeader, StudioPanel } from "../panel";
import { StudioPlanNotices } from "../plan-notices";
import { StudioSegmented } from "../segmented";
import { useStudioData } from "../studio-data";
import { SalesChart } from "./sales-chart";

/**
 * The studio's home (`/lms` for a course-platform account): the approved overview.
 *
 *   greeting + "create course"
 *   setup steps, then "needs you now"  (LmsSetupCard, LmsNeedsYou: each shows only when it has something)
 *   plan / storage notices             (only when the server says to warn)
 *   sales (7 / 30 days, chart)   |  receipts awaiting review
 *   course performance           |  your site's link
 *
 * A brand-new account (setup steps still open, nothing sold, nothing to review) is shown the steps,
 * one line about sales and its link: not three cards that each say "nothing yet".
 *
 * Two reads feed it. The account's facts (plan, storage, site, catalogue) come from the frame's
 * shared `useStudioData()`; the money comes from GET /api/courses/overview, asked for ONLY when
 * the person holds `course_order.read`. Without that permission the three money cards are simply
 * not part of the page: the catalogue takes their place, and nothing errors.
 *
 * Every number on it is the server's. An empty account reads as empty, in words.
 */
export function StudioOverviewScreen() {
  const t = useTranslations("studio.overview");
  const { session, can } = useAuth();
  const { dashboard, dashboardSettled, refresh } = useStudioData();

  const seesCourses = can("course.read");
  const seesMoney = can("course_order.read") && (session?.capabilities?.includes("lms") ?? true);

  const [days, setDays] = useState<StudioOverviewDays>(7);
  const [overview, setOverview] = useState<StudioOverview | null>(null);
  const [loading, setLoading] = useState(seesMoney);
  const [failed, setFailed] = useState(false);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const request = useRef(0);

  const load = useCallback(
    (period: StudioOverviewDays) => {
      const mine = ++request.current;
      setLoading(true);
      setFailed(false);
      getStudioOverview(period)
        .then((data) => {
          // A slower answer for a period the person has already left is dropped.
          if (mine === request.current) setOverview(data);
        })
        .catch(() => {
          if (mine === request.current) setFailed(true);
        })
        .finally(() => {
          if (mine === request.current) setLoading(false);
        });
    },
    [],
  );

  useEffect(() => {
    if (seesMoney) load(days);
  }, [seesMoney, days, load]);

  if (!seesCourses && !seesMoney) {
    return <StudioEmpty icon={Lock} title={t("noAccess")} />;
  }

  const name = firstName(session?.user.fullName ?? "");

  // The receipts have a card of their own below, with names and amounts: said once, there.
  const attention = dashboard?.attention && { ...dashboard.attention, receipts: null };

  const fresh =
    dashboard?.setup?.show === true &&
    overview !== null &&
    overview.sales.orders === 0 &&
    overview.sales.other_currencies.length === 0 &&
    overview.review.count === 0;

  return (
    <div data-testid="studio-overview">
      <StudioPageHeader
        title={name === "" ? t("greetingPlain") : t("greeting", { name })}
        action={
          can("course.manage") ? (
            <StudioButton kind="primary" size="lg" icon={Plus} href="/lms/courses?new=1" data-testid="studio-create-course">
              {t("createCourse")}
            </StudioButton>
          ) : undefined
        }
      />

      {/* Both decide for themselves whether they have anything to say (components/courses). */}
      <div data-testid="studio-first" className="mb-[14px] grid grid-cols-1 gap-[14px] empty:hidden lg:mb-5 lg:gap-5">
        {dashboard?.setup && <LmsSetupCard setup={dashboard.setup} hasAddress={dashboard.site.url !== null} />}
        {attention && <LmsNeedsYou attention={attention} />}
      </div>

      <StudioPlanNotices dashboard={dashboard} className="mb-5" />

      <div className="grid grid-cols-1 items-start gap-[14px] min-[821px]:grid-cols-[minmax(0,1.65fr)_minmax(265px,1fr)] min-[1101px]:grid-cols-[minmax(0,1.9fr)_minmax(300px,1fr)] min-[1101px]:gap-5">
        {seesMoney ? (
          <>
            <SalesCard
              overview={overview}
              days={days}
              onDays={setDays}
              loading={loading}
              failed={failed}
              onRetry={() => load(days)}
            />
            {!fresh && (
              <>
                <ReviewCard overview={overview} loading={loading} failed={failed} onOpen={setReviewing} />
                <PerformanceCard overview={overview} days={days} loading={loading} failed={failed} />
              </>
            )}
          </>
        ) : (
          <CatalogueCard dashboard={dashboard} settled={dashboardSettled} />
        )}
        {/* A read that failed says nothing about the address: no card, rather than "not set up". */}
        {seesCourses && (dashboard !== null || !dashboardSettled) && <SiteCard site={dashboard?.site ?? null} />}
      </div>

      {seesMoney && (
        <OrderDialog
          orderId={reviewing}
          linkToOrders
          onClose={() => setReviewing(null)}
          onDecided={() => {
            load(days);
            // The sidebar's waiting count moved too.
            refresh();
          }}
        />
      )}
    </div>
  );
}

/* ─── Sales ───────────────────────────────────────────────────────────────────────────────── */

function SalesCard({
  overview,
  days,
  onDays,
  loading,
  failed,
  onRetry,
}: {
  overview: StudioOverview | null;
  days: StudioOverviewDays;
  onDays: (days: StudioOverviewDays) => void;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
}) {
  const t = useTranslations("studio.overview.sales");
  const locale = useLocale();
  const sales = overview?.sales ?? null;

  return (
    <StudioPanel
      data-testid="studio-sales"
      aria-busy={loading}
      className="grid grid-cols-1 content-start gap-4 min-[821px]:self-stretch"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <StudioHeading>{t("title")}</StudioHeading>
        <StudioSegmented<StudioOverviewDays>
          label={t("period")}
          value={days}
          onChange={onDays}
          options={[
            { value: 7, label: t("days7") },
            { value: 30, label: t("days30") },
          ]}
        />
      </div>

      {failed ? (
        <StudioNote
          tone="bad"
          data-testid="studio-sales-failed"
          action={
            <StudioButton kind="outline" size="sm" onClick={onRetry}>
              {t("retry")}
            </StudioButton>
          }
        >
          {t("failed")}
        </StudioNote>
      ) : overview === null || sales === null ? (
        <div className="grid grid-cols-1 gap-4" data-testid="studio-sales-loading">
          <StudioSkeleton className="h-10 w-44" />
          <StudioSkeleton className="h-[155px] w-full" />
        </div>
      ) : (
        // A period being re-read keeps its last drawing, dimmed: no jump, no flash.
        <div className={cn("grid grid-cols-1 gap-4 transition-opacity", loading && "opacity-60")}>
          {/* With nothing sold, one sentence says it; a large zero above it would only repeat it. */}
          {sales.orders > 0 && (
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <strong className="text-studio-ink text-[28px] leading-[1.4] font-extrabold" data-testid="studio-sales-total">
                {formatMoney({ amount: sales.total_minor, currency: overview.currency }, locale, { trimZeroDecimals: true })}
              </strong>
              <span className="text-studio-muted text-[13px]" data-testid="studio-sales-orders">
                {t("paidOrders", { count: sales.orders })}
              </span>
            </div>
          )}

          {sales.orders === 0 ? (
            <StudioEmpty
              compact
              icon={LineChart}
              title={t("emptyTitle", { days: overview.days })}
              hint={t("emptyHint")}
              className="border-studio-rule rounded-studio-control min-h-[140px] content-center border border-dashed px-4 md:min-h-[183px]"
            />
          ) : (
            <SalesChart series={sales.series} currency={overview.currency} />
          )}

          {sales.other_currencies.length > 0 && (
            <p className="text-studio-muted text-[13px] leading-[1.8]" data-testid="studio-sales-other">
              {t("otherCurrencies")}{" "}
              {sales.other_currencies.map((row, i) => (
                <span key={row.currency} className="whitespace-nowrap">
                  {i > 0 && "، "}
                  <strong className="text-studio-ink">
                    {formatMoney({ amount: row.total_minor, currency: row.currency }, locale, { trimZeroDecimals: true })}
                  </strong>{" "}
                  ({t("paidOrders", { count: row.orders })})
                </span>
              ))}
            </p>
          )}
        </div>
      )}
    </StudioPanel>
  );
}

/* ─── Awaiting review ─────────────────────────────────────────────────────────────────────── */

function ReviewCard({
  overview,
  loading,
  failed,
  onOpen,
}: {
  overview: StudioOverview | null;
  loading: boolean;
  failed: boolean;
  onOpen: (orderId: string) => void;
}) {
  const t = useTranslations("studio.overview.review");
  const tMethod = useTranslations("courses.sales.method");
  const locale = useLocale();
  const review = overview?.review ?? null;

  return (
    <StudioPanel
      data-testid="studio-review"
      aria-busy={loading}
      className="grid grid-cols-1 content-start gap-3 min-[821px]:self-stretch"
    >
      <div className="flex items-center justify-between gap-3">
        <StudioHeading>{t("title")}</StudioHeading>
        {review !== null && review.count > 0 && (
          <StudioCount
            value={review.count}
            label={t("count", { count: review.count })}
            className="h-[30px] min-w-[30px] rounded-full text-[15px] font-bold"
          />
        )}
      </div>

      {failed ? (
        <p className="text-studio-muted text-sm">{t("failed")}</p>
      ) : review === null ? (
        <div className="grid grid-cols-1 gap-3" data-testid="studio-review-loading">
          <StudioSkeleton className="h-12 w-full" />
          <StudioSkeleton className="h-12 w-full" />
        </div>
      ) : review.receipts.length === 0 ? (
        <StudioEmpty compact icon={Inbox} title={t("emptyTitle")} hint={t("emptyHint")} />
      ) : (
        <StudioList data-testid="studio-review-list" className="border-studio-rule border-b">
          {review.receipts.map((receipt, i) => {
            const buyer = receipt.buyer_name ?? t("unknownBuyer");
            const amount = formatMoney({ amount: receipt.price_minor, currency: receipt.currency }, locale, {
              trimZeroDecimals: true,
            });
            return (
              <StudioListRow
                key={receipt.order_id}
                data-testid="studio-review-row"
                onClick={() => onOpen(receipt.order_id)}
                label={t("open", { name: buyer, number: receipt.order_number })}
                leading={<StudioInitial name={buyer} tone={i % 2 === 1 ? "warm" : "blue"} />}
                title={buyer}
                meta={
                  <>
                    {receipt.method_type !== null && `${tMethod(receipt.method_type)} · `}
                    <span className="whitespace-nowrap">{amount}</span>
                  </>
                }
              />
            );
          })}
        </StudioList>
      )}

      <StudioButton kind="soft" href="/lms/sales" block className="mt-2" data-testid="studio-review-all">
        {t("all")}
        <ArrowLeft aria-hidden className="ltr:rotate-180" />
      </StudioButton>
    </StudioPanel>
  );
}

/* ─── Course performance ──────────────────────────────────────────────────────────────────── */

/** Where a best seller opens: a course in its editor; a digital product on its shelf (it has no page
    of its own); one deleted since, nowhere. */
function itemHref(item: Pick<StudioOverviewItem, "item_type" | "id" | "in_catalogue">): string | undefined {
  if (!item.in_catalogue) return undefined;
  return item.item_type === "COURSE" ? `/lms/courses/${item.id}` : "/lms/books";
}

function Cover({ url, product = false }: { url: string | null; product?: boolean }) {
  const Icon = product ? Library : Clapperboard;
  return url !== null ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt="" loading="lazy" className="bg-studio-sunken aspect-[1.18] w-[51px] shrink-0 rounded-[7px] object-cover sm:aspect-[1.62] sm:w-[60px] xl:w-[78px]" />
  ) : (
    <span
      aria-hidden
      className="bg-studio-tint text-studio-blue-ink flex aspect-[1.18] w-[51px] shrink-0 items-center justify-center rounded-[7px] sm:aspect-[1.62] sm:w-[60px] xl:w-[78px]"
    >
      <Icon className="size-5" strokeWidth={1.85} />
    </span>
  );
}

function PerformanceCard({
  overview,
  days,
  loading,
  failed,
}: {
  overview: StudioOverview | null;
  days: StudioOverviewDays;
  loading: boolean;
  failed: boolean;
}) {
  const t = useTranslations("studio.overview.courses");
  const locale = useLocale();
  const { can } = useAuth();

  return (
    <StudioPanel data-testid="studio-performance" aria-busy={loading} className="grid grid-cols-1 content-start gap-1">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <div className="min-w-0">
          <StudioHeading>{t("title")}</StudioHeading>
          <p className="text-studio-muted text-[13px]">{t("period", { days })}</p>
        </div>
        {can("course.read") && (
          <Link
            href="/lms/courses"
            className="studio-focus text-studio-blue hover:text-studio-blue-strong inline-flex min-h-10 shrink-0 items-center gap-1 rounded-md text-xs font-bold sm:text-sm"
          >
            {t("manage")}
            <ChevronLeft className="size-4 ltr:rotate-180" aria-hidden />
          </Link>
        )}
      </div>

      {failed ? (
        <p className="text-studio-muted py-3 text-sm">{t("failed")}</p>
      ) : overview === null ? (
        <div className="grid grid-cols-1 gap-3 py-2" data-testid="studio-performance-loading">
          <StudioSkeleton className="h-12 w-full" />
          <StudioSkeleton className="h-12 w-full" />
        </div>
      ) : overview.courses.length === 0 ? (
        <StudioEmpty compact icon={Clapperboard} title={t("emptyTitle")} hint={t("emptyHint")} />
      ) : (
        <StudioList data-testid="studio-performance-list" className={cn("transition-opacity", loading && "opacity-60")}>
          {overview.courses.map((item) => (
            <StudioListRow
              key={`${item.item_type}:${item.id}`}
              data-testid="studio-performance-row"
              href={itemHref(item)}
              leading={<Cover url={item.cover_url} product={item.item_type === "PRODUCT"} />}
              title={item.title}
              meta={t("sold", { count: item.orders })}
              trailing={formatMoney({ amount: item.revenue_minor, currency: overview.currency }, locale, {
                trimZeroDecimals: true,
              })}
            />
          ))}
        </StudioList>
      )}
    </StudioPanel>
  );
}

/* ─── Without the sales permission: the catalogue, no money ───────────────────────────────── */

function CatalogueCard({ dashboard, settled }: { dashboard: LmsDashboard | null; settled: boolean }) {
  const t = useTranslations("studio.overview.catalogue");
  const courses = dashboard?.top_courses ?? [];

  return (
    <StudioPanel data-testid="studio-catalogue" className="grid grid-cols-1 content-start gap-1">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <StudioHeading>{t("title")}</StudioHeading>
        <Link
          href="/lms/courses"
          className="studio-focus text-studio-blue hover:text-studio-blue-strong inline-flex min-h-10 shrink-0 items-center gap-1 rounded-md text-xs font-bold sm:text-sm"
        >
          {t("manage")}
          <ChevronLeft className="size-4 ltr:rotate-180" aria-hidden />
        </Link>
      </div>

      {!settled ? (
        <div className="grid grid-cols-1 gap-3 py-2">
          <StudioSkeleton className="h-12 w-full" />
          <StudioSkeleton className="h-12 w-full" />
        </div>
      ) : dashboard === null ? (
        <p className="text-studio-muted py-3 text-sm">{t("failed")}</p>
      ) : courses.length === 0 ? (
        <StudioEmpty compact icon={Clapperboard} title={t("emptyTitle")} hint={t("emptyHint")} />
      ) : (
        <StudioList>
          {courses.map((course) => (
            <StudioListRow
              key={course.id}
              href={`/lms/courses/${course.id}`}
              leading={<Cover url={null} />}
              title={course.title}
              meta={t("learners", { count: course.learners })}
            />
          ))}
        </StudioList>
      )}
    </StudioPanel>
  );
}

/* ─── The site's link ─────────────────────────────────────────────────────────────────────── */

function SiteCard({ site }: { site: LmsDashboard["site"] | null }) {
  const t = useTranslations("studio.overview.site");
  const url = site?.url ?? null;
  const { copied, copy } = useCopyLink(url);

  return (
    <StudioPanel data-testid="studio-site" className="grid grid-cols-1 content-start gap-3">
      <StudioHeading>{t("title")}</StudioHeading>

      {site === null ? (
        <StudioSkeleton className="h-11 w-full" />
      ) : url === null ? (
        <p className="text-studio-muted text-sm leading-[1.9]" data-testid="studio-site-none">
          {t("none")}
        </p>
      ) : (
        <>
          <p className="text-studio-muted text-sm leading-[1.9]">
            {site.published_courses > 0 ? t("live", { count: site.published_courses }) : t("noCourses")}
          </p>
          <p
            dir="ltr"
            className="bg-studio-sunken text-studio-ink rounded-studio-control flex min-h-11 items-center gap-2 px-3 text-sm font-bold"
          >
            <Globe className="text-studio-muted size-[18px] shrink-0" aria-hidden strokeWidth={1.85} />
            <span className="min-w-0 [overflow-wrap:anywhere]" data-testid="studio-site-url">
              {url.replace(/^https?:\/\//, "")}
            </span>
          </p>
          <div className="grid grid-cols-1 gap-2 min-[420px]:grid-cols-2">
            <StudioButton kind="soft" icon={copied ? Check : Copy} onClick={copy} block data-testid="studio-site-copy">
              <span aria-live="polite">{copied ? t("copied") : t("copy")}</span>
            </StudioButton>
            <StudioButton kind="outline" icon={ExternalLink} href={url} external block>
              {t("open")}
            </StudioButton>
          </div>
        </>
      )}
    </StudioPanel>
  );
}
