"use client";

import { Check, Copy, Lock, Pencil, Plus, Power, PowerOff, TicketPercent, Trash2 } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { useAuth } from "@/components/auth-provider";
import { useCopyText } from "@/components/courses/use-access-codes";
import { useCoupons } from "@/components/courses/use-coupons";
import type { Coupon, CouponState } from "@/lib/api";
import { formatMoney, formatNumber } from "@/lib/money";
import { numeralLocale } from "@/lib/numerals";
import { cn } from "@/lib/utils";
import { StudioButton } from "../button";
import { CodeText } from "../codes/code-text";
import { StudioDialog } from "../dialog";
import { StudioChip, StudioEmpty, StudioMeter, StudioNote, type StudioTone } from "../feedback";
import { StudioList } from "../list";
import { STUDIO_CELL, StudioFact, StudioListFailed, StudioListLoading, StudioNoMatch } from "../list-states";
import { StudioMenu } from "../menu";
import { StudioPageHeader, StudioPanel } from "../panel";
import { StudioTable, StudioTd, StudioTh, StudioTr } from "../table";
import { StudioSearch, StudioTabs } from "../toolbar";
import { CouponDialog } from "./coupon-dialog";

type CouponTab = "all" | "valid" | "over";

const TONE: Record<CouponState, StudioTone> = { active: "ok", inactive: "neutral", expired: "bad", used: "neutral" };

/**
 * The studio's coupons (`/lms/coupons`): what each one takes off, on which course, how often it was
 * used and until when it works. Whether it works is the server's word (`state`), so a coupon shown
 * as valid is one the checkout accepts.
 */
export function StudioCouponsScreen() {
  const t = useTranslations("studio.coupons");
  const tStudio = useTranslations("studio");
  const tCourses = useTranslations("courses");
  const { can } = useAuth();
  const allowed = can("course_coupon.manage");
  const list = useCoupons({ enabled: allowed });
  const { coupons, visible, loading, failed, search, setSearch } = list;
  const [tab, setTab] = useState<CouponTab>("all");
  /** The window: a new coupon, or the one being changed. */
  const [editing, setEditing] = useState<Coupon | "new" | null>(null);
  const [deleting, setDeleting] = useState<Coupon | null>(null);

  const shown = useMemo(
    () => (tab === "all" ? visible : visible.filter((c) => (c.state === "active") === (tab === "valid"))),
    [visible, tab],
  );

  if (!allowed) return <StudioEmpty icon={Lock} title={tStudio("overview.noAccess")} />;

  const none = coupons.length === 0;
  const searching = search.trim() !== "";
  const valid = coupons.filter((c) => c.state === "active").length;
  const count = (n: number) => (searching ? undefined : n);
  const create = (
    <StudioButton kind="primary" size="lg" icon={Plus} onClick={() => setEditing("new")} data-testid="studio-coupons-create">
      {t("create")}
    </StudioButton>
  );

  return (
    <div data-testid="studio-coupons">
      <StudioPageHeader title={tStudio("nav.lmsCoupons")} subtitle={t("subtitle")} action={none ? undefined : create} />

      {list.problem !== null && (
        <StudioNote tone="bad" className="mb-[14px] lg:mb-5">
          {list.problem}
        </StudioNote>
      )}

      <StudioPanel flush aria-busy={loading}>
        {!none && (
          <>
            <StudioTabs<CouponTab>
              label={t("tabs")}
              value={tab}
              onChange={setTab}
              options={[
                { value: "all", label: tCourses("sales.tab.all"), count: count(coupons.length) },
                { value: "valid", label: t("tab.valid"), count: count(valid) },
                { value: "over", label: t("tab.over"), count: count(coupons.length - valid) },
              ]}
              className="pt-1"
            />
            <div className="border-studio-rule border-b px-4 py-3.5 md:px-6">
              <StudioSearch
                value={search}
                onChange={setSearch}
                label={t("search")}
                placeholder={t("searchPlaceholder")}
                className="md:max-w-sm"
              />
            </div>
          </>
        )}

        {failed ? (
          <StudioListFailed onRetry={list.refresh} data-testid="studio-coupons-failed">
            {t("failed")}
          </StudioListFailed>
        ) : none && loading ? (
          <StudioListLoading data-testid="studio-coupons-loading" />
        ) : none ? (
          <StudioEmpty icon={TicketPercent} title={t("empty")} hint={t("emptyHint")} action={create} />
        ) : shown.length === 0 ? (
          <StudioNoMatch
            icon={TicketPercent}
            searching={searching}
            emptyTab={t("emptyTab")}
            onShowAll={() => {
              setSearch("");
              setTab("all");
            }}
          />
        ) : (
          <div className={cn("transition-opacity", loading && "opacity-60")}>
            <CouponRows
              coupons={shown}
              currency={list.currency}
              busy={list.busy}
              onEdit={setEditing}
              onToggle={(coupon) => void list.toggle(coupon)}
              onDelete={setDeleting}
            />
          </div>
        )}
      </StudioPanel>

      {editing !== null && (
        <CouponDialog
          coupon={editing === "new" ? null : editing}
          courses={list.courses}
          currency={list.currency}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            list.refresh();
          }}
        />
      )}

      <StudioDialog
        open={deleting !== null}
        onClose={() => setDeleting(null)}
        size="sm"
        title={t("confirmDelete")}
        footer={
          <div className="flex w-full flex-wrap items-center justify-end gap-2">
            <StudioButton kind="quiet" disabled={list.busy} onClick={() => setDeleting(null)}>
              {tCourses("form.cancel")}
            </StudioButton>
            <StudioButton
              kind="danger"
              icon={Trash2}
              disabled={list.busy}
              onClick={() => {
                if (deleting !== null) void list.remove(deleting).then(() => setDeleting(null));
              }}
              data-testid="studio-coupons-confirm-delete"
            >
              {tCourses("delete")}
            </StudioButton>
          </div>
        }
      >
        {deleting !== null && (
          <div className="text-studio-ink grid grid-cols-1 gap-2 text-sm leading-[1.8]">
            <CodeText code={deleting.code} />
            <p>{t("deleteBody")}</p>
          </div>
        )}
      </StudioDialog>
    </div>
  );
}

