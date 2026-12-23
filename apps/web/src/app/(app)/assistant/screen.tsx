"use client";

import { useTranslations } from "next-intl";
import { AssistantPage } from "@/components/assistant/assistant-page";
import { useAuth } from "@/components/auth-provider";

/**
 * Client gate for the assistant: the person holds `assistant.use` AND the academy has the opt-in
 * `ai.assistant` switched on. A Super Admin outside any academy has no data to ask about.
 */
export function AssistantScreen() {
  const t = useTranslations("assistant");
  const { can, session } = useAuth();

  if (!can("assistant.use")) {
    return <p className="text-muted-foreground p-6 text-sm">{t("noPermission")}</p>;
  }
  if (!(session?.capabilities?.includes("ai.assistant") ?? false)) {
    return <p className="text-muted-foreground p-6 text-sm">{t("notEnabled")}</p>;
  }

  return <AssistantPage />;
}
