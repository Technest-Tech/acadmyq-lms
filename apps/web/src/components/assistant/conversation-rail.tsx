"use client";

import { Loader2, Search, SquarePen, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { academyDay, academyToday } from "@/lib/academy-clock";
import type { AssistantConversation, AssistantStanding } from "@/lib/assistant-api";
import { cn } from "@/lib/utils";

const GROUPS = ["today", "yesterday", "week", "older"] as const;
type Group = (typeof GROUPS)[number];

/** Days are the academy's, like every other date in the panel. */
function groupOf(iso: string): Group {
  const days = Math.round((Date.parse(academyToday()) - Date.parse(academyDay(iso))) / 86_400_000);
  return days <= 0 ? "today" : days === 1 ? "yesterday" : days < 7 ? "week" : "older";
}

/** Fewer conversations than this are quicker to read than to search. */
const SEARCH_FROM = 8;

/**
 * The person's conversations, newest first, and how much of the month is used. A column of its own on a wide
 * screen; a drawer over the chat on a phone or a tablet.
 */
export function ConversationRail({
  open,
  onClose,
  conversations,
  loaded,
  currentId,
  openingId,
  busy,
  standing,
  onNew,
  onPick,
}: {
  open: boolean;
  onClose: () => void;
  conversations: readonly AssistantConversation[];
  loaded: boolean;
  currentId: string | null;
  openingId: string | null;
  busy: boolean;
  standing: AssistantStanding | null;
  onNew: () => void;
  onPick: (id: string) => void;
}) {
  const t = useTranslations("assistant");
  const [search, setSearch] = useState("");

  const groups = useMemo(() => {
    const words = search.trim().toLowerCase();
    const found = conversations.filter((c) => c.title.toLowerCase().includes(words));
    return GROUPS.map((key) => ({ key, rows: found.filter((c) => groupOf(c.last_at) === key) })).filter((g) => g.rows.length > 0);
  }, [conversations, search]);

  const percent = standing?.used_percent ?? 0;

  return (
    <>
      {open && <div className="fixed inset-0 z-40 bg-black/45 xl:hidden" onClick={onClose} aria-hidden data-testid="assistant-backdrop" />}
      <aside
        aria-label={t("past")}
        className={cn(
          "bg-card border-border flex min-h-0 flex-col border-e",
          "max-xl:fixed max-xl:inset-y-0 max-xl:start-0 max-xl:z-50 max-xl:w-[min(20rem,86vw)] max-xl:shadow-xl",
          "xl:w-72 xl:shrink-0",
          !open && "max-xl:hidden",
        )}
        data-testid="assistant-rail"
      >
        <div className="flex items-center gap-2 p-3">
          <Button variant="outline" className="flex-1 justify-start" onClick={onNew} disabled={busy} data-testid="assistant-new">
            <SquarePen aria-hidden />
            {t("newChat")}
          </Button>
          <Button variant="ghost" size="icon" className="xl:hidden" onClick={onClose} aria-label={t("closeHistory")}>
            <X aria-hidden />
          </Button>
        </div>

        {conversations.length >= SEARCH_FROM && (
          <label className="border-input focus-within:ring-ring/50 mx-3 mb-2 flex items-center gap-2 rounded-lg border px-2.5 focus-within:ring-2">
            <Search className="text-muted-foreground size-4 shrink-0" aria-hidden />
            <input
              type="search"
              dir="auto"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("searchPast")}
              aria-label={t("searchPast")}
              className="h-9 w-full min-w-0 bg-transparent text-sm outline-none"
              data-testid="assistant-search"
            />
          </label>
        )}

        <nav className="scroll-ornate min-h-0 flex-1 overflow-y-auto px-2 pb-3" aria-label={t("past")} data-testid="assistant-past">
          {groups.length === 0 && loaded && (
            <p className="text-muted-foreground px-2.5 py-3 text-sm">{t(search.trim() === "" ? "pastEmpty" : "searchNone")}</p>
          )}
          {groups.map((group) => (
            <section key={group.key} className="mt-3 first:mt-1">
              <h2 className="text-muted-foreground px-2.5 pb-1 text-xs font-semibold">{t(`group.${group.key}`)}</h2>
              <ul className="space-y-0.5">
                {group.rows.map((c) => {
                  const current = c.id === currentId;
                  return (
                    <li key={c.id}>
                      <button
                        type="button"
                        onClick={() => onPick(c.id)}
                        disabled={busy || openingId !== null}
                        aria-current={current ? "true" : undefined}
                        title={c.title}
                        className={cn(
                          "focus-visible:ring-ring/50 flex min-h-10 w-full items-center gap-2 rounded-lg px-2.5 py-2 text-start text-sm outline-none transition-colors focus-visible:ring-2 disabled:cursor-default",
                          current ? "bg-primary/[0.09] text-primary font-semibold" : "hover:bg-muted",
                        )}
                      >
                        <bdi className="min-w-0 flex-1 truncate">{c.title}</bdi>
                        {openingId === c.id && <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </nav>

        {standing !== null && (
          <div className="border-border border-t px-4 py-3" title={t("usageHint")} data-testid="assistant-usage">
            <p className="flex items-center justify-between gap-3 text-xs">
              <span className="text-muted-foreground">{t("usage")}</span>
              <span className="font-semibold tabular-nums"><bdi dir="ltr">{percent}%</bdi></span>
            </p>
            <div
              className="bg-muted mt-2 h-1.5 overflow-hidden rounded-full"
              role="progressbar"
              aria-label={t("usage")}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
            >
              <div
                className={cn(
                  "h-full rounded-full transition-[width]",
                  standing.state === "capped" ? "bg-destructive" : standing.state === "saving" ? "bg-amber-500" : "bg-primary",
                )}
                style={{ width: `${percent}%` }}
              />
            </div>
          </div>
        )}
      </aside>
    </>
  );
}
