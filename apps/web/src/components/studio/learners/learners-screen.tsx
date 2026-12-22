"use client";

import { Download, FileUp, Lock, Plus, SearchX, Users } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useCourseLearners } from "@/components/courses/use-course-learners";
import type { CourseLearnerRow, LearnerAddStatus } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { StudioChip, StudioEmpty, StudioMeter, StudioNote, StudioSkeleton } from "../feedback";
import { StudioInitial, StudioList, StudioListRow } from "../list";
import { STUDIO_PLAN_HREF } from "../nav";
import { useNextStep } from "../next-step";
import { StudioPageHeader, StudioPanel } from "../panel";
import { useStudioData } from "../studio-data";
import { StudioTable, StudioTd, StudioTh, StudioTr } from "../table";
import { StudioSearch, StudioTabs } from "../toolbar";
import { AddLearnerDialog } from "./add-learner-dialog";
import { ImportLearnersDialog } from "./import-dialog";
import { LearnerDialog, Progress } from "./learner-dialog";

type LearnerTab = "all" | CourseLearnerRow["status"];

/** How many rows are drawn at a time: the server sends everyone at once. */
const STEP = 50;

/**
 * The studio's learners (`/lms/learners`): who signed up, how to reach them, what they can open and
 * how far they got. A row opens the learner, where access is taken back, returned or blocked. The
 * trainer adds one by hand or a list from a file, and takes what is listed away as an Excel file.
 *
 * Seats are counted from the rows themselves (active learners, the server's own rule) against the
 * plan's limit from the frame's data, so blocking someone frees the seat on screen at once. With no
 * limit set there is no seats line.
 */
