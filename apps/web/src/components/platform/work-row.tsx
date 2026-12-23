"use client";

import {
  CalendarClock,
  ChevronLeft,
  Clapperboard,
  ClipboardCheck,
  HardDrive,
  Headphones,
  MessageCircle,
  MonitorPlay,
  MoreHorizontal,
  Phone,
  ReceiptText,
  Server,
  UserRound,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { useCallback } from "react";
import { formatNumber } from "@/lib/money";
import { dayText, moneyText } from "./format";
import { PfBadge, PfTag } from "./parts";
import { useTeam } from "./use-team";
import type { WorkItem, WorkKind } from "./work";

const ICON: Record<WorkKind, LucideIcon> = {
  system: Server,
  lessons_stopped: CalendarClock,
  whatsapp_disconnected: MessageCircle,
  whatsapp_failing: MessageCircle,
  storage_full: HardDrive,
  ticket: Headphones,
  trial_ended: CalendarClock,
  overdue_lessons: CalendarClock,
  dues_late: Wallet,
  proof: ReceiptText,
  booking: MonitorPlay,
  trial_ending: CalendarClock,
  renewal: CalendarClock,
  due_soon: Wallet,
  lms_period_ended: CalendarClock,
  lead: Phone,
  task: ClipboardCheck,
  media_failed: Clapperboard,
  storage_near: HardDrive,
  never_signed_in: UserRound,
  inactive: UserRound,
};

/** The words of a task: what it is, whose it is, and what pressing it does. */
export function useWorkText() {
  const t = useTranslations("platform.work");
  const tTask = useTranslations("adminHealth.task");
  const locale = useLocale();
  const team = useTeam();

  return useCallback(
    (item: WorkItem): { title: string; sub: string; action: string } => {
      const count = item.count ?? 0;
      const n = formatNumber(count, locale);
      const amount = item.money ? moneyText(item.money, locale) : "";

      const title = (): string => {
        if (item.kind === "ticket" || item.kind === "task") return item.title ?? "";
        if (item.kind === "proof") return amount === "" ? t("title.proofNoAmount") : t("title.proof", { amount });
        if (item.kind === "booking") {
          const time = new Intl.DateTimeFormat(locale === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
            hour: "numeric",
            minute: "2-digit",
            hour12: true,
            timeZone: "Africa/Cairo",
          }).format(new Date((item.at ?? 0) * 1000));
          return t("title.booking", { time });
        }
        if (item.kind === "system" && item.problem) {
          const { code, params } = item.problem;
          const task = String(params.task ?? "");
          return t(`system.${code}`, {
            task: tTask.has(task) ? tTask(task) : task,
            count: Number(params.count ?? 0),
            n: formatNumber(Number(params.count ?? 0), locale),
          });
        }
        return t(`title.${item.kind}`, { count, n, amount });
      };

      const more: string[] = [];
      if (item.kind === "dues_late") more.push(t("late", { count, n }));
      if (item.kind === "renewal" || item.kind === "due_soon") more.push(t("inDays", { count, n }), amount);
      if (item.kind === "trial_ending") more.push(t("inDays", { count, n }));

      return {
        title: title(),
        sub: [item.name ?? (item.kind === "task" ? "" : t("systemName")), t(`dept.${item.dept}`), ...more, team.on ? team.nameOf(item.memberId) : ""]
          .filter((s) => s !== "")
          .join(" · "),
        action: t(`action.${item.kind}`),
      };
    },
    [t, tTask, locale, team],
  );
}

/** One task, as the design draws it: what, whose, how pressing, what to do, and the menu for the rest. */
export function WorkRow({
  item,
  onAct,
  onManage,
}: {
  item: WorkItem;
  /** Opens what is dealt with here (a payment proof, money received); anything else is a link. */
  onAct: (item: WorkItem) => void;
  onManage?: (item: WorkItem) => void;
}) {
  const t = useTranslations("platform");
  const locale = useLocale();
  const text = useWorkText()(item);
  const later = item.until !== null;
  const badge = <PfBadge icon={ICON[item.kind]} tone={later ? "gray" : item.urgent ? "red" : item.dept === "accounts" ? "green" : "blue"} />;
  const info = (
    <>
      {badge}
      <div>
        <b>{text.title}</b>
        <small>{text.sub}</small>
        {item.until !== null && (
          <small>{[t("work.putOffTo", { day: dayText(item.until, locale, { day: "numeric", month: "short" }) }), item.why].filter(Boolean).join(" · ")}</small>
        )}
      </div>
    </>
  );
  const act = (
    <>
      {text.action}
      <ChevronLeft size={14} className="pf-flip" aria-hidden />
    </>
  );

  return (
    <div className="pf-row" data-work={item.kind} data-work-id={item.id} data-urgent={item.urgent}>
      {item.href === null ? (
        <button type="button" className="pf-row-info" onClick={() => onAct(item)}>
          {info}
        </button>
      ) : (
        <Link href={item.href} className="pf-row-info" onClick={() => onAct(item)}>
          {info}
        </Link>
      )}
      <PfTag tone={later ? "gray" : item.urgent ? "red" : "orange"}>{t(later ? "work.putOff" : item.urgent ? "work.urgent" : "work.today")}</PfTag>
      {item.href === null ? (
        <button type="button" className="pf-row-act" onClick={() => onAct(item)}>
          {act}
        </button>
      ) : (
        <Link href={item.href} className="pf-row-act" onClick={() => onAct(item)}>
          {act}
        </Link>
      )}
      {onManage && (
        <button
          type="button"
          className="pf-ico"
          aria-label={t("work.manage", { title: text.title })}
          title={t("work.manageShort")}
          onClick={() => onManage(item)}
        >
          <MoreHorizontal size={20} aria-hidden />
        </button>
      )}
    </div>
  );
}

