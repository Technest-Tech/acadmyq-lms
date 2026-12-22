"use client";

import { Award, ChevronRight, LogOut, Play, Ticket } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { useLearn, useLearnHref } from "@/components/learn/context";
import { CourseCover } from "@/components/learn/new/art";
import { LearnBookGrid } from "@/components/learn/new/book-card";
import { LearnProgress } from "@/components/learn/new/course-card";
import { LearnOrderStatus, LearnPageSkeleton, LearnSignInFirst } from "@/components/learn/new/pay";
import {
  LearnButton,
  LearnContainer,
  LearnEmpty,
  LearnFailed,
  LearnMoreLink,
  LearnNote,
  LearnPageHeader,
} from "@/components/learn/new/ui";
import { useCoursePrice } from "@/components/learn/storefront";
import { useLibrary, type LibraryCourse } from "@/components/learn/use-library";

/**
 * The learner's library in the new look. It opens on the one thing they came for, the lesson they
 * stopped at, and only that is a solid button; everything else they have here follows it.
 */
export function LearnLibrary() {
  const t = useTranslations("learn");
  const href = useLearnHref();
  const { learner, loading, commerce, openRedeem } = useLearn();
  const library = useLibrary();
  const { courses, current, others, codes, books, booksFailed } = library;

  if (loading) return <LearnPageSkeleton />;
  if (learner === null) return <LearnSignInFirst title={t("new.library.signIn")} />;

  const firstName = learner.full_name.trim().split(/\s+/)[0] ?? "";

  return (
    <>
      <LearnPageHeader title={t("me.title", { name: firstName })}>
        {commerce.codes && (
          <LearnButton kind="outline" size="md" icon={Ticket} onClick={openRedeem} className="mt-5">
            {t("redeem.cta")}
          </LearnButton>
        )}
      </LearnPageHeader>

      <LearnContainer className="grid grid-cols-1 items-start gap-x-14 gap-y-12 py-10 sm:py-14 lg:grid-cols-[minmax(0,1fr)_19rem]">
        <div className="min-w-0 space-y-12">
          {library.failed ? (
            <LearnFailed onRetry={library.retry} />
          ) : courses === null ? (
            <LearnPageSkeleton bare />
          ) : library.empty ? (
            <LearnEmpty title={t("new.library.empty")} hint={t("new.library.emptyHint")}>
              <LearnButton href={href("/courses")}>{t("new.library.browse")}</LearnButton>
            </LearnEmpty>
          ) : (
            <>
              {current && <Current item={current} />}
              {codes.length > 0 && <Codes library={library} />}
              {others.length > 0 && (
                <Part title={t(current ? "new.library.others" : "me.myCourses")}>
                  <ul className="border-learn-rule border-t">
                    {others.map((item) => (
                      <li key={item.course.id}>
                        <CourseRow item={item} />
                      </li>
                    ))}
                  </ul>
                </Part>
              )}
            </>
          )}

          {booksFailed ? (
            <LearnFailed message={t("new.library.booksFailed")} onRetry={library.retryBooks} />
          ) : (
            books !== null &&
            books.length > 0 && (
              <Part title={t("books.myLibrary")}>
                <LearnBookGrid books={books} owned className="lg:grid-cols-3" />
              </Part>
            )
          )}
        </div>

        <Aside library={library} />
      </LearnContainer>
    </>
  );
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-4 text-xl leading-[1.5] font-bold sm:text-2xl">{title}</h2>
      {children}
    </section>
  );
}

// ── courses ───────────────────────────────────────────────────────────────────

/** The player, at the lesson they stopped at. */
function useWatchHref(): (item: LibraryCourse) => string {
  const href = useLearnHref();
  return ({ course, progress }) =>
    href(`/watch/${course.slug}${progress?.next ? `?lesson=${progress.next.id}` : ""}`);
}

const percent = (item: LibraryCourse) =>
  item.progress && item.progress.total > 0
    ? (item.progress.done / item.progress.total) * 100
    : null;

function Current({ item }: { item: LibraryCourse }) {
  const t = useTranslations("learn");
  const { course, progress } = item;
  const href = useWatchHref()(item);
  const pct = percent(item);
  const started = (progress?.done ?? 0) > 0 || course.last_studied_at !== null;

  return (
    <Part title={t(started ? "new.library.continue" : "new.library.start")}>
      <article className="bg-learn-tint rounded-learn grid grid-cols-1 items-center gap-5 p-4 sm:p-5 md:grid-cols-[1fr_1.15fr] md:gap-8">
        <Link
          href={href}
          tabIndex={-1}
          aria-hidden
          className="group relative block aspect-[16/10] overflow-hidden rounded-xl"
        >
          <CourseCover
            course={course}
            eager
            className="transition-transform duration-500 group-hover:scale-[1.03]"
          />
        </Link>
        <div className="min-w-0 md:pe-3">
          <h3 dir="auto" className="text-xl leading-[1.5] font-bold break-words sm:text-2xl">
            {course.title}
          </h3>
          {progress?.next && (
            <p className="text-learn-muted mt-1.5 leading-[1.75] break-words">
              {t("new.library.next", { title: progress.next.title })}
            </p>
          )}
          {pct !== null && <LearnProgress value={pct} className="mt-4" />}
          <LearnButton href={href} icon={Play} className="mt-5 max-sm:w-full">
            {t(started ? "course.continue" : "me.start")}
          </LearnButton>
        </div>
      </article>
    </Part>
  );
}