export function StudioLearnersScreen() {
  const t = useTranslations("studio");
  const tCourses = useTranslations("courses");
  const tLearners = useTranslations("courses.learners");
  const tSales = useTranslations("courses.sales");
  const locale = useLocale();
  const { can } = useAuth();
  const { dashboard, refresh: refreshStudio } = useStudioData();
  const allowed = can("learner.read");

  const list = useCourseLearners({ enabled: allowed });
  const { rows, visible, stats, loading, failed, search, setSearch } = list;
  const [tab, setTab] = useState<LearnerTab>("all");
  const [limit, setLimit] = useState(STEP);
  const [openId, setOpenId] = useState<string | null>(null);
  /** The window for a new student, or for more courses for the one given. */
  const [adding, setAdding] = useState<{ learner: CourseLearnerRow | null } | null>(null);
  const [importing, setImporting] = useState(false);
  const [added, setAdded] = useState<{ status: LearnerAddStatus; email: string; given: boolean } | null>(null);
  const canManage = can("access_code.manage");

  const shown = useMemo(() => (tab === "all" ? visible : visible.filter((r) => r.status === tab)), [visible, tab]);

  if (!allowed) return <StudioEmpty icon={Lock} title={t("overview.noAccess")} />;

  const searching = search.trim() !== "";
  const nobody = rows.length === 0;
  const seats = dashboard?.plan?.usage.learners.limit ?? null;
  const known = !nobody || (!loading && !failed);

  function reread() {
    list.refresh();
    refreshStudio();
  }

  return (
    <div data-testid="studio-learners">
      <StudioPageHeader
        title={t("nav.lmsLearners")}
        subtitle={tLearners("subtitle")}
        action={
          <>
            {!nobody && (
              <StudioButton
                icon={Download}
                disabled={list.exporting || shown.length === 0}
                onClick={() => void list.exportRows(shown)}
                data-testid="studio-learners-export"
              >
                {list.exporting ? tSales("exporting") : tSales("export")}
              </StudioButton>
            )}
            {canManage && (
              <>
                <StudioButton icon={FileUp} onClick={() => setImporting(true)} data-testid="studio-learners-import">
                  {t("learners.import.open")}
                </StudioButton>
                <StudioButton kind="primary" icon={Plus} onClick={() => setAdding({ learner: null })} data-testid="studio-learners-add">
                  {t("learners.add.title")}
                </StudioButton>
              </>
            )}
          </>
        }
      />

      {list.exportFailed && (
        <StudioNote tone="bad" className="mb-[14px] lg:mb-5">
          {t("orders.exportFailed")}
        </StudioNote>
      )}
      {added !== null && (
        <StudioNote
          tone={added.status === "unchanged" ? "wait" : "info"}
          className="mb-[14px] lg:mb-5"
          data-testid="studio-learner-added"
          action={
            <StudioButton size="sm" kind="quiet" onClick={() => setAdded(null)}>
              {t("common.close")}
            </StudioButton>
          }
        >
          {t.rich(`learners.add.${added.given && added.status === "opened" ? "given" : added.status}`, {
            email: () => <bdi>{added.email}</bdi>,
          })}
        </StudioNote>
      )}

      {seats !== null && known && <Seats used={stats.active} limit={seats} />}

      <StudioPanel flush aria-busy={loading}>
        {!nobody && (
          <>
            <StudioTabs<LearnerTab>
              label={t("learners.tabs")}
              value={tab}
              onChange={(next) => {
                setTab(next);
                setLimit(STEP);
              }}
              options={[
                { value: "all", label: tSales("tab.all"), count: searching ? undefined : stats.total },
                { value: "ACTIVE", label: tLearners("active"), count: searching ? undefined : stats.active },
                { value: "BLOCKED", label: tLearners("blocked"), count: searching ? undefined : stats.blocked },
              ]}
              className="pt-1"
            />
            <div className="border-studio-rule border-b px-4 py-3.5 md:px-6">
              <StudioSearch
                value={search}
                onChange={(value) => {
                  setSearch(value);
                  setLimit(STEP);
                }}
                label={t("learners.search")}
                placeholder={t("learners.searchPlaceholder")}
                className="md:max-w-sm"
              />
            </div>
          </>
        )}

        {failed ? (
          <div className="p-4 md:p-6">
            <StudioNote
              tone="bad"
              data-testid="studio-learners-failed"
              action={
                <StudioButton size="sm" onClick={list.refresh}>
                  {t("overview.sales.retry")}
                </StudioButton>
              }
            >
              {t("learners.failed")}
            </StudioNote>
          </div>
        ) : nobody && loading ? (
          <div className="grid grid-cols-1 gap-3 p-4 md:p-6" data-testid="studio-learners-loading">
            <StudioSkeleton className="h-12 w-full" />
            <StudioSkeleton className="h-12 w-full" />
            <StudioSkeleton className="h-12 w-full" />
          </div>
        ) : nobody ? (
          <NobodyYet />
        ) : shown.length === 0 ? (
          <StudioEmpty
            icon={searching ? SearchX : Users}
            title={searching ? tCourses("noResults") : t("learners.emptyTab")}
            hint={searching ? t("learners.emptyMatchHint") : undefined}
            action={
              tab !== "all" ? (
                <StudioButton onClick={() => setTab("all")}>
                  {searching ? t("learners.searchAll") : t("learners.showAll")}
                </StudioButton>
              ) : (
                <StudioButton onClick={() => setSearch("")}>{t("common.clearSearch")}</StudioButton>
              )
            }
          />
        ) : (
          <div className={cn("transition-opacity", loading && "opacity-60")}>
            <LearnerRows rows={shown.slice(0, limit)} onOpen={setOpenId} />
            {shown.length > limit && (
              <div className="border-studio-rule flex flex-wrap items-center justify-between gap-3 border-t px-4 py-3 md:px-6">
                <p className="text-studio-muted text-[13px]">
                  {t("learners.shown", { shown: formatNumber(limit, locale), total: formatNumber(shown.length, locale) })}
                </p>
                <StudioButton size="sm" onClick={() => setLimit((n) => n + STEP)}>
                  {t("learners.more")}
                </StudioButton>
              </div>
            )}
          </div>
        )}
      </StudioPanel>

      <LearnerDialog
        row={rows.find((r) => r.id === openId) ?? null}
        onClose={() => setOpenId(null)}
        toggleBlock={async (learner) => {
          const result = await list.toggleBlock(learner);
          // The seats on the plan page moved with it.
          if (result.error === null) refreshStudio();
          return result;
        }}
        onChanged={reread}
        onGive={(learner) => {
          setOpenId(null);
          setAdding({ learner });
        }}
      />

      {adding !== null && (
        <AddLearnerDialog
          learner={adding.learner}
          onClose={() => setAdding(null)}
          onAdded={(status, email) => {
            setAdded({ status, email, given: adding.learner !== null });
            setAdding(null);
            reread();
          }}
        />
      )}
      {importing && <ImportLearnersDialog onClose={() => setImporting(false)} onImported={reread} />}
    </div>
  );
}

/** Active learners against the plan's limit, and what a full plan means for the next one. */
function Seats({ used, limit }: { used: number; limit: number }) {
  const t = useTranslations("studio");
  const tPlan = useTranslations("lms.dashboard.plan");
  const locale = useLocale();
  const { can } = useAuth();
  const sentence = tPlan("usedOf", { used: formatNumber(used, locale), limit: formatNumber(limit, locale) });
  const full = used >= limit;

  return (
    <StudioPanel className="mb-[14px] lg:mb-5" data-testid="studio-learners-seats">
      <div className="grid grid-cols-1 gap-2">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 text-sm">
          <span className="text-studio-ink font-bold">{tPlan("usageLearners")}</span>
          <span className="text-studio-muted">{sentence}</span>
        </div>
        <StudioMeter value={used} max={limit} label={`${tPlan("usageLearners")}: ${sentence}`} />
        {full && (
          <StudioNote
            tone="wait"
            className="mt-2"
            action={
              can("course.read") ? (
                <StudioButton size="sm" href={STUDIO_PLAN_HREF}>
                  {t("plan.open")}
                </StudioButton>
              ) : undefined
            }
          >
            {t("learners.seatsFull")}
          </StudioNote>
        )}
      </div>
    </StudioPanel>
  );
}

