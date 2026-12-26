"use client";

import { useTranslations } from "next-intl";
import { useAuth } from "@/components/auth-provider";
import { TasksPage } from "@/components/tasks/tasks-page";

/** Client gate for the follow-up list (task.manage). */
export function TasksScreen() {
  const t = useTranslations("tasks");
  const { can } = useAuth();

  if (!can("task.manage")) {
    return <p className="text-muted-foreground text-sm">{t("noPermission")}</p>;
  }

  return <TasksPage />;
}
