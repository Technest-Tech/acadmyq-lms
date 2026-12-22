"use client";

import { ArrowLeft, BellRing, EyeOff, ReceiptText, VideoOff } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useContext, type ReactNode } from "react";
import { AuthContext } from "@/components/auth-provider";
import type { CourseSaleBlocker, LmsAttention } from "@/lib/api";
import { formatNumber } from "@/lib/money";

/**
 * "Needs you now" on the trainer's dashboard (docs/lms/v1 V1-08): what waits on the trainer, each
 * line with the page where it is dealt with. Receipts to review, published courses that are not on
 * offer (with the server's own reason — App\Services\Lms\CourseSale), videos whose processing failed.
 *
 * Renders nothing at all when nothing waits: an empty "all good" box on every visit teaches people
 * to stop reading it. Self-contained: the counts come in as props (App\Services\Lms\TrainerSetup),
 * and a redesigned dashboard can mount it unchanged.
 */

const REASONS: Record<CourseSaleBlocker, string> = {
  NO_LESSONS: "reason.NO_LESSONS",
  NO_READY_LESSON: "reason.NO_READY_LESSON",
  NO_PAYMENT_ROUTE: "reason.NO_PAYMENT_ROUTE",
};

export function LmsNeedsYou({ attention }: { attention: LmsAttention }) {
  const t = useTranslations("lms.attention");
  const locale = useLocale();
  const auth = useContext(AuthContext);
  // "No way to buy it" is fixed where the receiving accounts are, by whoever may change them.
  const fixesPayments = auth?.can("payment_method.manage") ?? false;

  const receipts = attention.receipts ?? 0;
  const offSale = attention.off_sale;
  const failed = attention.failed_videos;
  if (receipts <= 0 && offSale.count <= 0 && failed.count <= 0) return null;

  const offSaleMore = offSale.count - offSale.courses.length;
  const failedMore = failed.count - failed.lessons.length;

  return (
    <section
      data-testid="lms-needs-you"
      aria-labelledby="lms-needs-you-title"
      className="bg-card overflow-hidden rounded-2xl shadow-sm ring-1 ring-amber-500/30"
    >
      <h2
        id="lms-needs-you-title"
        className="flex items-center gap-2 border-b px-4 py-3 text-sm font-bold tracking-tight sm:px-5"
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-amber-500/15 text-amber-600 dark:text-amber-400">
          <BellRing className="size-3.5" aria-hidden />
        </span>
        {t("title")}
      </h2>

      <ul className="divide-y">
        {receipts > 0 && (
          <Need kind="receipts" Icon={ReceiptText} href="/lms/sales" action={t("receiptsAction")}>
            {t("receipts", { count: receipts, shown: formatNumber(receipts, locale) })}
          </Need>
        )}

        {offSale.courses.map((course) => {
          const toPayments = course.sale_blocker === "NO_PAYMENT_ROUTE" && fixesPayments;
          const reasonKey = course.sale_blocker !== null ? REASONS[course.sale_blocker] : undefined;
          return (
            <Need
              key={course.id}
              kind="off-sale"
              Icon={EyeOff}
              href={toPayments ? "/lms/payments" : `/lms/courses/${course.id}`}
              action={toPayments ? t("openPayments") : t("openCourse")}
            >
              {t("offSale", { title: course.title, reason: t(reasonKey ?? "reason.other") })}
            </Need>
          );
        })}
        {offSaleMore > 0 && (
          <Need kind="off-sale-more" Icon={EyeOff} href="/lms/courses" action={t("allCourses")}>
            {t("offSaleMore", { count: offSaleMore, shown: formatNumber(offSaleMore, locale) })}
          </Need>
        )}

        {failed.lessons.map((lesson) => (
          <Need
            key={lesson.lesson_id}
            kind="failed-video"
            Icon={VideoOff}
            href={`/lms/courses/${lesson.course_id}`}
            action={t("openCourse")}
          >
            {t("failedVideo", { lesson: lesson.lesson_title, course: lesson.course_title })}
          </Need>
        ))}
        {failedMore > 0 && (
          <Need kind="failed-video-more" Icon={VideoOff} href="/lms/courses" action={t("allCourses")}>
            {t("failedMore", { count: failedMore, shown: formatNumber(failedMore, locale) })}
          </Need>
        )}
      </ul>
    </section>
  );
}

/** One thing waiting: what it is, and the one place to go for it. */
function Need({
  kind,
  Icon,
  href,
  action,
  children,
}: {
  kind: string;
  Icon: LucideIcon;
  href: string;
  action: string;
  children: ReactNode;
}) {
  return (
    <li data-need={kind} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center sm:gap-3 sm:px-5">
      <div className="flex min-w-0 flex-1 items-start gap-2.5">
        <Icon className="mt-0.5 size-4 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden />
        <p className="min-w-0 flex-1 text-sm leading-relaxed break-words">{children}</p>
      </div>
      <Link
        href={href}
        className="text-primary hover:bg-primary/10 ms-6 inline-flex min-h-9 shrink-0 items-center gap-1 self-start rounded-lg px-2.5 py-1.5 text-xs font-bold transition-colors sm:ms-0 sm:self-auto"
      >
        {action}
        <ArrowLeft className="size-3.5 ltr:rotate-180" aria-hidden />
      </Link>
    </li>
  );
}
