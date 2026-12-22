"use client";

import { Check, Clapperboard, Copy, Download, KeyRound, Lock, Plus, Power, PowerOff, SearchX, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState, type ReactNode } from "react";
import { useAuth } from "@/components/auth-provider";
import { codeState, useAccessCodes, type CodeState } from "@/components/courses/use-access-codes";
import type { AccessCode } from "@/lib/api";
import { formatNumber } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import { cn } from "@/lib/utils";
import { StudioButton, StudioIconButton } from "../button";
import { StudioDialog } from "../dialog";
import { StudioChip, StudioEmpty, StudioMeter, StudioNote, StudioSkeleton, type StudioTone } from "../feedback";
import { StudioList } from "../list";
import { StudioPageHeader, StudioPanel } from "../panel";
import { useStudioData } from "../studio-data";
import { StudioTable, StudioTd, StudioTh, StudioTr } from "../table";
import { StudioSearch, StudioTabs } from "../toolbar";
import { CodeText } from "./code-text";
import { CreateCodesDialog } from "./create-codes-dialog";

type CodeTab = "all" | "valid" | "over";

const TONE: Record<CodeState, StudioTone> = { active: "ok", inactive: "neutral", expired: "bad", used: "neutral" };

/** How many rows are drawn at a time: the server sends every code at once. */
const STEP = 50;

/**
 * The studio's access codes (`/lms/codes`): what each code opens, how much of it is used, until when
 * it works, and copying, switching off or deleting it.
 *
 * A code's state is the one the server would act on: switched off, out of date or used up, in the
 * order it refuses them, so a code shown as valid is one a new learner can use.
 */
