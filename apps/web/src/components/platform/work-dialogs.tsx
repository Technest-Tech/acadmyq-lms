"use client";

import { useTranslations } from "next-intl";
import { addTask, finishTask, markWork } from "@/lib/company-api";
import { PfFormDialog, type PfField } from "./form-dialog";
import { deskToday, usePlatformData } from "./platform-data";
import type { ClientDirectoryEntry } from "./types";
import { useTeam } from "./use-team";
import type { WorkItem } from "./work";

export function nextDay(day: string, days = 1): string {
  const at = new Date(`${day}T12:00:00Z`);
  at.setUTCDate(at.getUTCDate() + days);
  return at.toISOString().slice(0, 10);
}

/** A task of one's own; with clients, the same task about each of them. It joins the list on its day. */
export function NewTaskDialog({ clients, onClose, onAdded }: { clients?: readonly ClientDirectoryEntry[]; onClose: () => void; onAdded?: () => void }) {
  const t = useTranslations("platform.task");
  const { now, scope, keepCompany } = usePlatformData();
  const team = useTeam();
  const today = deskToday(now);
  const goals = ["collect", "renew", "call"] as const;

  const fields: PfField[] = [
    clients
      ? { name: "title", label: t("goal"), type: "select", options: goals.map((goal) => ({ value: t(`goals.${goal}`), label: t(`goals.${goal}`) })), value: t("goals.collect") }
      : { name: "title", label: t("title") },
    ...(team.on ? [{ name: "member", label: t("person"), type: "select", options: team.options, optional: true } satisfies PfField] : []),
    { name: "due", label: t("day"), type: "date", value: today },
  ];

  return (
    <PfFormDialog
      title={t(clients ? "bulk" : "new")}
      explain={clients?.map((client) => client.name).join(t("comma"))}
      fields={fields}
      submit={t(clients ? "addMany" : "add")}
      onClose={onClose}
      onSubmit={async ({ title = "", member, due = today }) => {
        keepCompany(
          await addTask({
            title,
            scope: scope === "all" ? null : scope,
            due_on: due,
            member_id: member || null,
            ...(clients ? { client_ids: clients.map((client) => client.id) } : {}),
          }),
        );
        onAdded?.();
      }}
      data-testid="new-task"
    />
  );
}

export function PostponeDialog({ item, title, onClose }: { item: WorkItem; title: string; onClose: () => void }) {
  const t = useTranslations("platform.task");
  const { now, keepCompany } = usePlatformData();
  const tomorrow = nextDay(deskToday(now));
  return (
    <PfFormDialog
      title={t("postpone")}
      explain={title}
      fields={[
        { name: "until", label: t("until"), type: "date", value: tomorrow },
        { name: "why", label: t("why"), type: "area", maxLength: 300 },
      ]}
      submit={t("save")}
      onClose={onClose}
      onSubmit={async ({ until = "", why }) => {
        if (until < tomorrow) throw new Error(t("afterToday"));
        keepCompany(await markWork({ item: item.id, put_off_to: until, reason: why }));
      }}
      data-testid="postpone"
    />
  );
}

export function AssignDialog({ item, title, onClose }: { item: WorkItem; title: string; onClose: () => void }) {
  const t = useTranslations("platform.task");
  const { keepCompany } = usePlatformData();
  const team = useTeam();
  return (
    <PfFormDialog
      title={t("assign")}
      explain={title}
      fields={[{ name: "member", label: t("person"), type: "select", options: team.options, value: item.memberId ?? "", optional: true }]}
      submit={t("save")}
      onClose={onClose}
      onSubmit={async ({ member }) => keepCompany(await markWork({ item: item.id, member_id: member || null }))}
      data-testid="assign"
    />
  );
}

export function FinishDialog({ item, onClose }: { item: WorkItem; onClose: () => void }) {
  const t = useTranslations("platform.task");
  const { keepCompany } = usePlatformData();
  return (
    <PfFormDialog
      title={t("finish")}
      explain={item.title}
      submit={t("finishDo")}
      onClose={onClose}
      onSubmit={async () => keepCompany(await finishTask(item.id.slice("task:".length), true))}
      data-testid="finish-task"
    />
  );
}