function NobodyYet() {
  const tLearners = useTranslations("courses.learners");
  const next = useNextStep();
  return <StudioEmpty icon={Users} title={tLearners("empty")} hint={next?.hint ?? tLearners("emptyHint")} action={next?.action} />;
}

const CELL = "md:px-3 md:first:ps-6 md:last:pe-6";

function LearnerRows({ rows, onOpen }: { rows: CourseLearnerRow[]; onOpen: (id: string) => void }) {
  const t = useTranslations("studio");
  const tLearners = useTranslations("courses.learners");
  const locale = useLocale();
  const day = new Intl.DateTimeFormat(numeralLocale(locale), { dateStyle: "medium" });

  const cells = rows.map((row, i) => ({
    row,
    tone: i % 2 === 1 ? ("warm" as const) : ("blue" as const),
    lastIn: row.last_login_at ? day.format(new Date(row.last_login_at)) : t("learners.neverIn"),
    status: (
      <StudioChip tone={row.status === "ACTIVE" ? "ok" : "bad"}>
        {row.status === "ACTIVE" ? tLearners("active") : tLearners("blocked")}
      </StudioChip>
    ),
    holds: (
      <>
        {t("learners.courses", { count: row.enrollment_count })}
        {row.product_count > 0 && <> · {t("learners.books", { count: row.product_count })}</>}
      </>
    ),
    label: t("learners.open", { name: row.full_name }),
  }));

  return (
    <>
      <StudioList className="px-4 md:hidden" data-testid="studio-learners-cards">
        {cells.map(({ row, tone, lastIn, status, holds, label }) => (
          <StudioListRow
            key={row.id}
            onClick={() => onOpen(row.id)}
            label={label}
            leading={<StudioInitial name={row.full_name} tone={tone} className="self-start" />}
            title={<bdi>{row.full_name}</bdi>}
            meta={
              <span className="grid grid-cols-1 gap-1.5">
                <bdi className="justify-self-start [overflow-wrap:anywhere]">{row.email}</bdi>
                {row.phone && <bdi dir="ltr" className="justify-self-start">{row.phone}</bdi>}
                <span>{holds}</span>
                {!!row.lessons_total && <Progress done={row.lessons_done} total={row.lessons_total} />}
                <span className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                  {status}
                  <span>{lastIn}</span>
                </span>
              </span>
            }
          />
        ))}
      </StudioList>

      <div className="hidden md:block" data-testid="studio-learners-table">
        <StudioTable
          caption={t("nav.lmsLearners")}
          head={
            <>
              <StudioTh className={CELL}>{tLearners("column.name")}</StudioTh>
              <StudioTh className={CELL}>{t("learners.contact")}</StudioTh>
              <StudioTh className={CELL}>{tLearners("column.courses")}</StudioTh>
              <StudioTh className={CELL}>{t("learners.progress")}</StudioTh>
              <StudioTh className={CELL}>{tLearners("column.status")}</StudioTh>
            </>
          }
        >
          {cells.map(({ row, tone, lastIn, status, holds, label }) => (
            <StudioTr key={row.id} onClick={() => onOpen(row.id)}>
              <StudioTd className={CELL}>
                <button
                  type="button"
                  aria-label={label}
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpen(row.id);
                  }}
                  className="studio-focus group flex min-h-10 min-w-[9rem] items-center gap-3 rounded-[6px] text-start"
                >
                  <StudioInitial name={row.full_name} tone={tone} />
                  <span className="group-hover:text-studio-blue-ink min-w-0 font-bold [overflow-wrap:anywhere]">
                    <bdi>{row.full_name}</bdi>
                  </span>
                </button>
              </StudioTd>
              <StudioTd className={CELL}>
                <span className="block min-w-[8rem] [overflow-wrap:anywhere]">
                  <bdi>{row.email}</bdi>
                </span>
                {row.phone && (
                  <bdi dir="ltr" className="text-studio-muted inline-block text-[13px] whitespace-nowrap">
                    {row.phone}
                  </bdi>
                )}
              </StudioTd>
              <StudioTd className={cn(CELL, "whitespace-nowrap")}>{holds}</StudioTd>
              <StudioTd className={cn(CELL, "min-w-[7rem]")}>
                <Progress done={row.lessons_done} total={row.lessons_total} />
              </StudioTd>
              <StudioTd className={CELL}>
                <span className="grid grid-cols-1 gap-1">
                  {status}
                  <span className="text-studio-muted text-[13px] whitespace-nowrap">{lastIn}</span>
                </span>
              </StudioTd>
            </StudioTr>
          ))}
        </StudioTable>
      </div>
    </>
  );
}
