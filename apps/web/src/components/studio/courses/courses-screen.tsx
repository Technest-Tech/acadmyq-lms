"use client";

import { Archive, Clapperboard, LayoutGrid, List, Lock, Plus, SearchX, Search } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useCoursesList, type CourseStatusFilter } from "@/components/courses/use-courses-list";
import { COURSE_STATUSES } from "@/lib/api";
import { cn } from "@/lib/utils";
import { StudioButton, StudioIconButton } from "../button";
import { StudioEmpty, StudioNote, StudioSkeleton } from "../feedback";
import { StudioPageHeader } from "../panel";
import { useStudioData } from "../studio-data";
import { ConfirmDialog } from "./confirm-dialog";
import { CourseCard } from "./course-card";
import { CreateCourseDialog } from "./create-course-dialog";

/** `/lms/courses` in the studio: the trainer's library. Without `course.read` it says so and asks for nothing. */
export function StudioCoursesScreen() {
  const t = useTranslations("courses");
  const { can } = useAuth();
  return can("course.read") ? <Library /> : <StudioEmpty icon={Lock} title={t("noAccess")} />;
}

/**
 * The approved library: a tab per status with its count, a search, and the courses as cards or as
 * rows. Every read and action is `useCoursesList`, the hook the school's own list uses; what is the
 * studio's is the drawing, and that a course just created opens in its editor.
 */
function Library() {
  const t = useTranslations("courses");
  const tStudio = useTranslations("studio.courses");
  const tOverview = useTranslations("studio.overview");
  const router = useRouter();
  const { refresh: refreshStudio } = useStudioData();
  const [asList, setAsList] = useState(false);
  const list = useCoursesList({
    onCreated: (id) => {
      refreshStudio();
      router.push(`/lms/courses/${id}`);
    },
  });
  const { rows, summary, filter, filtered, canManage, alert } = list;
  const openCreate = () => {
    list.dismissAlert();
    list.openCreate();
  };

  const createButton = (
    <StudioButton kind="primary" size="lg" icon={Plus} onClick={openCreate} data-testid="studio-create-course">
      {tOverview("createCourse")}
    </StudioButton>
  );
  const nothingAtAll =
    !list.loading && !list.loadFailed && !filtered && rows.length === 0 && (summary === null || summary.total === 0);

  return (
    <div data-testid="studio-courses">
      <StudioPageHeader
        title={t("title")}
        // An empty library has one "create", in the middle of the page.
        action={canManage && !nothingAtAll ? createButton : undefined}
      />

      {/* Over an open dialog the words are in the dialog; here they would be behind it. */}
      {alert !== null && !list.creating && list.deleting === null && !list.loadFailed && (
        <StudioNote tone={alert.variant === "error" ? "bad" : "info"} className="mb-4" data-testid="courses-alert">
          {alert.message}
        </StudioNote>
      )}

      {!nothingAtAll && (
        <div className="border-studio-rule mb-5 flex flex-col-reverse gap-3 border-b xl:flex-row xl:items-center xl:justify-between md:mb-6">
          <StatusTabs value={filter} onChange={list.setFilter} counts={summary} />
          <div className="flex items-center gap-2.5 xl:mb-3">
            <label className="bg-studio-surface border-studio-rule-strong focus-within:border-studio-blue rounded-studio-control flex min-h-11 min-w-0 flex-1 items-center gap-2 border px-3 focus-within:outline-2 focus-within:outline-studio-focus xl:w-60 xl:flex-none">
              <Search className="text-studio-subtle size-[18px] shrink-0" aria-hidden strokeWidth={1.85} />
              <input
                type="search"
                value={list.search}
                onChange={(e) => list.setSearch(e.target.value)}
                aria-label={t("search")}
                placeholder={t("search")}
                className="text-studio-ink placeholder:text-studio-muted min-w-0 flex-1 h-10 bg-transparent text-base outline-none md:text-sm"
              />
            </label>
            <div className="bg-studio-surface border-studio-rule-strong rounded-studio-control hidden shrink-0 items-center gap-0.5 border p-px sm:flex">
              <StudioIconButton
                icon={LayoutGrid}
                label={t("view.grid")}
                aria-pressed={!asList}
                onClick={() => setAsList(false)}
                className={cn(!asList && "bg-studio-tint text-studio-blue-ink")}
              />
              <StudioIconButton
                icon={List}
                label={t("view.list")}
                aria-pressed={asList}
                onClick={() => setAsList(true)}
                className={cn(asList && "bg-studio-tint text-studio-blue-ink")}
              />
            </div>
          </div>
        </div>
      )}

      {list.loadFailed ? (
        <StudioNote
          tone="bad"
          data-testid="courses-failed"
          action={
            <StudioButton size="sm" onClick={list.refresh} disabled={list.loading}>
              {tStudio("retry")}
            </StudioButton>
          }
        >
          {tStudio("loadFailed")}
        </StudioNote>
      ) : list.loading && rows.length === 0 ? (
        <Grid>
          {[0, 1, 2].map((i) => (
            <div key={i} data-testid="courses-loading" className="bg-studio-surface border-studio-rule rounded-studio overflow-hidden border">
              <StudioSkeleton className="aspect-[2.12] w-full rounded-none" />
              <div className="grid grid-cols-1 gap-3 p-4">
                <StudioSkeleton className="h-5 w-3/4" />
                <StudioSkeleton className="h-4 w-1/2" />
              </div>
            </div>
          ))}
        </Grid>
      ) : nothingAtAll ? (
        <StudioEmpty
          icon={Clapperboard}
          title={canManage ? tStudio("empty.title") : tOverview("catalogue.emptyTitle")}
          hint={canManage ? tStudio("empty.hint") : undefined}
          action={canManage ? createButton : undefined}
        />
      ) : rows.length === 0 ? (
        <StudioEmpty
          icon={list.search.trim() !== "" ? SearchX : filter === "ARCHIVED" ? Archive : Clapperboard}
          title={list.search.trim() !== "" ? tStudio("empty.search") : tStudio(`empty.${filter === "all" ? "DRAFT" : filter}`)}
          action={<StudioButton onClick={list.clearFilters}>{tStudio("empty.showAll")}</StudioButton>}
        />
      ) : (
        <div aria-busy={list.loading} className={cn("transition-opacity", list.loading && "opacity-60")}>
          <Grid list={asList}>
            {rows.map((course) => (
              <CourseCard
                key={course.id}
                course={course}
                canManage={canManage}
                list={asList}
                onStatus={(status, key) => void list.changeStatus(course, status, key)}
                onDelete={() => {
                  list.dismissAlert();
                  list.askDelete(course);
                }}
              />
            ))}
          </Grid>
          {list.total > rows.length && (
            <p className="text-studio-muted mt-5 text-center text-[13px]" data-testid="courses-more">
              {tStudio("onlyFirst", { shown: rows.length, total: list.total })}
            </p>
          )}
        </div>
      )}

      {list.creating && (
        <CreateCourseDialog
          busy={list.busy}
          currency={summary?.currency ?? null}
          error={alert?.variant === "error" ? alert.message : null}
          onClose={() => {
            list.dismissAlert();
            list.closeCreate();
          }}
          onCreate={(input) => void list.create(input)}
        />
      )}

      <ConfirmDialog
        open={list.deleting !== null}
        title={t("confirm.deleteCourse")}
        body={
          <>
            {t("confirm.deleteCourseBody")} <strong className="text-studio-ink [overflow-wrap:anywhere]">{list.deleting?.title}</strong>
          </>
        }
        confirmLabel={t("editor.deleteCourse")}
        busy={list.busy}
        error={alert?.variant === "error" ? alert.message : null}
        onCancel={() => {
          list.dismissAlert();
          list.cancelDelete();
        }}
        onConfirm={() => void list.confirmDelete()}
      />
    </div>
  );
}

