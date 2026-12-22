"use client";

import { ArrowLeft, Check, CircleHelp, Copy, ExternalLink, Rocket, X } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useContext, useEffect, useState } from "react";
import { AuthContext } from "@/components/auth-provider";
import { shareableUrl, useCopyLink } from "@/components/courses/course-link";
import { useHelp } from "@/components/help/help-provider";
import type { LmsSetup, LmsSetupStep } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { cn } from "@/lib/utils";

/**
 * "Start here" for a new course-platform account (docs/lms/v1 V1-08): the steps from an empty
 * account to a course link the trainer can send, at the top of their dashboard.
 *
 * The course platform's twin of the school's card (components/help/getting-started.tsx), and built
 * the same way: each step ticks itself from what the account really holds (the server looks —
 * App\Services\Lms\TrainerSetup — nobody marks anything by hand), names the exact page it is done
 * on, and offers the help for that task. The next undone step carries the only filled button; the
 * others stay reachable, so a trainer who gives free courses is never stuck behind "add a payment
 * method". Closing the card is remembered on this device; it leaves by itself when all is done.
 *
 * Self-contained on purpose: the answer comes in as props and nothing here leans on the dashboard
 * that mounts it, so a redesigned screen can mount it unchanged.
 */

interface StepDef {
  step: LmsSetupStep;
  /** Who can do this step: without the permission the row is left out. */
  permission: string;
  /** The help that explains it: topic id and task id (src/content/help/topics.ts). */
  help: readonly [topic: string, task: string];
}

/** The steps in the order a trainer takes them. */
export const LMS_SETUP_STEPS: readonly StepDef[] = [
  { step: "site", permission: "course.manage", help: ["lms-site", "identity"] },
  { step: "payment", permission: "payment_method.manage", help: ["lms-payments", "add"] },
  { step: "lesson", permission: "course.manage", help: ["lms-courses", "lesson"] },
  { step: "publish", permission: "course.manage", help: ["lms-courses", "publish"] },
  { step: "learner", permission: "course.read", help: ["lms-courses", "share"] },
];

/** The exact page a step is done on. The course steps go to the course already started, if any. */
function hrefFor(step: LmsSetupStep, setup: LmsSetup): string {
  switch (step) {
    case "site":
      return "/lms/site";
    case "payment":
      return "/lms/payments";
    default:
      return setup.course_id !== null ? `/lms/courses/${setup.course_id}` : "/lms/courses";
  }
}

const dismissedKey = (academyId: string) => `academiq:lms-setup:dismissed:${academyId}`;