/* ─── The rows ────────────────────────────────────────────────────────────────────────────── */

function CouponRows({
  coupons,
  currency,
  busy,
  onEdit,
  onToggle,
  onDelete,
}: {
  coupons: Coupon[];
  currency: string;
  busy: boolean;
  onEdit: (coupon: Coupon) => void;
  onToggle: (coupon: Coupon) => void;
  onDelete: (coupon: Coupon) => void;
}) {
  const t = useTranslations("studio.coupons");
  const tStudio = useTranslations("studio");
  const locale = useLocale();
  const { session } = useAuth();
  const { copied, copy } = useCopyText();
  const day = new Intl.DateTimeFormat(numeralLocale(locale), { dateStyle: "medium", timeZone: session?.academy?.timezone });

  const cells = coupons.map((coupon) => ({
    coupon,
    name: (
      <button
        type="button"
        onClick={() => copy(coupon.code)}
        aria-label={t("copy", { code: coupon.code })}
        title={t("copy", { code: coupon.code })}
        className="studio-focus studio-press group -mx-2 inline-flex min-h-10 items-center gap-2 rounded-[8px] px-2"
      >
        <CodeText code={coupon.code} className="group-hover:text-studio-blue-ink" />
        {copied === coupon.code ? (
          <Check className="text-studio-ok size-[18px] shrink-0" aria-hidden />
        ) : (
          <Copy className="text-studio-subtle group-hover:text-studio-blue size-[18px] shrink-0" aria-hidden strokeWidth={1.85} />
        )}
        <span aria-live="polite" className={copied === coupon.code ? "text-studio-ok text-xs font-bold" : "sr-only"}>
          {copied === coupon.code ? tStudio("codes.copied") : ""}
        </span>
      </button>
    ),
    off: (
      <bdi className="font-bold whitespace-nowrap">
        {coupon.kind === "PERCENT"
          ? `${formatNumber(coupon.value, locale)}%`
          : formatMoney({ amount: coupon.value, currency }, locale, { trimZeroDecimals: true })}
      </bdi>
    ),
    course: <bdi>{coupon.course_id === null ? t("allCourses") : (coupon.course_title ?? "—")}</bdi>,
    uses: <Uses used={coupon.uses} max={coupon.max_uses} />,
    until: coupon.ends_at === null ? t("noEnd") : day.format(new Date(coupon.ends_at)),
    state: <StudioChip tone={TONE[coupon.state]}>{t(`state.${coupon.state}`)}</StudioChip>,
    menu: (
      <StudioMenu
        label={t("options", { code: coupon.code })}
        groups={[
          [
            { icon: Pencil, label: t("edit"), onClick: () => onEdit(coupon), disabled: busy },
            {
              icon: coupon.is_active ? PowerOff : Power,
              label: t(coupon.is_active ? "switchOff" : "switchOn"),
              onClick: () => onToggle(coupon),
              disabled: busy,
            },
          ],
          [{ icon: Trash2, label: t("delete"), onClick: () => onDelete(coupon), disabled: busy, destructive: true }],
        ]}
      />
    ),
  }));

  return (
    <>
      <StudioList className="px-4 md:hidden" data-testid="studio-coupons-cards">
        {cells.map(({ coupon, name, off, course, uses, until, state, menu }) => (
          <li key={coupon.id} className="grid grid-cols-1 gap-2 py-3.5">
            <div className="flex items-center justify-between gap-x-3">
              <div className="flex min-w-0 flex-wrap items-center gap-x-3">
                {name}
                {state}
              </div>
              {menu}
            </div>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
              <StudioFact label={t("column.off")}>{off}</StudioFact>
              <StudioFact label={t("column.course")}>{course}</StudioFact>
              <StudioFact label={t("column.uses")}>{uses}</StudioFact>
              <StudioFact label={t("until")}>{until}</StudioFact>
            </dl>
          </li>
        ))}
      </StudioList>

      <div className="hidden md:block" data-testid="studio-coupons-table">
        <StudioTable
          caption={tStudio("nav.lmsCoupons")}
          head={
            <>
              <StudioTh className={STUDIO_CELL}>{t("column.code")}</StudioTh>
              <StudioTh className={STUDIO_CELL}>{t("column.off")}</StudioTh>
              <StudioTh className={STUDIO_CELL}>{t("column.course")}</StudioTh>
              <StudioTh className={STUDIO_CELL}>{t("column.uses")}</StudioTh>
              <StudioTh className={STUDIO_CELL}>{t("column.state")}</StudioTh>
              <StudioTh className={STUDIO_CELL}>
                <span className="sr-only">{t("column.actions")}</span>
              </StudioTh>
            </>
          }
        >
          {cells.map(({ coupon, name, off, course, uses, until, state, menu }) => (
            <StudioTr key={coupon.id}>
              <StudioTd className={STUDIO_CELL}>{name}</StudioTd>
              <StudioTd className={STUDIO_CELL}>{off}</StudioTd>
              <StudioTd className={STUDIO_CELL}>
                <span className="block min-w-[7rem] [overflow-wrap:anywhere]">{course}</span>
              </StudioTd>
              <StudioTd className={cn(STUDIO_CELL, "min-w-[6rem]")}>{uses}</StudioTd>
              <StudioTd className={STUDIO_CELL}>
                <span className="grid grid-cols-1 gap-1">
                  {state}
                  <span className="text-studio-muted text-[13px]">
                    {coupon.ends_at !== null && `${t("until")} `}
                    <span className="whitespace-nowrap">{until}</span>
                  </span>
                </span>
              </StudioTd>
              <StudioTd className={STUDIO_CELL}>
                <span className="flex justify-end">{menu}</span>
              </StudioTd>
            </StudioTr>
          ))}
        </StudioTable>
      </div>
    </>
  );
}

/** Orders that used the coupon, against how many may. */
function Uses({ used, max }: { used: number; max: number | null }) {
  const t = useTranslations("studio.coupons");
  const locale = useLocale();
  if (max === null) return <span className="whitespace-nowrap">{t("openUses", { used: formatNumber(used, locale) })}</span>;
  const sentence = t("usedOf", { used: formatNumber(used, locale), limit: formatNumber(max, locale) });
  return (
    <span className="grid grid-cols-1 gap-1.5">
      <span className="whitespace-nowrap">{sentence}</span>
      <StudioMeter goal value={used} max={max} label={`${t("column.uses")}: ${sentence}`} />
    </span>
  );
}
