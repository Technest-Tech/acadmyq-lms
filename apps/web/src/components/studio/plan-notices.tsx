"use client";

import { CalendarClock, HardDrive } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { LmsDashboard } from "@/lib/api";
import { numeralLocale } from "@/lib/numerals";
import { StudioButton } from "./button";
import { StudioNote } from "./feedback";
import { formatBytes } from "./format";
import { STUDIO_PLAN_HREF } from "./nav";

export function studioPlanDate(iso: string | null, locale: string): string {
  if (!iso) return "";
  return new Intl.DateTimeFormat(numeralLocale(locale), { dateStyle: "medium" }).format(new Date(iso));
}

/**
 * The two things about the account a trainer must not miss, said once at the top of the home:
 * the trial or paid period is about to end (or has), and the media storage is nearly full (or is).
 * Nothing shows while all is well. Each links to the plan page, where the numbers and the way to
 * renew are.
 *
 * The sentences are the ones the old dashboard used (`lms.dashboard.*`): the server decides when
 * to warn (`standing.warn`, `storage.state`), this only says it.
 */
export function StudioPlanNotices({ dashboard, className }: { dashboard: LmsDashboard | null; className?: string }) {
  const t = useTranslations("studio.plan");
  const tPlan = useTranslations("lms.dashboard.plan");
  const tDash = useTranslations("lms.dashboard");
  const locale = useLocale();
  if (dashboard === null) return null;

  const standing = dashboard.plan?.standing ?? null;
  const storage = dashboard.storage;

  let planLine: string | null = null;
  let planEnded = false;
  if (standing !== null && standing.warn) {
    const running = standing.state === "trial" || standing.state === "active";
    const date = studioPlanDate(running ? standing.ends_at : standing.since, locale);
    const days = standing.days_left ?? 0;
    planEnded = !running;
    planLine =
      standing.state === "trial"
        ? tPlan("bannerTrial", { date, days })
        : standing.state === "active"
          ? tPlan("bannerActive", { date, days })
          : standing.state === "trial_ended"
            ? tPlan("bannerTrialEnded", { date })
            : standing.state === "ended"
              ? tPlan("bannerEnded", { date })
              : tPlan("bannerPaused");
  }

  const over = storage.over_bytes ?? 0;
  const storageLine =
    storage.state === "full"
      ? over > 0
        ? tDash("storageOver", { over: formatBytes(over, locale) })
        : tDash("storageFull")
      : storage.state === "near"
        ? tDash("storageNear", { percent: storage.percent ?? 0 })
        : null;

  if (planLine === null && storageLine === null) return null;

  const toPlan = (
    <StudioButton href={STUDIO_PLAN_HREF} kind="outline" size="sm">
      {t("open")}
    </StudioButton>
  );

  return (
    <div className={className}>
      <div className="grid grid-cols-1 gap-3">
        {planLine !== null && standing !== null && (
          <StudioNote tone={planEnded ? "bad" : "wait"} icon={CalendarClock} action={toPlan} data-testid="plan-notice" data-state={standing.state}>
            {planLine}
          </StudioNote>
        )}
        {storageLine !== null && (
          <StudioNote
            tone={storage.state === "full" ? "bad" : "wait"}
            icon={HardDrive}
            action={toPlan}
            data-testid="storage-notice"
            data-state={storage.state}
          >
            {storageLine}
          </StudioNote>
        )}
      </div>
    </div>
  );
}
