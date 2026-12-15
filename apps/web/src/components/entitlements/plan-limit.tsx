"use client";

import { ArrowUpCircle, GraduationCap, Users, X } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { getEntitlements, type PlanLimitPayload } from "@/lib/api";
import { cn } from "@/lib/utils";

/** What the subscription counts: the two caps a management client has (FeatureCatalog MANAGEMENT). */
export type PlanResource = "students" | "teachers";

const LIMIT_KEY: Record<PlanResource, string> = { students: "maxStudents", teachers: "maxTeachers" };
const ICON: Record<PlanResource, typeof Users> = { students: GraduationCap, teachers: Users };

/** From this share of the cap on, the academy is told it is running out. */
const NEAR_RATIO = 0.9;

export type PlanUsageState = "ok" | "near" | "full";

/** Where an academy stands against one cap. No cap (null) is never a warning. */
export function planUsageState(used: number, limit: number | null | undefined): PlanUsageState {
  if (limit === null || limit === undefined || limit <= 0) return "ok";
  if (used >= limit) return "full";
  return used / limit >= NEAR_RATIO ? "near" : "ok";
}

const TONE: Record<Exclude<PlanUsageState, "ok">, { box: string; icon: string; bar: string; cta: string }> = {
  near: {
    box: "border-amber-300/60 bg-amber-50 text-amber-900 dark:border-amber-900/40 dark:bg-amber-950/30 dark:text-amber-100",
    icon: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    bar: "bg-amber-500",
    cta: "bg-amber-600 text-white hover:bg-amber-700",
  },
  full: {
    box: "border-rose-300/60 bg-rose-50 text-rose-900 dark:border-rose-900/40 dark:bg-rose-950/30 dark:text-rose-100",
    icon: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
    bar: "bg-rose-500",
    cta: "bg-rose-600 text-white hover:bg-rose-700",
  },
};

/**
 * One cap's notice: what the subscription allows, how much of it is used, and the way to raise it.
 * The same card serves the early warning (near), the standing notice (full) and the refusal a
 * create form gets back from the server — so an academy reads one message, not three.
 */
export function PlanLimitNotice({
  resource,
  used,
  limit,
  state,
  onDismiss,
  className,
}: {
  resource: PlanResource;
  used: number;
  limit: number;
  state: Exclude<PlanUsageState, "ok">;
  onDismiss?: () => void;
  className?: string;
}) {
  const t = useTranslations("entitlements.limit");
  const { can } = useAuth();
  const tone = TONE[state];
  const Icon = ICON[resource];
  const left = Math.max(0, limit - used);
  const percent = Math.min(100, Math.round((used / limit) * 100));

  return (
    <div
      role={state === "full" ? "alert" : "status"}
      data-testid={`plan-limit-${resource}`}
      data-state={state}
      className={cn("flex items-start gap-3 rounded-xl border p-3.5 sm:p-4", tone.box, className)}
    >
      <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", tone.icon)}>
        <Icon className="size-4.5" aria-hidden />
      </span>
      <div className="min-w-0 flex-1 space-y-2">
        <div>
          <p className="text-sm font-bold">{t(`${state}Title.${resource}`)}</p>
          <p className="mt-0.5 text-sm leading-relaxed opacity-90">
            {state === "full" ? t(`fullBody.${resource}`, { limit }) : t(`nearBody.${resource}`, { used, limit, left })}
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
            <div className={cn("h-full rounded-full", tone.bar)} style={{ width: `${percent}%` }} />
          </div>
          <span className="shrink-0 text-xs font-semibold tabular-nums" dir="ltr">
            {used} / {limit}
          </span>
        </div>
        {can("support.manage") ? (
          <Link
            href="/support"
            data-testid="plan-limit-cta"
            className={cn("inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold shadow-sm transition-colors", tone.cta)}
          >
            <ArrowUpCircle className="size-3.5" aria-hidden />
            {t("cta")}
          </Link>
        ) : (
          <p className="text-xs opacity-80">{t("askOwner")}</p>
        )}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label={t("dismiss")}
          className="shrink-0 opacity-50 transition-opacity hover:opacity-100"
        >
          <X className="size-4" />
        </button>
      )}
    </div>
  );
}

/** The refusal a create form got back (`asPlanLimit`), said the same way as the standing notice. */
export function PlanLimitReached({ payload, className }: { payload: PlanLimitPayload; className?: string }) {
  const resource: PlanResource = payload.resource === "teachers" ? "teachers" : "students";
  const limit = payload.limit ?? payload.current;
  return <PlanLimitNotice resource={resource} used={payload.current} limit={limit} state="full" className={className} />;
}

const DISMISS_PREFIX = "plan-limit-dismissed:";

/**
 * The standing warning on the dashboard and on the Students / Teachers pages: nothing while there
 * is room, an amber notice from 90% of the cap, a red one once it is full. The amber one can be put
 * away — it comes back when the count moves; the red one stays, because adding is refused.
 *
 * Shown only to someone who can add that kind of person: nobody else can act on it.
 */
export function PlanUsageBanner({ only, className }: { only?: PlanResource; className?: string }) {
  const { can, session } = useAuth();
  const [rows, setRows] = useState<{ resource: PlanResource; used: number; limit: number; state: Exclude<PlanUsageState, "ok"> }[]>([]);
  const [dismissed, setDismissed] = useState<string[]>([]);

  const canStudents = can("student.create");
  const canTeachers = can("teacher.create");
  const academyId = session?.academyId ?? null;

  useEffect(() => {
    if (academyId === null) return;
    const wanted = (["students", "teachers"] as const).filter(
      (r) => (only === undefined || only === r) && (r === "students" ? canStudents : canTeachers),
    );
    if (wanted.length === 0) return;
    let alive = true;
    getEntitlements()
      .then((e) => {
        if (!alive) return;
        const next = wanted.flatMap((resource) => {
          const limit = e.limits?.[LIMIT_KEY[resource]] ?? null;
          const used = e.usage?.[resource] ?? 0;
          const state = planUsageState(used, limit);
          return state === "ok" || limit === null ? [] : [{ resource, used, limit, state }];
        });
        setRows(next);
        setDismissed(
          next
            .map((r) => `${DISMISS_PREFIX}${academyId}:${r.resource}:${r.used}/${r.limit}`)
            .filter((k) => {
              try {
                return window.localStorage.getItem(k) === "1";
              } catch {
                return false;
              }
            }),
        );
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [academyId, only, canStudents, canTeachers]);

  const shown = rows.filter((r) => r.state === "full" || !dismissed.includes(`${DISMISS_PREFIX}${academyId}:${r.resource}:${r.used}/${r.limit}`));
  if (shown.length === 0) return null;

  return (
    <div className={cn("space-y-2", className)} data-testid="plan-usage-banner">
      {shown.map((r) => {
        const key = `${DISMISS_PREFIX}${academyId}:${r.resource}:${r.used}/${r.limit}`;
        return (
          <PlanLimitNotice
            key={r.resource}
            resource={r.resource}
            used={r.used}
            limit={r.limit}
            state={r.state}
            onDismiss={
              r.state === "near"
                ? () => {
                    try {
                      window.localStorage.setItem(key, "1");
                    } catch {
                      // private mode: put away for this visit only
                    }
                    setDismissed((d) => [...d, key]);
                  }
                : undefined
            }
          />
        );
      })}
    </div>
  );
}
