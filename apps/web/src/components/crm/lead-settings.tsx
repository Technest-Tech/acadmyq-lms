"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import type { SalesWorkspace } from "@/lib/api";
import { DelaySettings } from "./delay-settings";
import { InboxSettings } from "./inbox-settings";
import css from "./leads.module.css";
import { TeamSettings } from "./team-settings";

/** The manager's settings for the desk: its sections and reminders, how long to wait, its WhatsApp lines. */
export function LeadSettings({ workspace, inbox, onSaved }: { workspace: SalesWorkspace; inbox: boolean; onSaved: (message: string) => void }) {
  const t = useTranslations("crm");
  const [tab, setTab] = useState<"team" | "timing" | "lines">("team");
  return (
    <div className={css.sheet}>
      <div className={css.settingsTabs}>
        {(["team", "timing", ...(inbox ? (["lines"] as const) : [])] as const).map((id) => (
          <button key={id} type="button" className={css.chip} aria-pressed={tab === id} onClick={() => setTab(id)}>
            {t(id === "lines" ? "inbox.tab" : `work.settingsTabs.${id}`)}
          </button>
        ))}
      </div>
      {/* It stays open after a save: "send now", or the next number to link, is the next thing to press. */}
      {tab === "team" && <TeamSettings workspace={workspace} onSaved={() => onSaved(t("work.reminders.saved"))} />}
      {tab === "timing" && <DelaySettings initial={workspace.delays} onSaved={() => onSaved(t("work.configured"))} />}
      {tab === "lines" && <InboxSettings workspace={workspace} onSaved={onSaved} />}
    </div>
  );
}
