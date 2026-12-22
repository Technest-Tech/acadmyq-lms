"use client";

import { Check, CircleAlert, CircleCheck, Copy, ExternalLink, Globe, Plus, Wallet } from "lucide-react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/components/auth-provider";
import { shareableUrl, useCopyLink } from "@/components/courses/course-link";
import { missingBeforeSale } from "@/components/courses/sale-notice";
import type { CourseEditorState } from "@/components/courses/use-course-editor";
import { StudioButton } from "../button";
import { StudioPanel } from "../panel";
import { CourseStatusChip } from "./course-status";

/**
 * The first thing in the editor: where the course stands with a buyer.
 *
 *  - not published: everything still missing before it can be sold, each with the way to fix it, or
 *    that nothing is;
 *  - published: its link, ready to send;
 *  - published and not on sale: why, and the fix. The link stays, because the page does.
 *
 * The reasons are the server's (`sale_blocker` and the facts beside it), so they speak about the
 * course as it was last saved, and the card says so while there are unsaved edits.
 */
export function CourseStanding({ editor, onAddLesson }: { editor: CourseEditorState; onAddLesson: () => void }) {
  const t = useTranslations("courses");
  const tStudio = useTranslations("studio.courses.standing");
  const { can } = useAuth();
  const { data, canManage, lessonCount, saleNotice, dirty, busy } = editor;
  if (data === null) return null;
  const { course } = data;
  const published = course.status === "PUBLISHED";

  const missing = published ? (saleNotice ? [saleNotice] : []) : missingBeforeSale(course, lessonCount);
  const seesPayments = can("course_order.read") || can("payment_method.manage");

  return (
    <StudioPanel data-testid="course-standing" className="mb-[14px] grid grid-cols-1 gap-3.5 md:mb-5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <CourseStatusChip course={course} />
        <p className="text-studio-muted min-w-0 flex-1 basis-[15em] text-sm leading-[1.8]" data-testid="standing-line">
          {missing.length > 0 && !published
            ? tStudio("missing")
            : published
              ? course.sale_blocker
                ? tStudio("offSale")
                : tStudio("live")
              : t(`editor.statusHint.${course.status}`)}
        </p>
      </div>

      {canManage && missing.length > 0 && (
        <ul className="border-studio-rule divide-studio-rule divide-y border-t" data-testid="course-missing">
          {missing.map((item) => (
            <li key={item.key} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3 last:pb-0">
              <CircleAlert className="text-studio-wait size-5 shrink-0" aria-hidden strokeWidth={1.85} />
              <p className="text-studio-ink min-w-0 flex-1 basis-[14em] text-sm leading-[1.8]">{t(item.key)}</p>
              {item.fix === "payments" && seesPayments && (
                <StudioButton size="sm" icon={Wallet} disabled={busy} onClick={() => void editor.openPayments()} className="max-sm:ms-8">
                  {t("editor.openPayments")}
                </StudioButton>
              )}
              {lessonCount === 0 && item.fix === "content" && (
                <StudioButton size="sm" icon={Plus} disabled={busy} onClick={onAddLesson} className="max-sm:ms-8">
                  {t("editor.addLesson")}
                </StudioButton>
              )}
            </li>
          ))}
        </ul>
      )}

      {canManage && !published && missing.length === 0 && (
        <p className="text-studio-ok flex items-center gap-2 text-sm font-bold" data-testid="course-ready">
          <CircleCheck className="size-5 shrink-0" aria-hidden strokeWidth={1.85} />
          {tStudio("nothingMissing")}
        </p>
      )}

      {canManage && dirty && !published && <p className="text-studio-muted text-[13px]">{tStudio("asSaved")}</p>}

      {published && <PublicLink url={course.public_url ?? null} />}
    </StudioPanel>
  );
}

/** The address to send out: readable, one press to copy, one to open. The server builds it. */
function PublicLink({ url }: { url: string | null }) {
  const t = useTranslations("courses.link");
  const tSite = useTranslations("studio.overview.site");
  const { copied, copy } = useCopyLink(url);

  if (url === null) {
    return (
      <p className="text-studio-muted text-sm" data-testid="course-no-link">
        {tSite("none")}
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="course-public-link">
      <p dir="ltr" className="bg-studio-sunken text-studio-ink rounded-studio-control flex min-h-11 min-w-0 flex-1 basis-64 items-center gap-2 px-3 text-sm font-bold">
        <Globe className="text-studio-muted size-[18px] shrink-0" aria-hidden strokeWidth={1.85} />
        <span className="min-w-0 [overflow-wrap:anywhere]">{shareableUrl(url).replace(/^https?:\/\//, "")}</span>
      </p>
      <StudioButton kind="soft" icon={copied ? Check : Copy} onClick={copy} className="max-sm:basis-full">
        <span aria-live="polite">{copied ? t("copied") : t("copy")}</span>
      </StudioButton>
      <StudioButton icon={ExternalLink} href={url} external className="max-sm:basis-full">
        {t("open")}
      </StudioButton>
    </div>
  );
}