function Grid({ list = false, children }: { list?: boolean; children: React.ReactNode }) {
  return (
    <div
      className={cn(
        "grid grid-cols-1",
        list ? "gap-3" : "gap-[14px] sm:grid-cols-2 lg:gap-5 min-[69.5rem]:grid-cols-3",
      )}
    >
      {children}
    </div>
  );
}

/** The four states as a row of tabs, each with how many courses it holds. Scrolls sideways when it must. */
function StatusTabs({
  value,
  onChange,
  counts,
}: {
  value: CourseStatusFilter;
  onChange: (value: CourseStatusFilter) => void;
  counts: { total: number; draft: number; published: number; archived: number } | null;
}) {
  const t = useTranslations("courses.filter");
  const tStudio = useTranslations("studio.courses");
  const tabs: { value: CourseStatusFilter; count: number | undefined }[] = [
    { value: "all", count: counts?.total },
    ...COURSE_STATUSES.map((s) => ({
      value: s,
      count: counts?.[s.toLowerCase() as "draft" | "published" | "archived"],
    })),
  ];

  return (
    <div role="group" aria-label={tStudio("status")} className="-mb-px flex min-w-0 gap-4 overflow-x-auto [scrollbar-width:none] sm:gap-6">
      {tabs.map((tab) => {
        const on = tab.value === value;
        return (
          <button
            key={tab.value}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(tab.value)}
            className={cn(
              "studio-focus -outline-offset-3! flex min-h-12 shrink-0 items-center gap-[7px] border-b-[3px] px-0.5 text-sm font-bold whitespace-nowrap transition-colors",
              on ? "border-studio-blue text-studio-blue" : "text-studio-muted hover:text-studio-blue-ink border-transparent",
            )}
          >
            {t(tab.value)}
            {tab.count !== undefined && (
              <span
                className={cn(
                  "inline-flex h-[21px] min-w-[21px] items-center justify-center rounded-md px-1 text-xs font-semibold",
                  on ? "bg-studio-tint-strong text-studio-blue-ink" : "bg-studio-sunken text-studio-subtle",
                )}
              >
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}
