"use client";

import { History, Loader2, Plus, RotateCcw, SendHorizontal, Sparkles } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import { useAuth } from "@/components/auth-provider";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api";
import {
  ASSISTANT_QUESTION_MAX,
  askAssistant,
  getAssistant,
  getAssistantConversation,
  type AssistantConversation,
  type AssistantStanding,
} from "@/lib/assistant-api";
import { formatNumber } from "@/lib/money";
import { formatRelativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";

/** Why a question has no answer under it. Each is a sentence in the `assistant.note` messages. */
type Note = "capped" | "rateLimited" | "refused" | "failed";

interface Item {
  key: string;
  question: string;
  answer: string | null;
  note: Note | null;
  pending: boolean;
}

/** Starters, each shown only to someone who may read what it asks about. */
const SUGGESTIONS: readonly { key: string; permission: string }[] = [
  { key: "unpaid", permission: "invoice.read" },
  { key: "tomorrow", permission: "session.read" },
  { key: "unmarked", permission: "session.read" },
  { key: "activeStudents", permission: "student.read" },
];

let counter = 0;
const nextKey = () => `q${++counter}`;

/**
 * المساعد الذكي (/assistant): a person asks about their academy in their own words and is answered
 * from its real records. It only reads: nothing here can mark a lesson or touch a bill, and it sees
 * exactly what the asker's own role may see (the server decides both).
 *
 * The month's share used is shown as a percentage. The money behind it is the platform's cost and
 * never appears in an academy's panel.
 */
export function AssistantPage() {
  const t = useTranslations("assistant");
  const locale = useLocale();
  const { can } = useAuth();

  const [standing, setStanding] = useState<AssistantStanding | null>(null);
  const [past, setPast] = useState<AssistantConversation[]>([]);
  const [loadError, setLoadError] = useState(false);
  const [conversationId, setConversationId] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);

  const refresh = useCallback(async () => {
    try {
      const home = await getAssistant();
      setStanding(home.standing);
      setPast(home.conversations);
      setLoadError(false);
    } catch {
      setLoadError(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: "end", behavior: "smooth" });
  }, [items]);

  const capped = standing?.state === "capped";

  const send = async (raw: string) => {
    const question = raw.trim();
    if (question.length < 2 || busy || capped) return;

    const key = nextKey();
    setBusy(true);
    setDraft("");
    setItems((list) => [...list, { key, question, answer: null, note: null, pending: true }]);

    const settle = (patch: Partial<Item>) =>
      setItems((list) => list.map((item) => (item.key === key ? { ...item, pending: false, ...patch } : item)));

    try {
      const result = await askAssistant(question, conversationId);
      setConversationId(result.conversation_id);
      setStanding(result.standing);
      if (result.status === "answered" && result.answer !== null) {
        settle({ answer: result.answer });
        void refresh();
      } else {
        settle({
          note:
            result.status === "capped"
              ? "capped"
              : result.status === "rate_limited"
                ? "rateLimited"
                : result.status === "refused"
                  ? "refused"
                  : "failed",
        });
      }
    } catch (e) {
      settle({ note: e instanceof ApiError && e.status === 429 ? "rateLimited" : "failed" });
    } finally {
      setBusy(false);
    }
  };

  const open = async (id: string) => {
    if (busy || opening !== null) return;
    setOpening(id);
    try {
      const conversation = await getAssistantConversation(id);
      setConversationId(conversation.id);
      setItems(
        conversation.turns.map((turn) => ({
          key: turn.id,
          question: turn.question,
          answer: turn.status === "ANSWERED" ? turn.answer : null,
          note: turn.status === "ANSWERED" ? null : turn.status === "REFUSED" ? "refused" : "failed",
          pending: false,
        })),
      );
    } catch {
      setLoadError(true);
    } finally {
      setOpening(null);
    }
  };

  const startNew = () => {
    if (busy) return;
    setConversationId(null);
    setItems([]);
    setDraft("");
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // Enter sends, Shift+Enter breaks the line. Not while an input method is still composing a word.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send(draft);
    }
  };

  const suggestions = SUGGESTIONS.filter((s) => can(s.permission));
  const percent = standing?.used_percent ?? 0;

  return (
    <div className="space-y-4" data-testid="assistant-page">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="flex items-center gap-2 text-lg font-bold">
            <span className="bg-primary/10 text-primary flex size-8 shrink-0 items-center justify-center rounded-lg">
              <Sparkles className="size-4" aria-hidden />
            </span>
            {t("title")}
          </h1>
          <p className="text-muted-foreground mt-1 max-w-2xl text-sm">{t("subtitle")}</p>
        </div>
        <div className="flex items-center gap-3">
          {standing !== null && (
            <div className="min-w-36" title={t("usageHint")} data-testid="assistant-usage">
              <p className="text-muted-foreground flex items-center justify-between gap-3 text-xs">
                <span>{t("usage")}</span>
                <span className="text-foreground font-semibold tabular-nums">
                  {t("percent", { percent: formatNumber(percent, locale) })}
                </span>
              </p>
              <div
                className="bg-muted mt-1 h-1.5 overflow-hidden rounded-full"
                role="progressbar"
                aria-label={t("usage")}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
              >
                <div
                  className={cn(
                    "h-full rounded-full transition-[width]",
                    capped ? "bg-destructive" : standing.state === "saving" ? "bg-amber-500" : "bg-emerald-500",
                  )}
                  style={{ width: `${Math.max(percent, 2)}%` }}
                />
              </div>
            </div>
          )}
          {items.length > 0 && (
            <Button variant="outline" onClick={startNew} disabled={busy} data-testid="assistant-new">
              <Plus aria-hidden />
              {t("newChat")}
            </Button>
          )}
        </div>
      </header>

      {loadError && <p className="text-destructive text-sm">{t("loadFailed")}</p>}

      {capped && (
        <p
          className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-100 dark:ring-amber-900"
          data-testid="assistant-capped"
        >
          {t("note.capped")}
        </p>
      )}

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <section className="bg-card flex min-h-[26rem] flex-col rounded-xl shadow-sm ring-1 ring-foreground/[0.06]">
          <div className="flex-1 space-y-4 p-4 sm:p-5" aria-live="polite">
            {items.length === 0 ? (
              <div className="flex h-full min-h-64 flex-col items-center justify-center text-center">
                <span className="bg-primary/10 text-primary mb-3 flex size-12 items-center justify-center rounded-full">
                  <Sparkles className="size-5" aria-hidden />
                </span>
                <p className="text-sm font-semibold">{t("emptyTitle")}</p>
                {suggestions.length > 0 && !capped && (
                  <>
                    <p className="text-muted-foreground mt-1 text-xs">{t("emptyHint")}</p>
                    <div className="mt-4 flex max-w-xl flex-wrap justify-center gap-2">
                      {suggestions.map((s) => (
                        <button
                          key={s.key}
                          type="button"
                          onClick={() => void send(t(`suggestions.${s.key}`))}
                          disabled={busy}
                          className="hover:bg-muted rounded-full border px-3.5 py-2 text-sm transition-colors disabled:opacity-60"
                          data-testid={`assistant-suggestion-${s.key}`}
                        >
                          {t(`suggestions.${s.key}`)}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            ) : (
              items.map((item) => (
                <div key={item.key} className="space-y-2.5" data-testid="assistant-turn">
                  <div className="flex justify-end">
                    <p
                      dir="auto"
                      className="bg-primary text-primary-foreground max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-ee-md px-3.5 py-2 text-sm leading-relaxed"
                    >
                      {item.question}
                    </p>
                  </div>
                  <div className="flex justify-start">
                    {item.pending ? (
                      <p className="bg-muted text-muted-foreground flex items-center gap-2 rounded-2xl rounded-es-md px-3.5 py-2 text-sm">
                        <Loader2 className="size-3.5 animate-spin" aria-hidden />
                        {t("thinking")}
                      </p>
                    ) : item.answer !== null ? (
                      <p
                        dir="auto"
                        className="bg-muted max-w-[92%] whitespace-pre-wrap break-words rounded-2xl rounded-es-md px-3.5 py-2.5 text-sm leading-relaxed"
                        data-testid="assistant-answer"
                      >
                        {item.answer}
                      </p>
                    ) : (
                      <div
                        className="max-w-[92%] rounded-2xl rounded-es-md bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900 ring-1 ring-amber-200 dark:bg-amber-950/40 dark:text-amber-100 dark:ring-amber-900"
                        data-testid="assistant-note"
                      >
                        <p>{t(`note.${item.note ?? "failed"}`)}</p>
                        {item.note === "failed" && !capped && (
                          <button
                            type="button"
                            onClick={() => void send(item.question)}
                            disabled={busy}
                            className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold underline-offset-2 hover:underline disabled:opacity-60"
                          >
                            <RotateCcw className="size-3" aria-hidden />
                            {t("retry")}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}
            <div ref={endRef} />
          </div>

          <form
            className="border-t p-3 sm:p-4"
            onSubmit={(e) => {
              e.preventDefault();
              void send(draft);
            }}
          >
            <div className="flex items-end gap-2">
              <textarea
                dir="auto"
                rows={2}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={onKeyDown}
                maxLength={ASSISTANT_QUESTION_MAX}
                disabled={capped}
                placeholder={t("placeholder")}
                aria-label={t("placeholder")}
                className="border-input bg-background placeholder:text-muted-foreground/60 focus-visible:ring-ring/50 max-h-40 min-h-11 w-full resize-none rounded-lg border px-3 py-2 text-sm leading-relaxed outline-none transition-shadow focus-visible:ring-2 disabled:cursor-not-allowed disabled:opacity-60"
                data-testid="assistant-input"
              />
              <Button
                type="submit"
                disabled={busy || capped || draft.trim().length < 2}
                aria-label={t("send")}
                data-testid="assistant-send"
              >
                {busy ? (
                  <Loader2 className="animate-spin" aria-hidden />
                ) : (
                  <SendHorizontal className="rtl:-scale-x-100" aria-hidden />
                )}
                <span className="hidden sm:inline">{t("send")}</span>
              </Button>
            </div>
            <p className="text-muted-foreground mt-2 text-xs">{t("readOnly")}</p>
          </form>
        </section>

        <aside className="bg-card rounded-xl p-4 shadow-sm ring-1 ring-foreground/[0.06]">
          <h2 className="flex items-center gap-2 text-sm font-bold">
            <History className="text-muted-foreground size-4" aria-hidden />
            {t("past")}
          </h2>
          <p className="text-muted-foreground mt-1 text-xs">{t("pastHint")}</p>
          {past.length === 0 ? (
            <p className="text-muted-foreground mt-4 text-sm">{t("pastEmpty")}</p>
          ) : (
            <ul className="mt-3 space-y-1" data-testid="assistant-past">
              {past.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => void open(c.id)}
                    disabled={busy || opening !== null}
                    aria-current={c.id === conversationId ? "true" : undefined}
                    className={cn(
                      "hover:bg-muted w-full rounded-lg px-2.5 py-2 text-start transition-colors disabled:opacity-60",
                      c.id === conversationId && "bg-muted",
                    )}
                  >
                    <span dir="auto" className="line-clamp-2 block text-sm">
                      {c.title}
                    </span>
                    <span className="text-muted-foreground mt-0.5 flex items-center gap-1.5 text-xs">
                      {opening === c.id && <Loader2 className="size-3 animate-spin" aria-hidden />}
                      {formatRelativeTime(c.last_at, locale)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </aside>
      </div>
    </div>
  );
}