function CourseRow({ item }: { item: LibraryCourse }) {
  const t = useTranslations("learn");
  const { course, finished } = item;
  const pct = percent(item);

  return (
    <Link
      href={useWatchHref()(item)}
      className="learn-focus group border-learn-rule flex min-w-0 items-center gap-4 border-b py-4 sm:gap-6"
    >
      <span className="relative block aspect-[16/10] w-28 shrink-0 self-start overflow-hidden rounded-xl sm:w-40">
        <CourseCover course={course} />
      </span>
      <span className="min-w-0 flex-1">
        <span
          dir="auto"
          className="group-hover:text-learn-accent block leading-[1.6] font-bold break-words transition-colors sm:text-lg"
        >
          {course.title}
        </span>
        {finished ? (
          <span className="text-learn-ok mt-1 block text-[0.9375rem] font-bold">
            {t("me.finished")}
          </span>
        ) : pct !== null && pct > 0 ? (
          <LearnProgress value={pct} className="mt-2 max-w-xs" />
        ) : (
          <span className="text-learn-muted mt-1 block text-[0.9375rem]">
            {t("catalog.lessons", { count: course.lesson_count })}
          </span>
        )}
      </span>
      <ChevronRight
        className="text-learn-muted group-hover:text-learn-accent size-5 shrink-0 transition-colors rtl:rotate-180"
        aria-hidden
      />
    </Link>
  );
}

/** The learner's own codes that still have something for them: opened since, or not open yet. */
function Codes({ library }: { library: ReturnType<typeof useLibrary> }) {
  const t = useTranslations("learn");
  const { lapsed } = useLearn();
  return (
    <section className="space-y-3">
      {library.codes.map(({ code, ready_count: ready, pending_count: pending }) => (
        <div
          key={code}
          className="border-learn-rule rounded-learn flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border p-4 sm:p-5"
        >
          <div className="min-w-0 flex-1 basis-64">
            <h2 className="flex items-center gap-2 font-bold">
              <Ticket className="text-learn-accent size-5 shrink-0" aria-hidden />
              <bdi className="break-all">{t("new.library.code", { code })}</bdi>
            </h2>
            {ready > 0 && (
              <p className="mt-1 leading-[1.75]">{t("new.library.codeReady", { count: ready })}</p>
            )}
            {pending > 0 && (
              <p className="text-learn-muted mt-1 leading-[1.75]">
                {t("new.library.codeWaiting", { count: pending })}
              </p>
            )}
          </div>
          {/* A lapsed site takes no code at all, so nothing is offered that would be refused. */}
          {ready > 0 && !lapsed && (
            <LearnButton
              kind="outline"
              size="md"
              loading={library.opening === code}
              disabled={library.opening !== null}
              onClick={() => void library.openCode(code)}
            >
              {t("new.library.codeAdd")}
            </LearnButton>
          )}
        </div>
      ))}
      {library.codeError && <LearnNote tone="bad">{library.codeError}</LearnNote>}
    </section>
  );
}

// ── certificates, orders, the account ─────────────────────────────────────────

function Aside({ library }: { library: ReturnType<typeof useLibrary> }) {
  const t = useTranslations("learn");
  const href = useLearnHref();
  const price = useCoursePrice();
  const { learner, logout } = useLearn();
  const { certificates, orders } = library;
  if (learner === null) return null;

  return (
    <aside className="min-w-0 space-y-10">
      {certificates.length > 0 && (
        <SidePart title={t("me.certificates")}>
          <ul className="border-learn-rule divide-learn-rule divide-y border-y">
            {certificates.map(({ course }) => (
              <li key={course.id}>
                <Link
                  href={href(`/certificate/${course.slug}`)}
                  className="learn-focus hover:text-learn-accent flex min-h-12 items-center gap-3 py-3 leading-[1.6] font-bold transition-colors"
                >
                  <Award className="text-learn-accent size-5 shrink-0" aria-hidden />
                  <span dir="auto" className="min-w-0 break-words">
                    {t("new.library.certificateOf", { title: course.title })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </SidePart>
      )}

      {orders.length > 0 && (
        <SidePart title={t("new.library.lastOrders")}>
          <ul className="border-learn-rule divide-learn-rule mb-2 divide-y border-y">
            {orders.map((order) => (
              <li key={order.id}>
                <Link
                  href={href(`/orders/${order.order_number}`)}
                  className="learn-focus group block py-3.5"
                >
                  <span
                    dir="auto"
                    className="group-hover:text-learn-accent block leading-[1.6] font-bold break-words transition-colors"
                  >
                    {order.course_title}
                  </span>
                  <span className="mt-1.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
                    <LearnOrderStatus status={order.status} />
                    <bdi className="font-learn font-bold whitespace-nowrap">{price(order)}</bdi>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
          <LearnMoreLink href={href("/orders")}>{t("orders.allOrders")}</LearnMoreLink>
        </SidePart>
      )}

      <SidePart title={t("me.account")}>
        <div className="bg-learn-sunken rounded-learn p-4 text-[0.9375rem] leading-relaxed sm:p-5">
          <p dir="auto" className="font-bold break-words">
            {learner.full_name}
          </p>
          <p className="text-learn-muted">
            <bdi className="break-all">{learner.email}</bdi>
          </p>
          {learner.phone && (
            <p className="text-learn-muted">
              <bdi dir="ltr">{learner.phone}</bdi>
            </p>
          )}
          <LearnButton
            kind="outline"
            size="md"
            icon={LogOut}
            onClick={() => void logout()}
            className="mt-4"
          >
            {t("auth.logout")}
          </LearnButton>
        </div>
      </SidePart>
    </aside>
  );
}

function SidePart({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2 className="mb-3 text-lg leading-[1.5] font-bold">{title}</h2>
      {children}
    </section>
  );
}