export function LmsSetupCard({
  setup,
  hasAddress,
}: {
  setup: LmsSetup;
  /** Does the trainer's site have an address yet? Without one the first step is ours to do. */
  hasAddress: boolean;
}) {
  const t = useTranslations("lms.setup");
  const locale = useLocale();
  const auth = useContext(AuthContext);
  const { openHelp } = useHelp();
  const academyId = auth?.session?.academyId ?? null;
  // Whoever builds the courses is setting the platform up; nobody else is asked to.
  const setsUp = auth?.can("course.manage") ?? false;
  const share = useCopyLink(setup.share?.url ?? null);

  // Hidden until the device has been asked: a card that flashes and goes is worse than a late one.
  const [dismissed, setDismissed] = useState(true);
  useEffect(() => {
    if (academyId === null) return;
    try {
      setDismissed(localStorage.getItem(dismissedKey(academyId)) === "1");
    } catch {
      // No storage: show the card; closing it lasts for this visit only.
      setDismissed(false);
    }
  }, [academyId]);

  if (academyId === null || !setsUp || dismissed || !setup.show) return null;

  const steps = LMS_SETUP_STEPS.filter((item) => auth?.can(item.permission) ?? false);
  const doneCount = steps.filter((item) => setup.done[item.step]).length;
  if (steps.length === 0 || doneCount === steps.length) return null;

  const next = steps.find((item) => !setup.done[item.step]);
  const percent = Math.round((doneCount / steps.length) * 100);
  // In the workspace's own digits, as every other number on the dashboard is.
  const progress = t("progress", {
    done: formatNumber(doneCount, locale),
    total: formatNumber(steps.length, locale),
  });

  const dismiss = () => {
    setDismissed(true);
    try {
      localStorage.setItem(dismissedKey(academyId), "1");
    } catch {
      // ignore
    }
  };

  const bodyFor = (step: LmsSetupStep): string => {
    if (step === "site" && !hasAddress) return t("steps.site.bodyNoAddress");
    if (step === "learner" && setup.share === null) return t("steps.learner.bodyNoLink");
    return t(`steps.${step}.body`);
  };

  const actionLabel = (step: LmsSetupStep): string =>
    step === "lesson" && setup.course_id !== null ? t("steps.lesson.actionContinue") : t(`steps.${step}.action`);

  return (
    <section
      data-testid="lms-setup"
      aria-label={t("title")}
      className="bg-card ring-foreground/[0.07] relative overflow-hidden rounded-2xl shadow-sm ring-1"
    >
      <span
        aria-hidden
        className="from-primary/[0.07] pointer-events-none absolute inset-0 bg-gradient-to-br via-transparent to-transparent"
      />
      <div className="relative p-4 sm:p-5">
        <div className="flex items-start gap-3">
          <span className="bg-primary text-primary-foreground flex size-11 shrink-0 items-center justify-center rounded-2xl shadow-sm">
            <Rocket className="size-5" aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-base leading-tight font-extrabold sm:text-lg">{t("title")}</h2>
            <p className="text-muted-foreground mt-0.5 text-sm">{t("subtitle")}</p>
          </div>
          <button
            type="button"
            onClick={dismiss}
            aria-label={t("dismiss")}
            title={t("dismiss")}
            className="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring/60 -me-1 -mt-1 shrink-0 rounded-xl p-2 transition-colors outline-none focus-visible:ring-2"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>

        <div className="mt-4 flex items-center gap-3">
          <div
            role="progressbar"
            aria-valuemin={0}
            aria-valuemax={steps.length}
            aria-valuenow={doneCount}
            aria-label={progress}
            className="bg-muted h-2 min-w-0 flex-1 overflow-hidden rounded-full"
          >
            <div
              className="bg-primary h-full rounded-full transition-[width] duration-500"
              style={{ width: `${Math.max(percent, 4)}%` }}
            />
          </div>
          <span className="text-muted-foreground shrink-0 text-xs font-bold tabular-nums">
            {progress}
          </span>
        </div>

        <ol className="mt-4 grid grid-cols-1 gap-2">
          {steps.map((item, index) => {
            const done = setup.done[item.step];
            const current = item === next;
            const title = t(`steps.${item.step}.title`);
            // The last step is not done on a page of ours: it is done by sending the link out.
            const copies = item.step === "learner" && setup.share !== null;
            const actionClass = cn(
              "inline-flex min-h-9 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors",
              current ? "bg-primary text-primary-foreground hover:opacity-90" : "text-primary hover:bg-primary/10",
            );

            return (
              <li
                key={item.step}
                data-step={item.step}
                data-done={done}
                data-current={current}
                className={cn(
                  "flex flex-col gap-3 rounded-xl p-3 ring-1 sm:flex-row sm:items-center",
                  done && "bg-muted/40 ring-border/50",
                  current && "bg-card ring-primary/40 shadow-sm",
                  !done && !current && "ring-border/70",
                )}
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <span
                    className={cn(
                      "flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-bold tabular-nums",
                      done
                        ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                        : current
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted text-muted-foreground",
                    )}
                  >
                    {done ? <Check className="size-4" aria-hidden /> : index + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p
                      className={cn(
                        "text-sm leading-snug font-bold break-words",
                        done && "text-muted-foreground line-through decoration-1",
                      )}
                    >
                      {title}
                    </p>
                    {!done && (
                      <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed break-words">
                        {bodyFor(item.step)}
                      </p>
                    )}
                    {done && item.step === "payment" && setup.payment_not_needed && (
                      <p className="text-muted-foreground mt-0.5 text-xs leading-relaxed break-words">
                        {t("steps.payment.notNeeded")}
                      </p>
                    )}
                    {copies && !done && share.copied && (
                      <p role="status" className="mt-1 text-xs font-semibold text-emerald-600 dark:text-emerald-400">
                        {t("copied")}
                      </p>
                    )}
                  </div>
                </div>

                {!done && (
                  <div className="flex shrink-0 flex-wrap items-center gap-1 ps-10 sm:ps-0">
                    {copies ? (
                      <>
                        <button
                          type="button"
                          onClick={share.copy}
                          className={actionClass}
                          {...(current ? { "data-primary": "" } : {})}
                        >
                          <Copy className="size-3.5" aria-hidden />
                          {t("steps.learner.action")}
                        </button>
                        <a
                          href={shareableUrl(setup.share!.url)}
                          target="_blank"
                          rel="noreferrer"
                          aria-label={t("openCoursePage")}
                          title={t("openCoursePage")}
                          className="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring/60 inline-flex size-9 items-center justify-center rounded-lg transition-colors outline-none focus-visible:ring-2"
                        >
                          <ExternalLink className="size-4" aria-hidden />
                        </a>
                      </>
                    ) : (
                      // With no course on offer there is no link to send yet: the last step has
                      // nothing to press, and its text says what comes first.
                      item.step !== "learner" && (
                        <Link
                          href={hrefFor(item.step, setup)}
                          className={actionClass}
                          {...(current ? { "data-primary": "" } : {})}
                        >
                          {actionLabel(item.step)}
                          <ArrowLeft className="size-3.5 ltr:rotate-180" aria-hidden />
                        </Link>
                      )
                    )}
                    <button
                      type="button"
                      onClick={() => openHelp(item.help[0], item.help[1])}
                      aria-label={t("how", { step: title })}
                      title={t("howShort")}
                      className="text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:ring-ring/60 inline-flex min-h-9 items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-semibold transition-colors outline-none focus-visible:ring-2"
                    >
                      <CircleHelp className="size-3.5" aria-hidden />
                      <span>{t("howShort")}</span>
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