export function StudioCodesScreen() {
  const t = useTranslations("studio");
  const tCodes = useTranslations("courses.codes");
  const tCourses = useTranslations("courses");
  const tSales = useTranslations("courses.sales");
  const locale = useLocale();
  const { can } = useAuth();
  const { refresh: refreshStudio } = useStudioData();
  const allowed = can("access_code.manage");

  const [problem, setProblem] = useState(false);
  const list = useAccessCodes({ enabled: allowed, onFailed: () => setProblem(true) });
  const { codes, visible, stats, loading, failed, search, setSearch } = list;
  const [tab, setTab] = useState<CodeTab>("all");
  const [limit, setLimit] = useState(STEP);
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState<AccessCode | null>(null);

  const shown = useMemo(
    () => (tab === "all" ? visible : visible.filter((c) => (codeState(c) === "active") === (tab === "valid"))),
    [visible, tab],
  );

  if (!allowed) return <StudioEmpty icon={Lock} title={t("overview.noAccess")} />;

  const searching = search.trim() !== "";
  const none = codes.length === 0;
  // The courses are known and there is not one: a code has nothing to open yet.
  const noCourses = list.courses !== null && list.courses.length === 0;

  const create = (
    <StudioButton kind="primary" size="lg" icon={Plus} onClick={() => setCreating(true)} data-testid="studio-codes-create">
      {t("codes.create")}
    </StudioButton>
  );

  async function toggle(code: AccessCode) {
    setProblem(false);
    if (await list.toggle(code)) refreshStudio();
  }

  async function confirmDelete() {
    if (deleting === null) return;
    setProblem(false);
    if (await list.remove(deleting)) refreshStudio();
    setDeleting(null);
  }

  return (
    <div data-testid="studio-codes">
      <StudioPageHeader
        title={t("nav.lmsCodes")}
        subtitle={none ? undefined : t("codes.redeemed", { count: stats.redeemed })}
        action={
          none ? undefined : (
            <>
              <StudioButton size="lg" icon={Download} onClick={list.exportCsv}>
                {tCodes("exportCsv")}
              </StudioButton>
              {create}
            </>
          )
        }
      />

      {problem && !failed && (
        <StudioNote tone="bad" className="mb-[14px] lg:mb-5">
          {tCourses("alerts.failed")}
        </StudioNote>
      )}

      <StudioPanel flush aria-busy={loading}>
        {!none && (
          <>
            <StudioTabs<CodeTab>
              label={t("codes.tabs")}
              value={tab}
              onChange={(next) => {
                setTab(next);
                setLimit(STEP);
              }}
              options={[
                { value: "all", label: tSales("tab.all"), count: searching ? undefined : stats.total },
                { value: "valid", label: t("codes.tab.valid"), count: searching ? undefined : stats.valid },
                { value: "over", label: t("codes.tab.over"), count: searching ? undefined : stats.total - stats.valid },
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
                label={t("codes.search")}
                placeholder={t("codes.searchPlaceholder")}
                className="md:max-w-sm"
              />
            </div>
          </>
        )}

        {failed ? (
          <div className="p-4 md:p-6">
            <StudioNote
              tone="bad"
              data-testid="studio-codes-failed"
              action={
                <StudioButton
                  size="sm"
                  onClick={() => {
                    setProblem(false);
                    list.refresh();
                  }}
                >
                  {t("overview.sales.retry")}
                </StudioButton>
              }
            >
              {t("codes.failed")}
            </StudioNote>
          </div>
        ) : none && loading ? (
          <div className="grid grid-cols-1 gap-3 p-4 md:p-6" data-testid="studio-codes-loading">
            <StudioSkeleton className="h-12 w-full" />
            <StudioSkeleton className="h-12 w-full" />
            <StudioSkeleton className="h-12 w-full" />
          </div>
        ) : none && noCourses ? (
          <StudioEmpty
            icon={KeyRound}
            title={t("codes.empty")}
            hint={t("codes.emptyNoCourses")}
            action={
              can("course.read") ? (
                <StudioButton kind="primary" icon={Clapperboard} href="/lms/courses">
                  {t("next.publishAction")}
                </StudioButton>
              ) : undefined
            }
          />
        ) : none ? (
          <StudioEmpty icon={KeyRound} title={t("codes.empty")} hint={t("codes.emptyHint")} action={create} />
        ) : shown.length === 0 ? (
          <StudioEmpty
            icon={searching ? SearchX : KeyRound}
            title={searching ? tCourses("noResults") : t("codes.emptyTab")}
            hint={searching ? t("codes.emptyMatchHint") : undefined}
            action={
              tab !== "all" ? (
                <StudioButton onClick={() => setTab("all")}>{searching ? t("codes.searchAll") : t("codes.showAll")}</StudioButton>
              ) : (
                <StudioButton onClick={() => setSearch("")}>{t("common.clearSearch")}</StudioButton>
              )
            }
          />
        ) : (
          <div className={cn("transition-opacity", loading && "opacity-60")}>
            <CodeRows
              codes={shown.slice(0, limit)}
              busy={list.busy !== null}
              copied={list.copied}
              onCopy={list.copy}
              onToggle={(code) => void toggle(code)}
              onDelete={setDeleting}
            />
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

      {creating && (
        <CreateCodesDialog
          courses={list.courses}
          onClose={() => setCreating(false)}
          onIssued={() => {
            list.refresh();
            refreshStudio();
          }}
        />
      )}

      <StudioDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        size="sm"
        title={t("codes.confirmDelete")}
        footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <StudioButton kind="quiet" disabled={list.busy !== null} onClick={() => setDeleting(null)}>
              {tCourses("form.cancel")}
            </StudioButton>
            <StudioButton
              kind="danger"
              icon={Trash2}
              disabled={list.busy !== null}
              onClick={() => void confirmDelete()}
              data-testid="studio-codes-confirm-delete"
            >
              {tCourses("delete")}
            </StudioButton>
          </div>
        }
      >
        {deleting !== null && (
          <div className="text-studio-ink grid grid-cols-1 gap-2 text-sm leading-[1.8]">
            <CodeText code={deleting.code} />
            <p>
              {t("codes.deleteBody")} {deleting.redemptions_count > 0 && t("codes.deleteUsed")}
            </p>
          </div>
        )}
      </StudioDialog>
    </div>
  );
}

/* ─── The rows ────────────────────────────────────────────────────────────────────────────── */

const CELL = "md:px-3 md:first:ps-6 md:last:pe-6";

function CodeRows({
  codes,
  busy,
  copied,
  onCopy,
  onToggle,
  onDelete,
}: {
  codes: AccessCode[];
  busy: boolean;
  copied: string | null;
  onCopy: (code: string) => void;
  onToggle: (code: AccessCode) => void;
  onDelete: (code: AccessCode) => void;
}) {
  const t = useTranslations("studio");
  const tCodes = useTranslations("courses.codes");
  const locale = useLocale();
  const { session } = useAuth();
  // With the time: a code issued before days were read as last days stops at the start of one.
  const moment = new Intl.DateTimeFormat(numeralLocale(locale), {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: session?.academy?.timezone,
  });

  const cells = codes.map((code) => {
    const state = codeState(code);
    const done = copied === code.code;
    return {
      code,
      name: (
        <button
          type="button"
          onClick={() => onCopy(code.code)}
          aria-label={t("codes.copy", { code: code.code })}
          title={t("codes.copy", { code: code.code })}
          className="studio-focus studio-press group -mx-2 inline-flex min-h-10 items-center gap-2 rounded-[8px] px-2"
        >
          <CodeText code={code.code} className="group-hover:text-studio-blue-ink" />
          {done ? (
            <Check className="text-studio-ok size-[18px] shrink-0" aria-hidden />
          ) : (
            <Copy className="text-studio-subtle group-hover:text-studio-blue size-[18px] shrink-0" aria-hidden strokeWidth={1.85} />
          )}
          <span aria-live="polite" className={done ? "text-studio-ok text-xs font-bold" : "sr-only"}>
            {done ? t("codes.copied") : ""}
          </span>
        </button>
      ),
      courses: <bdi>{code.course_titles.length > 0 ? code.course_titles.join(" · ") : "—"}</bdi>,
      uses: <Uses used={code.redemptions_count} max={code.max_redemptions} />,
      until: code.expires_at === null ? t("codes.noExpiry") : moment.format(new Date(code.expires_at)),
      state: <StudioChip tone={TONE[state]}>{t(`codes.state.${state}`)}</StudioChip>,
      actions: (
        <>
          <StudioButton
            size="sm"
            icon={code.is_active ? PowerOff : Power}
            disabled={busy}
            onClick={() => onToggle(code)}
            aria-label={t(code.is_active ? "codes.switchOffCode" : "codes.switchOnCode", { code: code.code })}
          >
            {t(code.is_active ? "codes.switchOff" : "codes.switchOn")}
          </StudioButton>
          <StudioIconButton
            icon={Trash2}
            label={t("codes.deleteCode", { code: code.code })}
            disabled={busy}
            onClick={() => onDelete(code)}
            className="hover:text-studio-bad"
          />
        </>
      ),
    };
  });

  return (
    <>
      <StudioList className="px-4 md:hidden" data-testid="studio-codes-cards">
        {cells.map(({ code, name, courses, uses, until, state, actions }) => (
          <li key={code.id} className="grid grid-cols-1 gap-2 py-3.5">
            <div className="flex flex-wrap items-center justify-between gap-x-3">
              {name}
              {state}
            </div>
            <p className="text-studio-ink text-sm leading-[1.6] [overflow-wrap:anywhere]">{courses}</p>
            {code.label && <p className="text-studio-muted text-[13px] [overflow-wrap:anywhere]">{code.label}</p>}
            <dl className="grid grid-cols-1 gap-1.5 text-[13px] min-[400px]:grid-cols-2">
              <Fact label={tCodes("column.uses")}>{uses}</Fact>
              <Fact label={t("codes.until")}>{until}</Fact>
            </dl>
            <div className="flex items-center justify-between gap-2">{actions}</div>
          </li>
        ))}
      </StudioList>

      <div className="hidden md:block" data-testid="studio-codes-table">
        <StudioTable
          caption={t("nav.lmsCodes")}
          head={
            <>
              <StudioTh className={CELL}>{t("codes.code")}</StudioTh>
              <StudioTh className={CELL}>{tCodes("column.courses")}</StudioTh>
              <StudioTh className={CELL}>{tCodes("column.uses")}</StudioTh>
              <StudioTh className={CELL}>{tCodes("column.status")}</StudioTh>
              <StudioTh className={CELL}>
                <span className="sr-only">{t("codes.actions")}</span>
              </StudioTh>
            </>
          }
        >
          {cells.map(({ code, name, courses, uses, until, state, actions }) => (
            <StudioTr key={code.id}>
              <StudioTd className={CELL}>
                {name}
                {code.label && (
                  <span className="text-studio-muted block max-w-[14rem] text-[13px] [overflow-wrap:anywhere]">{code.label}</span>
                )}
              </StudioTd>
              <StudioTd className={CELL}>
                <span className="block min-w-[7rem] [overflow-wrap:anywhere]">{courses}</span>
              </StudioTd>
              <StudioTd className={cn(CELL, "min-w-[6rem]")}>{uses}</StudioTd>
              <StudioTd className={CELL}>
                <span className="grid grid-cols-1 gap-1">
                  {state}
                  <span className="text-studio-muted text-[13px]">
                    {code.expires_at !== null && `${t("codes.until")} `}
                    <span className="whitespace-nowrap">{until}</span>
                  </span>
                </span>
              </StudioTd>
              <StudioTd className={CELL}>
                <span className="flex items-center justify-end gap-1.5">{actions}</span>
              </StudioTd>
            </StudioTr>
          ))}
        </StudioTable>
      </div>
    </>
  );
}

/** Learners who used the code, against how many may. */
function Uses({ used, max }: { used: number; max: number | null }) {
  const t = useTranslations("studio.codes");
  const tPlan = useTranslations("lms.dashboard.plan");
  const tCodes = useTranslations("courses.codes");
  const locale = useLocale();
  if (max === null) return <span className="whitespace-nowrap">{t("openUses", { used: formatNumber(used, locale) })}</span>;

  const sentence = tPlan("usedOf", { used: formatNumber(used, locale), limit: formatNumber(max, locale) });
  return (
    <span className="grid grid-cols-1 gap-1.5">
      <span className="whitespace-nowrap">{sentence}</span>
      {/* One learner, one code: "0 of 1" says all there is to say. */}
      {max > 1 && <StudioMeter goal value={used} max={max} label={`${tCodes("column.uses")}: ${sentence}`} />}
    </span>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-studio-muted">{label}</dt>
      <dd className="text-studio-ink font-bold [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}
