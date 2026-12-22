"use client";

import { Lock, Wallet } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useAuth } from "@/components/auth-provider";
import { formatMoney, formatNumber } from "@/lib/money";
import { StudioButton } from "./button";
import { StudioChip, StudioEmpty, StudioMeter, StudioSkeleton, type StudioTone } from "./feedback";
import { formatBytes } from "./format";
import { StudioPageHeader, StudioPanel } from "./panel";
import { studioPlanDate } from "./plan-notices";
import { useStudioData } from "./studio-data";

/**
 * "Plan and usage" (`/lms/plan`): where the account stands, what it has used against its limits,
 * and how to renew. It is the old dashboard's plan card given a page of its own, because the new
 * overview has no room for it and the storage meter needs somewhere to lead.
 *
 * Everything on it is this account's own record from GET /api/courses/dashboard. The only price it
 * can ever show is the one this client agreed (sent to the owner alone); there is no catalogue of
 * plans here and no price for the platform. A limit nobody set reads "no limit set", never
 * "unlimited".
 */
export function StudioPlanScreen() {
  const t = useTranslations("studio.plan");
  const tPlan = useTranslations("lms.dashboard.plan");
  const locale = useLocale();
  const { can } = useAuth();
  const { dashboard, dashboardSettled } = useStudioData();

  if (!can("course.read")) return <StudioEmpty icon={Lock} title={t("noAccess")} />;

  const header = <StudioPageHeader title={t("title")} subtitle={t("subtitle")} />;

  if (dashboard === null) {
    return (
      <div data-testid="studio-plan">
        {header}
        {dashboardSettled ? (
          <StudioEmpty title={t("failed")} />
        ) : (
          <div className="grid grid-cols-1 gap-5" data-testid="studio-plan-loading">
            <StudioSkeleton className="h-32 w-full" />
            <StudioSkeleton className="h-44 w-full" />
          </div>
        )}
      </div>
    );
  }

  const plan = dashboard.plan ?? null;
  const storage = dashboard.storage;
  const standing = plan?.standing ?? null;

  let headline: string | null = null;
  let tone: StudioTone = "ok";
  if (standing !== null) {
    headline =
      standing.state === "trial"
        ? standing.ends_at
          ? tPlan("trial", { days: standing.days_left ?? 0, date: studioPlanDate(standing.ends_at, locale) })
          : tPlan("trialNoEnd")
        : standing.state === "trial_ended"
          ? tPlan("trialEnded", { date: studioPlanDate(standing.since, locale) })
          : standing.state === "active"
            ? standing.ends_at
              ? tPlan("active", { date: studioPlanDate(standing.ends_at, locale) })
              : tPlan("activeNoEnd")
            : standing.state === "ended"
              ? tPlan("ended", { date: studioPlanDate(standing.since, locale) })
              : tPlan("paused");
    tone =
      standing.state === "ended" || standing.state === "trial_ended" || standing.state === "paused"
        ? "bad"
        : standing.warn
          ? "wait"
          : "ok";
  }

  const usage: { key: string; label: string; used: number; limit: number | null; shown: string; cap: string }[] = [
    ...(plan === null
      ? []
      : [
          {
            key: "courses",
            label: tPlan("usageCourses"),
            used: plan.usage.courses.used,
            limit: plan.usage.courses.limit,
            shown: formatNumber(plan.usage.courses.used, locale),
            cap: plan.usage.courses.limit === null ? "" : formatNumber(plan.usage.courses.limit, locale),
          },
          {
            key: "learners",
            label: tPlan("usageLearners"),
            used: plan.usage.learners.used,
            limit: plan.usage.learners.limit,
            shown: formatNumber(plan.usage.learners.used, locale),
            cap: plan.usage.learners.limit === null ? "" : formatNumber(plan.usage.learners.limit, locale),
          },
        ]),
    {
      key: "storage",
      label: tPlan("usageStorage"),
      used: storage.used_bytes,
      limit: storage.limit_bytes,
      shown: formatBytes(storage.used_bytes, locale),
      cap: storage.limit_bytes === null ? "" : formatBytes(storage.limit_bytes, locale),
    },
  ];

  return (
    <div data-testid="studio-plan">
      {header}

      <div className="grid grid-cols-1 items-start gap-[14px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:gap-5">
        <StudioPanel title={t("standing")} data-testid="plan-card">
          {standing === null || headline === null ? (
            <p className="text-studio-muted text-sm leading-[1.9]" data-testid="plan-none">
              {t("none")}
            </p>
          ) : (
            <div className="grid grid-cols-1 justify-items-start gap-4" data-state={standing.state}>
              <div className="flex flex-wrap items-center gap-2">
                <StudioChip tone={tone} className="whitespace-normal" >
                  <span data-testid="plan-standing">{headline}</span>
                </StudioChip>
                {standing.interval && (standing.state === "active" || standing.state === "ended") && (
                  <StudioChip tone="neutral" dot={false}>
                    {tPlan(`interval.${standing.interval}`)}
                  </StudioChip>
                )}
              </div>

              {plan?.price && (
                <p className="text-sm" data-testid="plan-price">
                  <span className="text-studio-muted">{tPlan("price")}: </span>
                  <strong className="text-studio-ink">
                    {formatMoney({ amount: plan.price.amount_minor, currency: plan.price.currency }, locale, {
                      trimZeroDecimals: true,
                    })}
                  </strong>
                  {tPlan.has(`interval.${plan.price.interval}`) && (
                    <span className="text-studio-muted"> · {tPlan(`interval.${plan.price.interval}`)}</span>
                  )}
                </p>
              )}

              {plan?.pay_url ? (
                <StudioButton kind="primary" icon={Wallet} href={plan.pay_url} external data-testid="plan-pay">
                  {tPlan("pay")}
                </StudioButton>
              ) : (
                <p className="text-studio-muted text-sm" data-testid="plan-contact">
                  {tPlan("contact")}
                </p>
              )}
            </div>
          )}
        </StudioPanel>

        <StudioPanel title={t("usage")}>
          <ul className="grid grid-cols-1 gap-5" data-testid="plan-usage">
            {usage.map((row) => {
              const sentence =
                row.limit === null ? tPlan("noLimit", { used: row.shown }) : tPlan("usedOf", { used: row.shown, limit: row.cap });
              return (
                <li key={row.key} data-testid={`plan-usage-${row.key}`} className="grid grid-cols-1 gap-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
                    <span className="text-studio-ink font-bold">{row.label}</span>
                    <span className="text-studio-muted">{sentence}</span>
                  </div>
                  {row.limit !== null && row.limit > 0 && (
                    <StudioMeter value={row.used} max={row.limit} label={`${row.label}: ${sentence}`} />
                  )}
                </li>
              );
            })}
          </ul>
        </StudioPanel>
      </div>
    </div>
  );
}
